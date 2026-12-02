import { NextRequest, NextResponse } from 'next/server'
import { hasSession, unauthorized } from '@/lib/session'
import { markConversationRead } from '@/lib/whatsapp-actions'

// The owner looks at the conversation: blue ticks for the customer (Meta only)
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  const { conversation_id } = await req.json().catch(() => ({})) as { conversation_id?: number }
  if (!Number.isInteger(conversation_id)) return NextResponse.json({ error: 'conversation_id vereist' }, { status: 400 })
  return NextResponse.json({ marked: await markConversationRead(conversation_id!) })
}
