import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'

export async function GET(req: NextRequest) {
  const db = getDb()
  const archived = req.nextUrl.searchParams.get('archived') === '1'
  // A conversation made for an order error or a return stays out of the list until it has a message
  const conversations = db.prepare(`
    SELECT * FROM conversations c
    WHERE c.is_archived = ?
      AND (EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)
        OR (c.id NOT IN (SELECT conversation_id FROM order_errors WHERE conversation_id IS NOT NULL)
          AND c.id NOT IN (SELECT conversation_id FROM returns WHERE conversation_id IS NOT NULL)))
    ORDER BY c.updated_at DESC
  `).all(archived ? 1 : 0)
  return NextResponse.json(conversations)
}
