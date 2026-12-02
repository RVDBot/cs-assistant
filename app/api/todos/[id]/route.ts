import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { cleanShipAddress, labelText } from '@/lib/shipping'

async function todoId(params: Promise<{ id: string }>): Promise<number | null> {
  const n = Number((await params).id)
  return Number.isInteger(n) && n > 0 ? n : null
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await todoId(params)
  if (!id) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
  const body = await req.json()
  const db = getDb()
  if (typeof body.done === 'boolean') {
    db.prepare(`UPDATE todos SET done = ?, done_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = ?`)
      .run(body.done ? 1 : 0, body.done ? 1 : 0, id)
  }
  if (typeof body.title === 'string' && body.title.trim()) {
    db.prepare('UPDATE todos SET title = ? WHERE id = ?').run(body.title.trim().slice(0, 300), id)
  }
  if (typeof body.details === 'string') {
    db.prepare('UPDATE todos SET details = ? WHERE id = ?').run(body.details.trim().slice(0, 4000) || null, id)
  }
  if (typeof body.ship === 'boolean') {
    db.prepare('UPDATE todos SET ship = ? WHERE id = ?').run(body.ship ? 1 : 0, id)
  }
  if (typeof body.ship_product === 'string') {
    db.prepare('UPDATE todos SET ship_product = ? WHERE id = ?').run(labelText(body.ship_product) || null, id)
  }
  if ('ship_address' in body) {
    const address = cleanShipAddress(body.ship_address)
    db.prepare('UPDATE todos SET ship_address = ? WHERE id = ?').run(address ? JSON.stringify(address) : null, id)
  }
  return NextResponse.json({ ok: true })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await todoId(params)
  if (!id) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
  getDb().prepare('DELETE FROM todos WHERE id = ?').run(id)
  return NextResponse.json({ ok: true })
}
