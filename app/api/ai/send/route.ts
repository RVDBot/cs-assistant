import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { getAccountForConversation, getEmailAccounts, getEmailAccountById } from '@/lib/email'
import { emailAttachments } from '@/lib/media'
import { holdMessage } from '@/lib/outbound'
import { validStoredMedia } from '@/lib/file-types'
import { activeOrderErrorForConversation } from '@/lib/order-errors'
import { currentReturnForConversation } from '@/lib/returns-store'
import { orderErrorAccountId } from '@/lib/order-error'

export async function POST(req: NextRequest) {
  const { conversation_id, answer_dutch, answer_customer_lang, channel, media: rawMedia } = await req.json()

  if (!conversation_id || !answer_customer_lang) {
    return NextResponse.json({ error: 'Missing fields' }, { status: 400 })
  }
  // Attachments from the reply box (the invoice pdf) go along with the AI answer
  const media = validStoredMedia(rawMedia)
  if (!media) return NextResponse.json({ error: 'Bijlage niet gevonden' }, { status: 400 })

  const db = getDb()
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversation_id) as {
    id: number; customer_phone: string | null; customer_email: string | null; detected_language: string
  } | undefined

  if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const sendChannel: 'whatsapp' | 'email' = channel === 'email' || (!channel && !conv.customer_phone) ? 'email' : 'whatsapp'

  let email: { subject: string; inReplyTo: string | null; accountId: number | null } | undefined
  if (sendChannel === 'email' && conv.customer_email) {
    // Threading: the same subject and a reply to the last mail
    const lastEmail = db.prepare(
      `SELECT email_subject, email_message_id FROM messages WHERE conversation_id = ? AND channel = 'email' AND email_message_id IS NOT NULL ORDER BY sent_at DESC LIMIT 1`
    ).get(conversation_id) as { email_subject: string | null; email_message_id: string | null } | undefined

    // A first mail about an order error or a return names the order and goes out from the account that reads the order errors
    const firstAboutOrderError = !lastEmail ? activeOrderErrorForConversation(conversation_id) : undefined
    const firstAboutReturn = !lastEmail && !firstAboutOrderError ? currentReturnForConversation(conversation_id) : undefined
    const firstOrderNumber = firstAboutOrderError?.order_number || firstAboutReturn?.order_number
    const subject = lastEmail?.email_subject
      ? (lastEmail.email_subject.startsWith('Re: ') ? lastEmail.email_subject : `Re: ${lastEmail.email_subject}`)
      : firstOrderNumber ? `Speed Rope Shop – ${firstOrderNumber}` : 'Reactie van SpeedRope Shop'
    const orderErrorAccount = firstAboutOrderError || firstAboutReturn ? orderErrorAccountId(getEmailAccounts()) : null
    const account = (orderErrorAccount != null ? getEmailAccountById(orderErrorAccount) : undefined) ?? getAccountForConversation(conversation_id)
    if (!emailAttachments(media)) return NextResponse.json({ error: 'Bijlage niet gevonden' }, { status: 400 })
    email = { subject, inReplyTo: lastEmail?.email_message_id || null, accountId: account?.id ?? null }
  }

  // Held 20 seconds so it can still be taken back; the server sends it after that and then
  // learns from what the team changed in the draft
  const id = holdMessage({
    conversationId: conversation_id,
    kind: 'ai',
    channel: sendChannel,
    content: answer_dutch || answer_customer_lang,
    customerText: answer_customer_lang,
    sendText: answer_customer_lang,
    language: conv.detected_language,
    media,
    email,
  })
  return NextResponse.json({ ok: true, id, held: true })
}
