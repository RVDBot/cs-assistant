import { shouldDetectLanguage } from './language'
import { getDb } from './db'
import { detectLanguage, translateToDutch } from './claude'
import { log } from './logger'
import { storeMedia, downloadTwilioMedia } from './media'
import { sendPushToAllDevices } from './push'
import { claimMessage, releaseMessage } from './inbound-claim'

export type InboundResult = 'stored' | 'duplicate' | 'empty' | 'invalid'

export interface InboundMedia {
  contentType: string
  filename?: string
  download: () => Promise<Buffer>
}

/** One incoming WhatsApp message, whatever the provider (Twilio or Meta). */
export interface InboundMessage {
  /** Conversation key: 'whatsapp:+<digits>', or 'whatsapp:<BSUID>' without a phone number */
  from: string
  /** Meta's business-scoped user id, when known */
  userId?: string
  profileName?: string
  body: string
  /** The provider's message id (Twilio SM…, Meta wamid…), stored in messages.twilio_sid */
  messageId: string
  media: InboundMedia[]
  /** The provider id of the message this one replies to */
  replyTo?: string | null
  /** The real send time (SQLite format) for a message processed later; otherwise now */
  sentAt?: string
  /** The body is our own Dutch notice (an unsupported message), not the customer's words */
  notice?: boolean
}

/** Twilio's webhook fields as a neutral message, or a reaction, or invalid. */
export function twilioToInbound(params: Record<string, string>):
  | { kind: 'message'; message: InboundMessage }
  | { kind: 'reaction'; targetId: string; emoji: string | null }
  | { kind: 'invalid' } {
  if (!params.From) return { kind: 'invalid' }
  if (params.ReactionEmoji && params.ReactionMessageSid) {
    if (params.ReactionEmoji.length > 20) return { kind: 'invalid' }
    return { kind: 'reaction', targetId: params.ReactionMessageSid, emoji: params.ReactionEmoji }
  }
  const media: InboundMedia[] = []
  const numMedia = parseInt(params.NumMedia || '0', 10)
  for (let i = 0; i < numMedia; i++) {
    const url = params[`MediaUrl${i}`]
    if (url) media.push({ contentType: params[`MediaContentType${i}`] || 'application/octet-stream', download: () => downloadTwilioMedia(url) })
  }
  return {
    kind: 'message',
    message: {
      from: params.From,
      ...(params.ProfileName ? { profileName: params.ProfileName } : {}),
      body: params.Body || '',
      messageId: params.MessageSid || '',
      media,
      replyTo: params.OriginalRepliedMessageSid || null,
    },
  }
}

/**
 * A customer reacted to a message (or took the reaction back: emoji null). WhatsApp allows one
 * reaction per person per message, so it replaces what was there. False when the message is unknown.
 */
export function applyReaction(targetId: string, emoji: string | null): boolean {
  if (!targetId) return false
  const db = getDb()
  const msg = db.prepare('SELECT id, conversation_id FROM messages WHERE twilio_sid = ?').get(targetId) as
    { id: number; conversation_id: number } | undefined
  if (!msg) return false
  db.prepare('UPDATE messages SET reactions = ? WHERE id = ?').run(JSON.stringify(emoji ? [emoji] : []), msg.id)
  log('info', 'bericht', emoji ? `Reactie ontvangen: ${emoji}` : 'Reactie ingetrokken', { target: targetId }, msg.conversation_id)
  return true
}

/**
 * Processes one incoming WhatsApp message: conversation, translation, media, push.
 * Used by both webhooks and by "Gemiste berichten ophalen" (sentAt set, notify false).
 */
export async function processInboundMessage(msg: InboundMessage, { notify = true }: { notify?: boolean } = {}): Promise<InboundResult> {
  const messageSid = msg.messageId

  if (!msg.from) {
    return 'invalid'
  }

  const db = getDb()

  // Already stored (a webhook retry, or recovered before): never twice
  if (messageSid && db.prepare('SELECT 1 FROM messages WHERE twilio_sid = ?').get(messageSid)) {
    return 'duplicate'
  }
  // Still being processed by an earlier delivery (it waits on the AI before storing): never twice
  if (!claimMessage(messageSid)) {
    return 'duplicate'
  }
  try {
    return await storeInbound(msg, notify)
  } finally {
    releaseMessage(messageSid)
  }
}

async function storeInbound(msg: InboundMessage, notify: boolean): Promise<InboundResult> {
  const from = msg.from
  const messageBody = msg.body
  const messageSid = msg.messageId
  const sentAt = msg.sentAt
  const db = getDb()

  // Download and store the attachments
  const mediaItems: Array<{ id: string; contentType: string; name?: string }> = []
  for (const m of msg.media) {
    try {
      const id = storeMedia(await m.download(), m.contentType)
      mediaItems.push({ id, contentType: m.contentType, ...(m.filename ? { name: m.filename } : {}) })
    } catch (e) {
      log('error', 'media', 'Media downloaden mislukt', { error: e instanceof Error ? e.message : String(e), messageId: messageSid })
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
  if (msg.userId) db.prepare('UPDATE conversations SET wa_user_id = ? WHERE id = ?').run(msg.userId, conv.id)

  let language = conv.detected_language || 'en'
  let dutchContent = content

  // Only translate if there's actual text (not just media labels). Our own Dutch notice is
  // neither translated nor used to detect the customer's language.
  if (messageBody && !msg.notice) {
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
    INSERT INTO messages (conversation_id, direction, content, content_dutch, language, twilio_sid, status, media_url, sent_at, reply_to)
    VALUES (?, 'inbound', ?, ?, ?, ?, 'received', ?, COALESCE(?, CURRENT_TIMESTAMP), ?)
  `).run(conv.id, content, dutchContent, language, messageSid, mediaJson, sentAt ?? null, msg.replyTo || null)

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
