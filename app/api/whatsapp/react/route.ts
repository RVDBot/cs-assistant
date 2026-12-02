import { NextRequest, NextResponse } from 'next/server'
import { hasSession, unauthorized } from '@/lib/session'
import { reactToMessage } from '@/lib/whatsapp-actions'

// React to a customer's message with an emoji, or take it back (empty emoji). Meta only.
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  const { message_id, emoji } = await req.json().catch(() => ({})) as { message_id?: number; emoji?: string }
  if (!Number.isInteger(message_id) || typeof emoji !== 'string' || emoji.length > 16) {
    return NextResponse.json({ error: 'message_id en emoji vereist' }, { status: 400 })
  }
  try {
    await reactToMessage(message_id!, emoji)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
