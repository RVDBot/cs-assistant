import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'

// Open to-do's (oldest first) plus how many are in the archive. With ?done=1: the
// archive, most recently finished first.
export async function GET(req: NextRequest) {
  const db = getDb()
  const select = `
    SELECT t.id, t.conversation_id, t.title, t.details, t.created_at, t.done_at,
           c.customer_name, c.customer_phone, c.customer_email
    FROM todos t LEFT JOIN conversations c ON c.id = t.conversation_id`
  if (req.nextUrl.searchParams.get('done') === '1') {
    return NextResponse.json(db.prepare(`${select} WHERE t.done = 1 ORDER BY t.done_at DESC, t.id DESC LIMIT 300`).all())
  }
  const open = db.prepare(`${select} WHERE t.done = 0 ORDER BY t.created_at ASC, t.id ASC`).all()
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM todos WHERE done = 1').get() as { n: number }
  return NextResponse.json({ open, done_count: n })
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
