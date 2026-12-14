import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { suggestTodo } from '@/lib/claude'
import { parseDbTime } from '@/lib/conversation-context'
import { log } from '@/lib/logger'
import { orderAddressForConversation } from '@/lib/todo-shipping'
import { GET as findOrders } from '@/app/api/orders/route'

/**
 * Orders are linked to a conversation when "Bestellingen" is opened there. Not done yet:
 * look them up the same way now (by email, phone and order numbers in the conversation),
 * so the to-do gets the order's address. At most 15 s; without it the to-do just has no address.
 */
async function ensureOrdersLinked(conversationId: number): Promise<void> {
  if (orderAddressForConversation(conversationId)) return
  const lookup = findOrders(new NextRequest(`http://localhost/api/orders?conversation_id=${conversationId}`)).catch(() => null)
  await Promise.race([lookup, new Promise(resolve => setTimeout(resolve, 15000))])
}

// AI proposal for a to-do, based on the whole conversation. Nothing is saved here:
// the team member checks and confirms it first.
export async function POST(req: NextRequest) {
  const { conversation_id } = await req.json()
  if (!Number.isInteger(conversation_id)) return NextResponse.json({ error: 'Missing conversation_id' }, { status: 400 })

  const db = getDb()
  const conv = db.prepare('SELECT id, customer_name, customer_phone, customer_email FROM conversations WHERE id = ?').get(conversation_id) as {
    id: number; customer_name: string | null; customer_phone: string | null; customer_email: string | null
  } | undefined
  if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const messages = db.prepare(`
    SELECT direction, content, content_dutch, content_customer_lang, sent_at FROM messages
    WHERE conversation_id = ? ORDER BY sent_at ASC
  `).all(conv.id) as { direction: 'inbound' | 'outbound'; content: string; content_dutch: string | null; content_customer_lang: string | null; sent_at: string }[]
  // No messages yet (a conversation started from an order): nothing for the AI to read, but the
  // team fills in the to-do themselves and a shipment still gets the order's address
  if (!messages.length) {
    await ensureOrdersLinked(conv.id)
    const order = orderAddressForConversation(conv.id)
    return NextResponse.json({
      found: false, empty: true, title: '', details: '', ship: false, product: '', address: null,
      order_address: order?.address ?? null, order_number: order?.orderNumber ?? null,
    })
  }

  // The whole conversation, capped so a very long thread stays within limits
  const transcript = messages.slice(-80).map(m => ({
    direction: m.direction,
    content: (m.direction === 'outbound' ? (m.content_customer_lang || m.content) : m.content).slice(0, 4000),
    contentDutch: m.content_dutch ? m.content_dutch.slice(0, 4000) : null,
    sentAt: parseDbTime(m.sent_at),
  }))

  const existing = (db.prepare('SELECT title FROM todos WHERE conversation_id = ? AND done = 0').all(conv.id) as { title: string }[]).map(r => r.title)

  try {
    const [result] = await Promise.all([
      suggestTodo({
        transcript,
        customerName: conv.customer_name,
        contact: [conv.customer_phone, conv.customer_email].filter(Boolean).join(', '),
        existingTodos: existing,
        conversationId: conv.id,
      }),
      ensureOrdersLinked(conv.id),
    ])
    // The order address is the fallback when the customer gave no address in the conversation
    const order = orderAddressForConversation(conv.id)
    return NextResponse.json({ ...result, order_address: order?.address ?? null, order_number: order?.orderNumber ?? null })
  } catch (e) {
    log('error', 'ai', 'To-do voorstellen mislukt', { error: e instanceof Error ? e.message : String(e) }, conv.id)
    return NextResponse.json({ error: 'Er ging iets mis bij het voorstellen van een to-do.' }, { status: 500 })
  }
}
