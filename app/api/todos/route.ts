import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'

// Open to-do's, oldest first, with the customer they belong to
export async function GET() {
  const todos = getDb().prepare(`
    SELECT t.id, t.conversation_id, t.title, t.details, t.created_at,
           c.customer_name, c.customer_phone, c.customer_email
    FROM todos t LEFT JOIN conversations c ON c.id = t.conversation_id
    WHERE t.done = 0
    ORDER BY t.created_at ASC, t.id ASC
  `).all()
  return NextResponse.json(todos)
}

export async function POST(req: NextRequest) {
  const { conversation_id, title, details } = await req.json()
  const t = typeof title === 'string' ? title.trim() : ''
  if (!t) return NextResponse.json({ error: 'Titel ontbreekt' }, { status: 400 })
  const convId = Number.isInteger(conversation_id) ? conversation_id : null
  const d = typeof details === 'string' && details.trim() ? details.trim() : null
  const res = getDb().prepare('INSERT INTO todos (conversation_id, title, details) VALUES (?, ?, ?)').run(convId, t.slice(0, 300), d?.slice(0, 4000) ?? null)
  return NextResponse.json({ id: Number(res.lastInsertRowid) })
}
