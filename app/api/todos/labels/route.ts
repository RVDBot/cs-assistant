import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { log } from '@/lib/logger'
import { createShipments, labelPdfPath } from '@/lib/myparcel'
import { addressProblem, cleanShipAddress, isShipTodo, labelText, parseShipAddress, productFromTitle, PACKAGE_TYPES, type ShipAddress } from '@/lib/shipping'
import { orderAddressForConversation } from '@/lib/todo-shipping'

interface Row {
  id: number
  title: string
  conversation_id: number | null
  ship: number | null
  ship_address: string | null
  label_printed_at: string | null
  label_shipment_id: number | null
  ship_product: string | null
  customer_name: string | null
}

// The open shipping to-do's for the label window, each with the address to use: the one
// stored on the to-do (from the conversation or edited), else the newest order's.
export async function GET() {
  const rows = getDb().prepare(`
    SELECT t.id, t.title, t.conversation_id, t.ship, t.ship_address, t.label_printed_at, t.label_shipment_id, t.ship_product, c.customer_name
    FROM todos t LEFT JOIN conversations c ON c.id = t.conversation_id
    WHERE t.done = 0 ORDER BY t.created_at ASC, t.id ASC
  `).all() as Row[]

  const todos = rows.filter(isShipTodo).map(r => {
    const stored = parseShipAddress(r.ship_address)
    const order = stored ? null : orderAddressForConversation(r.conversation_id)
    return {
      id: r.id,
      title: r.title,
      conversation_id: r.conversation_id,
      customer_name: r.customer_name,
      product: r.ship_product || productFromTitle(r.title),
      address: stored ?? order?.address ?? null,
      source: stored ? 'todo' : order ? 'order' : null,
      order_number: order?.orderNumber ?? null,
      label_printed_at: r.label_printed_at,
      label_url: r.label_shipment_id ? labelPdfPath([r.label_shipment_id]) : null,
    }
  })
  return NextResponse.json({ todos })
}

// Creates the labels for the chosen to-do's in one MyParcel request and gives the address
// of the one A4 PDF. The address used is stored on each to-do, together with the label.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { items?: unknown; start?: unknown; done?: unknown } | null
  const rawItems = Array.isArray(body?.items) ? body.items : []
  if (!rawItems.length) return NextResponse.json({ error: 'Geen to-do’s gekozen' }, { status: 400 })
  if (rawItems.length > 100) return NextResponse.json({ error: 'Maximaal 100 labels tegelijk' }, { status: 400 })
  const start = Number.isInteger(body?.start) ? (body!.start as number) : 1

  const db = getDb()
  const getTodo = db.prepare('SELECT id, title FROM todos WHERE id = ? AND done = 0')
  const items: { id: number; product: string; address: ShipAddress; packageType: string }[] = []
  for (const raw of rawItems as { id?: unknown; address?: unknown; package_type?: unknown; product?: unknown }[]) {
    const todo = Number.isInteger(raw?.id) ? getTodo.get(raw.id) as { id: number; title: string } | undefined : undefined
    if (!todo) return NextResponse.json({ error: 'Een gekozen to-do bestaat niet meer of is al afgevinkt' }, { status: 400 })
    const address = cleanShipAddress(raw.address)
    const problem = addressProblem(address)
    if (problem) return NextResponse.json({ error: `${todo.title}: ${problem}` }, { status: 400 })
    const packageType = typeof raw.package_type === 'string' && raw.package_type in PACKAGE_TYPES ? raw.package_type : 'ongefrankeerd'
    const product = (typeof raw.product === 'string' ? labelText(raw.product) : '') || productFromTitle(todo.title)
    items.push({ id: todo.id, product, address: address!, packageType })
  }

  let ids: number[]
  try {
    ids = await createShipments(items.map(i => ({ address: i.address, packageType: i.packageType, description: i.product })))
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Labels aanmaken mislukt'
    log('error', 'systeem', 'MyParcel-labels aanmaken mislukt', { error: message, count: items.length })
    return NextResponse.json({ error: message }, { status: 500 })
  }

  // done: the to-do was handled straight away (label printed from the to-do window), so it goes to the archive
  const finish = body?.done === true
  const save = db.prepare(`
    UPDATE todos SET ship = 1, ship_address = ?, ship_product = ?, label_shipment_id = ?, label_printed_at = CURRENT_TIMESTAMP,
      done = CASE WHEN ? THEN 1 ELSE done END, done_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE done_at END
    WHERE id = ?
  `)
  db.transaction(() => items.forEach((item, i) => save.run(JSON.stringify(item.address), item.product || null, ids[i], finish ? 1 : 0, finish ? 1 : 0, item.id)))()

  return NextResponse.json({ pdf_url: labelPdfPath(ids, start), shipment_ids: ids })
}
