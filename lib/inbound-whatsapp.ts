import { shouldDetectLanguage } from './language'
import { getDb } from './db'
import { detectLanguage, translateToDutch } from './claude'
import { log } from './logger'
import { downloadAndStoreMedia } from './media'
import { sendPushToAllDevices } from './push'
import { unusualInbound, paramsSnapshot } from './twilio-guard'

export type InboundResult = 'stored' | 'duplicate' | 'reaction' | 'empty' | 'invalid'

/**
 * Processes one incoming WhatsApp message, given the fields Twilio posts to the webhook.
 * Used by the webhook and by "Gemiste berichten ophalen". A recovered message passes its
 * real send time (sentAt, SQLite format) and no push goes out for it.
 */
export async function processInboundMessage(
  params: Record<string, string>,
  { sentAt, notify = true }: { sentAt?: string; notify?: boolean } = {},
): Promise<InboundResult> {
  const from: string = params.From || ''
  const messageBody: string = params.Body || ''
  const messageSid: string = params.MessageSid || ''
  const reactionEmoji: string = params.ReactionEmoji || ''
  const reactionMessageSid: string = params.ReactionMessageSid || ''

  if (!from) {
    return 'invalid'
  }

  const db = getDb()

  // Requests the app can't place yet (reactions, unknown types): keep their full shape in the log
  if (unusualInbound(params)) {
    log('info', 'twilio', `Ongewoon WhatsApp-verzoek${params.MessageType ? ` (${params.MessageType})` : ''}`, paramsSnapshot(params))
  }

  // Handle incoming reaction
  if (reactionEmoji && reactionMessageSid) {
    // L2 fix: validate reaction is bounded
    if (reactionEmoji.length > 20) {
      return 'invalid'
    }

    const msg = db.prepare('SELECT id, reactions FROM messages WHERE twilio_sid = ?').get(reactionMessageSid) as
      { id: number; reactions: string } | undefined

    if (msg) {
      const existing: string[] = JSON.parse(msg.reactions || '[]')
      if (!existing.includes(reactionEmoji)) {
        existing.push(reactionEmoji)
        db.prepare('UPDATE messages SET reactions = ? WHERE id = ?').run(JSON.stringify(existing), msg.id)
        log('info', 'bericht', `Reactie ontvangen: ${reactionEmoji}`, { from, reactionMessageSid })
      }
    }
    return 'reaction'
  }

  // Already stored (a webhook retry, or recovered before): never twice
  if (messageSid && db.prepare('SELECT 1 FROM messages WHERE twilio_sid = ?').get(messageSid)) {
    return 'duplicate'
  }

  // Collect and download media attachments from Twilio
  const numMedia = parseInt(params.NumMedia || '0', 10)
  const mediaItems: Array<{ id: string; contentType: string }> = []
  for (let i = 0; i < numMedia; i++) {
    const url = params[`MediaUrl${i}`]
    const contentType = params[`MediaContentType${i}`] || 'application/octet-stream'
    if (url) {
      try {
        const id = await downloadAndStoreMedia(url, contentType)
        mediaItems.push({ id, contentType })
      } catch (e) {
        log('error', 'media', `Media downloaden mislukt: ${url}`, { error: e instanceof Error ? e.message : String(e) })
      }
    }
  }

  // Build display content for media-only messages
  let content = messageBody
  if (!content && mediaItems.length > 0) {
    const labels = mediaItems.map(m => {
      if (m.contentType.startsWith('image/')) return '📷 Afbeelding'
      if (m.contentType.startsWith('video/')) return '🎥 Video'
      if (m.contentType.startsWith('audio/')) return '🎵 Audio'
      return '📎 Bijlage'
    })
    content = labels.join(', ')
  }

  // Require body or media
  if (!content) {
    return 'empty'
  }

  // Upsert conversation (unarchive on new message, update last_inbound_at)
  if (!sentAt) {
    db.prepare(`
      INSERT INTO conversations (customer_phone, updated_at, last_message, unread_count, last_inbound_at)
      VALUES (?, CURRENT_TIMESTAMP, ?, 1, CURRENT_TIMESTAMP)
      ON CONFLICT(customer_phone) DO UPDATE SET
        updated_at     = CURRENT_TIMESTAMP,
        last_message   = excluded.last_message,
        unread_count   = unread_count + 1,
        is_archived    = 0,
        last_inbound_at = CURRENT_TIMESTAMP
    `).run(from, content.slice(0, 100))
  } else {
    // A recovered message keeps its real time and never pushes newer activity aside
    db.prepare(`
      INSERT INTO conversations (customer_phone, updated_at, last_message, unread_count, last_inbound_at)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(customer_phone) DO UPDATE SET
        updated_at      = MAX(updated_at, excluded.updated_at),
        last_message    = CASE WHEN excluded.updated_at >= updated_at THEN excluded.last_message ELSE last_message END,
        unread_count    = unread_count + 1,
        is_archived     = 0,
        last_inbound_at = MAX(COALESCE(last_inbound_at, ''), excluded.last_inbound_at)
    `).run(from, sentAt, content.slice(0, 100), sentAt)
  }

  const conv = db.prepare('SELECT id, detected_language, language_manual FROM conversations WHERE customer_phone = ?').get(from) as {
    id: number; detected_language: string; language_manual: number
  }

  let language = conv.detected_language || 'en'
  let dutchContent = content

  // Only translate if there's actual text (not just media labels)
  if (messageBody) {
    try {
      // Keep the conversation's language for short replies ("Thanks") and when it was set
      // by hand; the first message from this customer is always detected
      const priorInbound = db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND direction = 'inbound'`).get(conv.id) as { n: number }
      const detect = shouldDetectLanguage({
        current: conv.detected_language,
        manual: !!conv.language_manual,
        known: priorInbound.n > 0,
        text: messageBody,
      })

      if (detect) {
        language = await detectLanguage(messageBody, conv.id)
        if (language !== conv.detected_language) {
          db.prepare('UPDATE conversations SET detected_language = ? WHERE id = ?').run(language, conv.id)
        }
      }

      dutchContent = await translateToDutch(messageBody, language, conv.id)
    } catch (e) {
      log('error', 'ai', 'Vertaling mislukt', { error: e instanceof Error ? e.message : String(e), from }, conv.id)
    }
    // Prepend media labels to translated content if message has both text and media
    if (mediaItems.length > 0) {
      const labels = mediaItems.map(m => {
        if (m.contentType.startsWith('image/')) return '📷'
        if (m.contentType.startsWith('video/')) return '🎥'
        if (m.contentType.startsWith('audio/')) return '🎵'
        return '📎'
      }).join(' ')
      content = `${labels} ${content}`
      dutchContent = `${labels} ${dutchContent}`
    }
  }

  // Build media URLs JSON for storage
  const mediaJson = mediaItems.length > 0 ? JSON.stringify(mediaItems) : null

  db.prepare(`
    INSERT INTO messages (conversation_id, direction, content, content_dutch, language, twilio_sid, status, media_url, sent_at)
    VALUES (?, 'inbound', ?, ?, ?, ?, 'received', ?, COALESCE(?, CURRENT_TIMESTAMP))
  `).run(conv.id, content, dutchContent, language, messageSid, mediaJson, sentAt ?? null)

  if (notify) {
    try {
      const convRow = db.prepare('SELECT customer_name FROM conversations WHERE id = ?').get(conv.id) as { customer_name: string | null } | undefined
      const title = convRow?.customer_name || from.replace(/^whatsapp:/, '')
      await sendPushToAllDevices({
        title,
        body: dutchContent.slice(0, 140),
        url: `/?conversation=${conv.id}`,
        tag: `conv-${conv.id}`,
      })
    } catch (e) {
      log('error', 'push', 'Push verzenden na inbound WhatsApp mislukt', { error: e instanceof Error ? e.message : String(e) }, conv.id)
    }
  }

  log('info', 'bericht', `Inkomend bericht ontvangen (${language.toUpperCase()})`, { from, sid: messageSid, media: mediaItems.length || undefined, recovered: sentAt ? true : undefined }, conv.id)

  return 'stored'
}
