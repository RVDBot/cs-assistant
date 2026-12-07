// Saves a WooCommerce order on a conversation (the "Bestellingen" cache), shared by the orders
// route and the conversation search.
import type { getDb } from '@/lib/db'
import { log } from '@/lib/logger'
import { phoneFromCustomerKey } from '@/lib/meta-format'
import { phoneMatches } from '@/lib/conversation-search'
import { absorbHiddenOrderErrorConversation } from '@/lib/order-error'
import { toOrderDetails, type WcOrder, type OrderDetails } from '@/lib/woocommerce'

/** As in the conversation list: a conversation made for an order error or a return stays out until it has a message. Table alias c. */
export const VISIBLE_CONVERSATION = `(EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)
  OR (c.id NOT IN (SELECT conversation_id FROM order_errors WHERE conversation_id IS NOT NULL)
    AND c.id NOT IN (SELECT conversation_id FROM returns WHERE conversation_id IS NOT NULL)))`

export function saveOrderData(
  db: ReturnType<typeof getDb>,
  convId: number,
  order: WcOrder,
  details: OrderDetails,
  sources: string[]
) {
  // Merge match_sources with existing ones
  const existing = db.prepare(
    'SELECT match_sources FROM customer_orders WHERE conversation_id = ? AND wc_order_id = ?'
  ).get(convId, order.id) as { match_sources: string } | undefined

  let mergedSources = sources
  if (existing) {
    const prev: string[] = JSON.parse(existing.match_sources || '[]')
    mergedSources = [...new Set([...prev, ...sources])]
  }

  db.prepare(
    `INSERT INTO customer_orders (conversation_id, wc_order_id, order_number, customer_email, order_data, match_sources)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(conversation_id, wc_order_id) DO UPDATE SET
       order_data = excluded.order_data,
       order_number = excluded.order_number,
       customer_email = excluded.customer_email,
       match_sources = ?`
  ).run(convId, order.id, order.number, order.billing.email || '', JSON.stringify(details), JSON.stringify(mergedSources), JSON.stringify(mergedSources))

  // Copy billing email to conversation if conversation has no email yet
  if (order.billing.email) {
    const conv = db.prepare('SELECT customer_email FROM conversations WHERE id = ?').get(convId) as { customer_email: string | null } | undefined
    if (conv && !conv.customer_email) {
      // A conversation made for an order error that never got a message gives the email up
      absorbHiddenOrderErrorConversation(db, order.billing.email, convId)
      // Only set if no other conversation already uses this email
      const emailInUse = db.prepare('SELECT id FROM conversations WHERE customer_email = ? AND id != ?').get(order.billing.email, convId)
      if (!emailInUse) {
        db.prepare('UPDATE conversations SET customer_email = ? WHERE id = ?').run(order.billing.email, convId)
      }
    }
  }

  // Gesprek zonder naam (toont nu het telefoonnummer) krijgt de naam uit het factuuradres.
  // Een naam die al bestaat — handmatig of uit een e-mail — blijft staan.
  const billingName = `${order.billing.first_name || ''} ${order.billing.last_name || ''}`.trim()
  if (billingName) {
    db.prepare(
      `UPDATE conversations SET customer_name = ? WHERE id = ? AND (customer_name IS NULL OR TRIM(customer_name) = '')`
    ).run(billingName, convId)
  }
}

/** The conversations of the order's customer (same e-mail address or phone number); the order is linked to each. */
export function linkOrderToCustomer(db: ReturnType<typeof getDb>, order: WcOrder): number[] {
  const email = (order.billing.email || '').trim().toLowerCase()
  const convs = db.prepare(`SELECT c.id, c.customer_email, c.customer_phone FROM conversations c WHERE ${VISIBLE_CONVERSATION}`)
    .all() as { id: number; customer_email: string | null; customer_phone: string | null }[]
  const owners = convs.filter(c =>
    (email && (c.customer_email || '').trim().toLowerCase() === email) ||
    phoneMatches(phoneFromCustomerKey(c.customer_phone), order.billing.phone || ''))

  const details = toOrderDetails(order)
  const dismissed = db.prepare('SELECT 1 FROM dismissed_orders WHERE conversation_id = ? AND wc_order_id = ?')
  // The team removed this order from a conversation before: not that customer's, leave it off
  const kept = owners.filter(c => !dismissed.get(c.id, order.id))
  for (const c of kept) {
    const byEmail = !!email && (c.customer_email || '').trim().toLowerCase() === email
    saveOrderData(db, c.id, order, details, [byEmail ? 'email' : 'phone'])
    log('info', 'systeem', `Bestelling ${order.number} gekoppeld via zoeken`, { source: byEmail ? 'email' : 'phone' }, c.id)
  }
  return kept.map(c => c.id)
}
