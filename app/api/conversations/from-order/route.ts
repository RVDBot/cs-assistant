import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { log } from '@/lib/logger'
import { orderNumberQuery } from '@/lib/conversation-search'
import { ensureConversationForOrder } from '@/lib/order-errors'
import { searchByOrderNumber } from '@/lib/woocommerce'

const SHOP_WAIT_MS = 10000
const sameNumber = (a: string, b: string) => a.toUpperCase().replace(/[\s-]/g, '') === b.toUpperCase().replace(/[\s-]/g, '')

/**
 * Start a conversation for an order whose customer has none yet (found by searching its number):
 * with the order's email, name, language and phone number, and the order linked. When the customer
 * does have one after all (by email or phone), that one is opened.
 */
export async function POST(req: NextRequest) {
  const { order_number } = await req.json().catch(() => ({}))
  const number = typeof order_number === 'string' ? orderNumberQuery(order_number) : null
  if (!number) return NextResponse.json({ error: 'Geen geldig bestelnummer' }, { status: 400 })

  let order
  try {
    const found = await Promise.race([
      searchByOrderNumber(number),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('De webshop reageerde niet op tijd')), SHOP_WAIT_MS)),
    ])
    order = found.find(o => sameNumber(o.number, number))
  } catch (e) {
    const error = e instanceof Error ? e.message : 'Bestelling opzoeken mislukt'
    log('error', 'systeem', 'Bestelling opzoeken voor nieuw gesprek mislukt', { error, order: number })
    return NextResponse.json({ error: `Bestelling opzoeken in de webshop lukte niet: ${error}` }, { status: 502 })
  }
  if (!order) return NextResponse.json({ error: `Bestelling ${number} niet gevonden in de webshop` }, { status: 404 })
  if (!order.billing?.email && !order.billing?.phone && !order.shipping?.phone) {
    return NextResponse.json({ error: `Bestelling ${order.number} heeft geen e-mailadres of telefoonnummer` }, { status: 400 })
  }

  const db = getDb()
  const conversationId = ensureConversationForOrder(order, { source: 'manual', whatsapp: true })
  // Started on purpose: an earlier "not this customer's" no longer holds for this order
  db.prepare('DELETE FROM dismissed_orders WHERE conversation_id = ? AND wc_order_id = ?').run(conversationId, order.id)
  db.prepare('UPDATE conversations SET is_archived = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(conversationId)
  log('info', 'systeem', `Gesprek gestart vanuit bestelling ${order.number}`, {}, conversationId)
  return NextResponse.json({ id: conversationId })
}
