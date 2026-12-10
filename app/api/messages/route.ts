import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { getAccountForConversation } from '@/lib/email'
import { emailAttachments } from '@/lib/media'
import { isSafeMediaId } from '@/lib/file-types'
import { holdMessage } from '@/lib/outbound'

export async function POST(req: NextRequest) {
  const body = await req.json()
  const { conversation_id, content, channel, media, reply_to } = body as {
    conversation_id: number
    content: string
    channel?: string
    media?: Array<{ id: string; contentType: string; name?: string }>
    /** The provider id of the customer message this answers (Meta shows it as a quote) */
    reply_to?: string | null
  }

  if (!conversation_id || (!content && !media?.length)) {
    return NextResponse.json({ error: 'Missing fields' }, { status: 400 })
  }
  if (media?.some(m => !isSafeMediaId(m.id))) {
    return NextResponse.json({ error: 'Bijlage niet gevonden' }, { status: 400 })
  }

  const db = getDb()
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversation_id) as {
    id: number; customer_phone: string | null; customer_email: string | null; detected_language: string
  } | undefined

  if (!conv) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })

  const sendChannel: 'whatsapp' | 'email' = channel === 'email' || (!channel && !conv.customer_phone) ? 'email' : 'whatsapp'
  const mediaList = media || []

  let email: { subject: string; inReplyTo: string | null; accountId: number | null } | undefined
  if (sendChannel === 'email' && conv.customer_email) {
    // Threading: the same subject and a reply to the last mail
    const lastEmail = db.prepare(
      `SELECT email_subject, email_message_id FROM messages WHERE conversation_id = ? AND channel = 'email' AND email_message_id IS NOT NULL ORDER BY sent_at DESC LIMIT 1`
    ).get(conversation_id) as { email_subject: string | null; email_message_id: string | null } | undefined
    const subject = lastEmail?.email_subject
      ? (lastEmail.email_subject.startsWith('Re: ') ? lastEmail.email_subject : `Re: ${lastEmail.email_subject}`)
      : 'Reactie van SpeedRope Shop'
    // Every attachment (photos, invoice pdf) goes along as a mail attachment
    if (!emailAttachments(mediaList)) return NextResponse.json({ error: 'Bijlage niet gevonden' }, { status: 400 })
    email = { subject, inReplyTo: lastEmail?.email_message_id || null, accountId: getAccountForConversation(conversation_id)?.id ?? null }
  }

  const displayContent = content || (mediaList.length ? (mediaList[0].name ? `📎 ${mediaList[0].name}` : '📷 Afbeelding') : '')
  // Held 20 seconds so it can still be taken back; the server sends it after that
  const id = holdMessage({
    conversationId: conversation_id,
    kind: 'manual',
    channel: sendChannel,
    content: displayContent,
    customerText: displayContent,
    sendText: content || '',
    language: conv.detected_language,
    media: mediaList,
    replyTo: reply_to,
    email,
  })
  return NextResponse.json({ id, held: true })
}
