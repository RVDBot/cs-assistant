import { NextRequest, NextResponse } from 'next/server'
import { hasSession, unauthorized } from '@/lib/session'
import { typingInConversation } from '@/lib/whatsapp-actions'

// The owner is typing a reply: "typt…" for the customer (Meta only, up to 25 seconds)
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  const { conversation_id } = await req.json().catch(() => ({})) as { conversation_id?: number }
  if (!Number.isInteger(conversation_id)) return NextResponse.json({ error: 'conversation_id vereist' }, { status: 400 })
  return NextResponse.json({ sent: await typingInConversation(conversation_id!) })
}
