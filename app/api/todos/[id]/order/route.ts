import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { log } from '@/lib/logger'
import { phoneFromCustomerKey } from '@/lib/meta-format'
import { addressProblem, parseShipAddress, productFromTitle } from '@/lib/shipping'
import { newestLinkedOrder, orderAddressForConversation } from '@/lib/todo-shipping'
import { newOrderBody, orderNote } from '@/lib/new-order'
import { addOrderNote, createOrder, getOrderById, orderAdminUrl, toOrderDetails, type WcOrder } from '@/lib/woocommerce'

interface Row {
  id: number
  title: string
  conversation_id: number | null
  ship_address: string | null
  ship_product: string | null
  wc_order_id: number | null
  wc_order_number: string | null
  customer_email: string | null
  customer_phone: string | null
}

// To-do's whose order is being made right now: a second tap must not make a second order
const creating = new Set<number>()

// Makes a pending WooCommerce order for a shipping to-do, with its address and the customer's
// details filled in; the team adds the product in WordPress. A to-do gets one order: asked
// again, this gives the existing one.
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })

  const db = getDb()
  const todo = db.prepare(`
    SELECT t.id, t.title, t.conversation_id, t.ship_address, t.ship_product, t.wc_order_id, t.wc_order_number,
           c.customer_email, c.customer_phone
    FROM todos t LEFT JOIN conversations c ON c.id = t.conversation_id WHERE t.id = ?
  `).get(id) as Row | undefined
  if (!todo) return NextResponse.json({ error: 'To-do niet gevonden' }, { status: 404 })
  if (todo.wc_order_id) {
    return NextResponse.json({ admin_url: orderAdminUrl(todo.wc_order_id), number: todo.wc_order_number, existing: true })
  }
  if (creating.has(id)) return NextResponse.json({ error: 'Deze bestelling wordt al aangemaakt' }, { status: 409 })

  const address = parseShipAddress(todo.ship_address) ?? orderAddressForConversation(todo.conversation_id)?.address ?? null
  const problem = addressProblem(address)
  if (problem || !address) return NextResponse.json({ error: `${problem}. Pas het adres aan in de to-do.` }, { status: 400 })

  creating.add(id)
  try {
    // Billing and customer account from the newest order; live, else from the cache
    const newest = newestLinkedOrder(todo.conversation_id)
    const live = newest ? await getOrderById(newest.wcOrderId) : null
    const body = newOrderBody({
      shipping: address,
      billing: live?.billing ?? newest?.billing ?? null,
      email: todo.customer_email || '',
      phone: phoneFromCustomerKey(todo.customer_phone) || '',
      customerId: live?.customer_id || 0,
    })

    let order: WcOrder
    try {
      order = await createOrder(body)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Bestelling aanmaken mislukt'
      log('error', 'systeem', 'WooCommerce-bestelling aanmaken mislukt', { error: message, todo: id }, todo.conversation_id ?? undefined)
      return NextResponse.json({ error: message }, { status: 500 })
    }

    db.prepare('UPDATE todos SET ship = 1, ship_address = ?, wc_order_id = ?, wc_order_number = ? WHERE id = ?')
      .run(JSON.stringify(address), order.id, String(order.number), id)
    if (todo.conversation_id) {
      db.prepare(`
        INSERT OR IGNORE INTO customer_orders (conversation_id, wc_order_id, order_number, customer_email, order_data, match_sources)
        VALUES (?, ?, ?, ?, ?, '["todo"]')
      `).run(todo.conversation_id, order.id, String(order.number), order.billing?.email || '', JSON.stringify(toOrderDetails(order)))
    }

    // The order is there either way; a missing note is only logged
    try {
      await addOrderNote(order.id, orderNote(todo.ship_product || productFromTitle(todo.title)))
    } catch (e) {
      log('warn', 'systeem', 'Notitie bij WooCommerce-bestelling mislukt', { error: e instanceof Error ? e.message : String(e), order: order.number }, todo.conversation_id ?? undefined)
    }

    log('info', 'systeem', `WooCommerce-bestelling #${order.number} aangemaakt vanuit to-do`, { todo: id }, todo.conversation_id ?? undefined)
    return NextResponse.json({ admin_url: orderAdminUrl(order.id), number: String(order.number), existing: false })
  } finally {
    creating.delete(id)
  }
}
