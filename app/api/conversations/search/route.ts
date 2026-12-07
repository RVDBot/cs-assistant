import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { log } from '@/lib/logger'
import { escapeLike, snippetAround, orderNumberQuery } from '@/lib/conversation-search'
import { linkOrderToCustomer, VISIBLE_CONVERSATION } from '@/lib/order-store'
import { searchByOrderNumber } from '@/lib/woocommerce'

type Match = { kind: 'order' | 'contact' | 'message'; text: string }

const LIMIT = 50
const SHOP_WAIT_MS = 10000
const sameNumber = (a: string, b: string) => a.toUpperCase().replace(/[\s-]/g, '') === b.toUpperCase().replace(/[\s-]/g, '')

/**
 * Search all conversations (archived too) by name, address, phone, every message and their
 * orders. A query that is an order number nobody linked yet is looked up in the shop and the
 * order is linked to the customer's conversation.
 */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get('q') || '').trim()
  if (q.length < 3) return NextResponse.json({ results: [] })

  const db = getDb()
  const like = `%${escapeLike(q)}%`
  const orderQuery = orderNumberQuery(q)
  // The first reason found is the one shown: an order, then name/address/phone, then a message
  const matches = new Map<number, Match>()
  const add = (id: number, match: Match) => { if (!matches.has(id)) matches.set(id, match) }

  // Orders already linked to a conversation
  const linked = db.prepare(`SELECT conversation_id, order_number FROM customer_orders WHERE order_number LIKE ? ESCAPE '\\'`)
    .all(orderQuery ? `%${orderQuery.slice(3)}%` : like) as { conversation_id: number; order_number: string }[]
  for (const row of linked) add(row.conversation_id, { kind: 'order', text: `Bestelling ${row.order_number}` })

  // Name, e-mail address, phone number (typed as 06…, +31 6… or with spaces)
  const digits = q.replace(/\D/g, '')
  const phoneLike = digits.length >= 9 && /^[\d\s+()-]+$/.test(q) ? `%${digits.slice(-9)}%` : like
  const contacts = db.prepare(`
    SELECT id FROM conversations
    WHERE customer_name LIKE ? ESCAPE '\\' OR customer_email LIKE ? ESCAPE '\\' OR customer_phone LIKE ? ESCAPE '\\'
  `).all(like, like, phoneLike) as { id: number }[]
  for (const row of contacts) add(row.id, { kind: 'contact', text: '' })

  // Every message: the text, the Dutch translation and the mail subject; the newest match per conversation
  const messages = db.prepare(`
    SELECT conversation_id, content, content_dutch, email_subject FROM messages
    WHERE content LIKE ? ESCAPE '\\' OR content_dutch LIKE ? ESCAPE '\\' OR email_subject LIKE ? ESCAPE '\\'
    ORDER BY sent_at DESC LIMIT 1000
  `).all(like, like, like) as { conversation_id: number; content: string; content_dutch: string | null; email_subject: string | null }[]
  for (const m of messages) {
    if (matches.has(m.conversation_id)) continue
    const lower = q.toLowerCase()
    const source = [m.content, m.content_dutch, m.email_subject].find(t => t && t.toLowerCase().includes(lower)) || m.content
    add(m.conversation_id, { kind: 'message', text: snippetAround(source, q) })
  }

  // An order number that is not linked anywhere: ask the shop whose order it is
  let orderLookupError: string | undefined
  let unmatchedOrder: { number: string; name: string } | undefined
  if (orderQuery && !linked.some(r => sameNumber(r.order_number, orderQuery))) {
    try {
      const found = await Promise.race([
        searchByOrderNumber(orderQuery),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('De webshop reageerde niet op tijd')), SHOP_WAIT_MS)),
      ])
      const order = found.find(o => sameNumber(o.number, orderQuery))
      if (order) {
        const owners = linkOrderToCustomer(db, order)
        for (const id of owners) matches.set(id, { kind: 'order', text: `Bestelling ${order.number}` })
        if (!owners.length) {
          unmatchedOrder = { number: order.number, name: `${order.billing.first_name || ''} ${order.billing.last_name || ''}`.trim() }
        }
      }
    } catch (e) {
      orderLookupError = e instanceof Error ? e.message : 'Bestelling opzoeken mislukt'
      log('error', 'systeem', 'Bestelling opzoeken bij zoeken mislukt', { error: orderLookupError, order: orderQuery })
    }
  }

  const ids = [...matches.keys()]
  const rows = ids.length ? db.prepare(`
    SELECT * FROM conversations c
    WHERE c.id IN (SELECT value FROM json_each(?)) AND ${VISIBLE_CONVERSATION}
    ORDER BY c.updated_at DESC LIMIT ${LIMIT}
  `).all(JSON.stringify(ids)) as { id: number }[] : []

  return NextResponse.json({
    results: rows.map(r => ({ ...r, match: matches.get(r.id) })),
    ...(orderLookupError ? { orderLookupError } : {}),
    ...(unmatchedOrder ? { unmatchedOrder } : {}),
  })
}
