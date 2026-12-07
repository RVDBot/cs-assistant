import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { sendWhatsAppText, providerName, providerLogCategory } from '@/lib/whatsapp'
import { sendEmail, getAccountForConversation, getEmailAccounts, getEmailAccountById } from '@/lib/email'
import { takeDraft, settleDraftScore, learnFromInteraction, lastInboundDutch } from '@/lib/learning'
import { sentOutcome } from '@/lib/confidence'
import { log } from '@/lib/logger'
import { emailAttachments } from '@/lib/media'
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

  const sendChannel = channel || (conv.customer_phone ? 'whatsapp' : 'email')

  let twilioSid: string | null = null
  let emailMessageId: string | null = null
  let emailSubject: string | null = null
  let emailAccountId: number | null = null

  if (sendChannel === 'email' && conv.customer_email) {
    // Get last email subject for threading
    const lastEmail = db.prepare(
      `SELECT email_subject, email_message_id FROM messages WHERE conversation_id = ? AND channel = 'email' ORDER BY sent_at DESC LIMIT 1`
    ).get(conversation_id) as { email_subject: string | null; email_message_id: string | null } | undefined

    // A first mail about an order error or a return names the order and goes out from the account that reads the order errors
    const firstAboutOrderError = !lastEmail ? activeOrderErrorForConversation(conversation_id) : undefined
    const firstAboutReturn = !lastEmail && !firstAboutOrderError ? currentReturnForConversation(conversation_id) : undefined
    const firstOrderNumber = firstAboutOrderError?.order_number || firstAboutReturn?.order_number
    emailSubject = lastEmail?.email_subject
      ? (lastEmail.email_subject.startsWith('Re: ') ? lastEmail.email_subject : `Re: ${lastEmail.email_subject}`)
      : firstOrderNumber ? `Speed Rope Shop – ${firstOrderNumber}` : 'Reactie van SpeedRope Shop'
    const inReplyTo = lastEmail?.email_message_id || undefined
    const orderErrorAccount = firstAboutOrderError || firstAboutReturn ? orderErrorAccountId(getEmailAccounts()) : null
    const account = (orderErrorAccount != null ? getEmailAccountById(orderErrorAccount) : undefined) ?? getAccountForConversation(conversation_id)
    const attachments = emailAttachments(media)
    if (!attachments) return NextResponse.json({ error: 'Bijlage niet gevonden' }, { status: 400 })

    try {
      const result = await sendEmail(conv.customer_email, emailSubject, answer_customer_lang, inReplyTo, account?.id, attachments)
      emailMessageId = result.messageId
      emailAccountId = result.accountId
      log('info', 'bericht', 'AI-antwoord verstuurd via email', { to: conv.customer_email, account: account?.name }, conversation_id)
    } catch (e) {
      console.error('Email send error:', e)
      log('error', 'bericht', 'Email versturen mislukt', { error: String(e), to: conv.customer_email }, conversation_id)
    }
  } else if (conv.customer_phone) {
    try {
      twilioSid = await sendWhatsAppText(conv.customer_phone, answer_customer_lang, { media })
      log('info', providerLogCategory(), `Bericht verstuurd via ${providerName()}`, { sid: twilioSid, to: conv.customer_phone, media: media.length || undefined }, conversation_id)
    } catch (e) {
      console.error('WhatsApp send error:', e)
      log('error', providerLogCategory(), `Versturen via ${providerName()} mislukt`, { error: String(e), to: conv.customer_phone }, conversation_id)
    }
  }

  const sent = !!(twilioSid || emailMessageId)

  // Save outbound message
  db.prepare(`
    INSERT INTO messages (conversation_id, direction, content, content_customer_lang, language, twilio_sid, status, channel, email_subject, email_message_id, email_account_id, media_url)
    VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    conversation_id,
    answer_dutch || answer_customer_lang,
    answer_customer_lang,
    conv.detected_language,
    twilioSid,
    sent ? 'sent' : 'demo',
    sendChannel,
    emailSubject,
    emailMessageId,
    emailAccountId,
    media.length ? JSON.stringify(media) : null,
  )

  db.prepare(`
    UPDATE conversations SET updated_at = CURRENT_TIMESTAMP, last_message = ? WHERE id = ?
  `).run(answer_customer_lang.slice(0, 100), conversation_id)

  // Op de achtergrond leren van wat het team aan het AI-concept veranderde. Een
  // ongewijzigd verstuurd concept leert niets nieuws: dat kwam al uit kennisbank of site.
  const draft = takeDraft(conversation_id)
  const customerMessage = lastInboundDutch(conversation_id)
  const finalAnswer = answer_dutch || answer_customer_lang
  const edited = !!draft && (draft.instructions.length > 0 || draft.draft.trim() !== finalAnswer.trim())
  // For the confidence overview: sent as the AI wrote it, or after corrections
  if (draft?.scoreId) settleDraftScore(draft.scoreId, sentOutcome(draft.instructions, draft.draft, finalAnswer))
  if (customerMessage && edited) {
    learnFromInteraction({
      conversationId: conversation_id,
      customerMessage,
      finalAnswer,
      aiDraft: draft.draft,
      instructions: draft.instructions,
      origin: 'ai',
    })
  }

  log('info', 'ai', 'AI-antwoord verstuurd', { demo: !sent, channel: sendChannel }, conversation_id)
  return NextResponse.json({ ok: true, twilio_sid: twilioSid })
}
