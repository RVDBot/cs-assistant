import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { cleanShipAddress, isShipTodo, labelText } from '@/lib/shipping'
import { orderAdminUrl } from '@/lib/woocommerce'
import { labelPdfPath } from '@/lib/myparcel'
import { createOrderForTodo } from '@/lib/todo-order'

type TodoRow = { ship: number | null; title: string; wc_order_id: number | null; label_shipment_id: number | null; [key: string]: unknown }

// Open to-do's (oldest first) plus how many are in the archive. With ?done=1: the
// archive, most recently finished first. `ship` says whether it is a shipping to-do;
// `order_url` opens the WooCommerce order made from it, `label_url` its MyParcel label.
export async function GET(req: NextRequest) {
  const db = getDb()
  const select = `
    SELECT t.id, t.conversation_id, t.title, t.details, t.created_at, t.done_at,
           t.ship, t.label_printed_at, t.label_shipment_id, t.wc_order_id, t.wc_order_number,
           c.customer_name, c.customer_phone, c.customer_email
    FROM todos t LEFT JOIN conversations c ON c.id = t.conversation_id`
  const withShip = (rows: TodoRow[]) => rows.map(r => ({
    ...r,
    ship: isShipTodo(r),
    order_url: r.wc_order_id ? orderAdminUrl(r.wc_order_id) : null,
    label_url: r.label_shipment_id ? labelPdfPath([r.label_shipment_id]) : null,
  }))
  if (req.nextUrl.searchParams.get('done') === '1') {
    return NextResponse.json(withShip(db.prepare(`${select} WHERE t.done = 1 ORDER BY t.done_at DESC, t.id DESC LIMIT 300`).all() as TodoRow[]))
  }
  const open = withShip(db.prepare(`${select} WHERE t.done = 0 ORDER BY t.created_at ASC, t.id ASC`).all() as TodoRow[])
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM todos WHERE done = 1').get() as { n: number }
  return NextResponse.json({ open, done_count: n })
}

// A new to-do. With then: 'order' it is handled straight away: the WooCommerce order is made
// and the to-do goes to the archive with it. If the order fails, nothing is kept.
export async function POST(req: NextRequest) {
  const { conversation_id, title, details, ship, ship_address, ship_product, then } = await req.json()
  const t = typeof title === 'string' ? title.trim() : ''
  if (!t) return NextResponse.json({ error: 'Titel ontbreekt' }, { status: 400 })
  const convId = Number.isInteger(conversation_id) ? conversation_id : null
  const d = typeof details === 'string' && details.trim() ? details.trim() : null
  const shipFlag = typeof ship === 'boolean' ? (ship ? 1 : 0) : null
  const address = shipFlag === 1 ? cleanShipAddress(ship_address) : null
  const product = shipFlag === 1 && typeof ship_product === 'string' ? labelText(ship_product) || null : null
  const res = getDb()
    .prepare('INSERT INTO todos (conversation_id, title, details, ship, ship_address, ship_product) VALUES (?, ?, ?, ?, ?, ?)')
    .run(convId, t.slice(0, 300), d?.slice(0, 4000) ?? null, shipFlag, address ? JSON.stringify(address) : null, product)
  const id = Number(res.lastInsertRowid)

  if (then === 'order') {
    const result = await createOrderForTodo(id)
    if (!result.ok) {
      getDb().prepare('DELETE FROM todos WHERE id = ?').run(id)
      return NextResponse.json({ error: result.error }, { status: result.status })
    }
    getDb().prepare('UPDATE todos SET done = 1, done_at = CURRENT_TIMESTAMP WHERE id = ?').run(id)
    return NextResponse.json({ id, admin_url: result.admin_url, number: result.number })
  }
  return NextResponse.json({ id })
}
