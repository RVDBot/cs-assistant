import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { sendWhatsAppText, providerName, providerLogCategory } from '@/lib/whatsapp'
import { errorCodeFrom } from '@/lib/message-status'
import { sendEmail, getAccountForConversation } from '@/lib/email'
import { log } from '@/lib/logger'
import { emailAttachments } from '@/lib/media'
import { isSafeMediaId } from '@/lib/file-types'
import { takeDraft, settleDraftScore, learnFromInteraction, lastInboundDutch } from '@/lib/learning'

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

  const sendChannel = channel || (conv.customer_phone ? 'whatsapp' : 'email')

  let twilioSid: string | null = null
  let emailMessageId: string | null = null
  let emailSubject: string | null = null
  let emailAccountId: number | null = null
  let sendErrorCode: string | null = null

  if (sendChannel === 'email' && conv.customer_email) {
    // Get last email subject for threading
    const lastEmail = db.prepare(
      `SELECT email_subject, email_message_id FROM messages WHERE conversation_id = ? AND channel = 'email' ORDER BY sent_at DESC LIMIT 1`
    ).get(conversation_id) as { email_subject: string | null; email_message_id: string | null } | undefined

    emailSubject = lastEmail?.email_subject
      ? (lastEmail.email_subject.startsWith('Re: ') ? lastEmail.email_subject : `Re: ${lastEmail.email_subject}`)
      : 'Reactie van SpeedRope Shop'
    const inReplyTo = lastEmail?.email_message_id || undefined
    const account = getAccountForConversation(conversation_id)

    // Every attachment (photos, invoice pdf) goes along as a mail attachment
    const attachments = emailAttachments(media || [])
    if (!attachments) return NextResponse.json({ error: 'Bijlage niet gevonden' }, { status: 400 })

    try {
      const result = await sendEmail(conv.customer_email, emailSubject, content, inReplyTo, account?.id, attachments)
      emailMessageId = result.messageId
      emailAccountId = result.accountId
      log('info', 'bericht', 'Handmatig email verstuurd', { to: conv.customer_email, account: account?.name }, conversation_id)
    } catch (e) {
      log('error', 'bericht', 'Handmatig email versturen mislukt', { error: e instanceof Error ? e.message : String(e) }, conversation_id)
    }
  } else if (conv.customer_phone) {
    try {
      twilioSid = await sendWhatsAppText(conv.customer_phone, content || '', { media: media || [], replyTo: reply_to })
      log('info', providerLogCategory(), `Handmatig bericht verstuurd via ${providerName()}`, { sid: twilioSid, to: conv.customer_phone, media: media?.length || undefined }, conversation_id)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      sendErrorCode = errorCodeFrom(message)
      log('error', providerLogCategory(), `Handmatig versturen via ${providerName()} mislukt`, { error: message }, conversation_id)
    }
  }

  const sent = !!(twilioSid || emailMessageId)
  log('info', 'bericht', 'Handmatig bericht verstuurd', { demo: !sent, channel: sendChannel }, conversation_id)

  const mediaJson = media?.length ? JSON.stringify(media) : null
  const displayContent = content || (media?.length ? (media[0].name ? `📎 ${media[0].name}` : '📷 Afbeelding') : '')

  const result = db.prepare(`
    INSERT INTO messages (conversation_id, direction, content, content_customer_lang, language, twilio_sid, status, status_error, channel, email_subject, email_message_id, email_account_id, media_url, reply_to)
    VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(conversation_id, displayContent, displayContent, conv.detected_language, twilioSid, sent ? 'sent' : sendErrorCode ? 'failed' : 'demo', sent ? null : sendErrorCode, sendChannel, emailSubject, emailMessageId, emailAccountId, mediaJson, sendChannel === 'whatsapp' ? reply_to || null : null)

  db.prepare(`
    UPDATE conversations SET updated_at = CURRENT_TIMESTAMP, last_message = ? WHERE id = ?
  `).run(displayContent.slice(0, 100), conversation_id)

  // Zelf getypte antwoorden zijn de belangrijkste bron voor de kennisbank, zeker als er
  // een AI-concept klaarstond dat niet gebruikt werd. Korte berichten ("Top, fijne dag!")
  // leren niets en kosten alleen een aanroep.
  const draft = takeDraft(conversation_id)
  // For the confidence overview: the AI draft was set aside for the team member's own text
  if (draft?.scoreId) settleDraftScore(draft.scoreId, 'manual')
  const customerMessage = lastInboundDutch(conversation_id)
  if (content && content.trim().length >= 20 && customerMessage) {
    learnFromInteraction({
      conversationId: conversation_id,
      customerMessage,
      finalAnswer: content,
      aiDraft: draft?.draft ?? null,
      instructions: draft?.instructions ?? [],
      origin: 'manual',
    })
  }

  return NextResponse.json({ id: result.lastInsertRowid, twilio_sid: twilioSid })
}
