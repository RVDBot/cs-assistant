import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { getTemplate } from '@/lib/meta-templates'
import { customerOrders } from '@/lib/conversation-orders'
import { fillDataPoints } from '@/lib/template-fields'
import { log } from '@/lib/logger'

// The values for a template's variables in one conversation: each variable that stands for a data
// point (first name, order number, tracking link) filled in from the customer's newest order
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  const conversationId = Number(req.nextUrl.searchParams.get('conversation_id'))
  if (!Number.isInteger(id) || !Number.isInteger(conversationId)) return NextResponse.json({ error: 'Ongeldige aanvraag' }, { status: 400 })
  const template = getTemplate(id)
  if (!template) return NextResponse.json({ error: 'Template niet gevonden' }, { status: 404 })
  const conv = getDb().prepare('SELECT customer_name FROM conversations WHERE id = ?').get(conversationId) as { customer_name: string | null } | undefined
  if (!conv) return NextResponse.json({ error: 'Conversatie niet gevonden' }, { status: 404 })
  let orders: Awaited<ReturnType<typeof customerOrders>> = []
  if (template.variables.some(v => v.source)) {
    // The shop not answering only means the team types the values themselves
    try { orders = await customerOrders(conversationId) } catch (e) {
      log('warn', 'whatsapp', 'Bestellingen voor de template ophalen mislukt', { error: e instanceof Error ? e.message : String(e) }, conversationId)
    }
  }
  return NextResponse.json(fillDataPoints(template.variables, orders, conv.customer_name))
}
