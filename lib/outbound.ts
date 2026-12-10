// Outgoing messages (typed in the reply box or the AI answer) are held 20 seconds before they
// really go out, so the team can take one back: WhatsApp and mail cannot recall a sent message.
// The routes store the message as 'held'; a timer in the server sends it once its time is up,
// also after a restart.
import { getDb } from '@/lib/db'
import { sendWhatsAppText, providerName, providerLogCategory } from '@/lib/whatsapp'
import { errorCodeFrom } from '@/lib/message-status'
import { sendEmail } from '@/lib/email'
import { sendMetaTemplate } from '@/lib/meta'
import { sendWhatsAppTemplate } from '@/lib/twilio'
import { log } from '@/lib/logger'
import { emailAttachments } from '@/lib/media'
import { takeDraft, settleDraftScore, learnFromInteraction, lastInboundDutch } from '@/lib/learning'
import { sentOutcome } from '@/lib/confidence'
import { holdUntil } from '@/lib/send-hold'
import type { StoredMedia } from '@/lib/file-types'

export type SendKind = 'manual' | 'ai' | 'template'

/** The template call a held template message makes, and the values typed in (to restore them). */
export type TemplateCall = { name: string; values: Record<string, string> } & (
  | { provider: 'meta'; metaName: string; language: string; params: string[] }
  | { provider: 'twilio'; contentSid: string; contentVariables: Record<string, string>; language: string }
)

export interface HeldMessage {
  conversationId: number
  kind: SendKind
  channel: 'whatsapp' | 'email'
  /** What the chat shows as the team's text: Dutch for an AI answer */
  content: string
  /** What the chat shows as sent to the customer */
  customerText: string
  /** Exactly what goes out (empty for a file without text) */
  sendText: string
  language: string | null
  media: StoredMedia[]
  replyTo?: string | null
  email?: { subject: string; inReplyTo: string | null; accountId: number | null }
  template?: { id: number; call: TemplateCall }
}

/** Stores the message as held; it goes out after 20 seconds unless taken back. */
export function holdMessage(m: HeldMessage, now = new Date()): number {
  const db = getDb()
  const result = db.prepare(`
    INSERT INTO messages (conversation_id, direction, content, content_customer_lang, language, status, channel,
      email_subject, email_in_reply_to, email_account_id, media_url, reply_to, send_after, send_text, send_kind,
      template_id, send_template)
    VALUES (?, 'outbound', ?, ?, ?, 'held', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    m.conversationId, m.content, m.customerText, m.language, m.channel,
    m.email?.subject ?? null, m.email?.inReplyTo ?? null, m.email?.accountId ?? null,
    m.media.length ? JSON.stringify(m.media) : null,
    m.channel === 'whatsapp' ? m.replyTo || null : null,
    holdUntil(now), m.sendText, m.kind,
    m.template?.id ?? null, m.template ? JSON.stringify(m.template.call) : null,
  )
  db.prepare('UPDATE conversations SET updated_at = CURRENT_TIMESTAMP, last_message = ? WHERE id = ?')
    .run(m.customerText.slice(0, 100), m.conversationId)
  return Number(result.lastInsertRowid)
}

interface MessageRow {
  id: number
  conversation_id: number
  content: string
  content_customer_lang: string | null
  channel: string
  email_subject: string | null
  email_in_reply_to: string | null
  email_account_id: number | null
  media_url: string | null
  reply_to: string | null
  send_text: string | null
  send_kind: string | null
  template_id: number | null
  send_template: string | null
}

function templateCallOf(row: { send_template: string | null }): TemplateCall | null {
  if (!row.send_template) return null
  try { return JSON.parse(row.send_template) as TemplateCall } catch { return null }
}

function kindOf(row: { send_kind: string | null }): SendKind {
  return row.send_kind === 'ai' || row.send_kind === 'template' ? row.send_kind : 'manual'
}

function mediaOf(row: { media_url: string | null }): StoredMedia[] {
  if (!row.media_url) return []
  try {
    const parsed = JSON.parse(row.media_url)
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}

/** Takes a held message back. Null when it already went out (or never existed). */
export function takeBack(id: number): {
  conversationId: number; kind: SendKind; channel: string; content: string; customerText: string
  sendText: string; media: StoredMedia[]; replyTo: string | null
  /** A template: which one, and the values that were typed in */
  templateId: number | null; templateValues: Record<string, string> | null
} | null {
  const db = getDb()
  return db.transaction(() => {
    const row = db.prepare(`SELECT * FROM messages WHERE id = ? AND status = 'held'`).get(id) as MessageRow | undefined
    if (!row) return null
    db.prepare(`DELETE FROM messages WHERE id = ? AND status = 'held'`).run(id)
    // The conversation list shows the message before it again
    const before = db.prepare(`
      SELECT content, content_customer_lang, direction FROM messages WHERE conversation_id = ? ORDER BY sent_at DESC, id DESC LIMIT 1
    `).get(row.conversation_id) as { content: string; content_customer_lang: string | null; direction: string } | undefined
    db.prepare('UPDATE conversations SET last_message = ? WHERE id = ?').run(
      before ? ((before.direction === 'outbound' && before.content_customer_lang) || before.content).slice(0, 100) : null,
      row.conversation_id,
    )
    log('info', 'bericht', 'Bericht ingetrokken voor het verstuurd werd', { channel: row.channel }, row.conversation_id)
    return {
      conversationId: row.conversation_id,
      kind: kindOf(row),
      channel: row.channel,
      content: row.content,
      customerText: row.content_customer_lang || row.content,
      sendText: row.send_text ?? '',
      media: mediaOf(row),
      replyTo: row.reply_to,
      templateId: row.template_id,
      templateValues: templateCallOf(row)?.values ?? null,
    }
  })()
}

/** Sends one held message whose time is up. Claims it first, so it never goes out twice. */
export async function deliverHeld(id: number): Promise<void> {
  const db = getDb()
  const claimed = db.prepare(`UPDATE messages SET status = 'sending' WHERE id = ? AND status = 'held'`).run(id)
  if (claimed.changes !== 1) return
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow
  const conv = db.prepare('SELECT customer_phone, customer_email FROM conversations WHERE id = ?').get(row.conversation_id) as
    { customer_phone: string | null; customer_email: string | null } | undefined
  if (kindOf(row) === 'template') return deliverTemplate(row, conv?.customer_phone ?? null)
  const media = mediaOf(row)
  const text = row.send_text ?? row.content_customer_lang ?? row.content
  const ai = row.send_kind === 'ai'
  const who = ai ? 'AI-antwoord' : 'Handmatig bericht'

  let sid: string | null = null
  let emailMessageId: string | null = null
  let accountId: number | null = null
  let errorCode: string | null = null

  if (row.channel === 'email' && conv?.customer_email) {
    try {
      const attachments = emailAttachments(media)
      if (!attachments) throw new Error('Bijlage niet gevonden')
      const result = await sendEmail(conv.customer_email, row.email_subject || 'Reactie van SpeedRope Shop', text,
        row.email_in_reply_to || undefined, row.email_account_id ?? undefined, attachments)
      emailMessageId = result.messageId
      accountId = result.accountId
      log('info', 'bericht', `${who} verstuurd via email`, { to: conv.customer_email }, row.conversation_id)
    } catch (e) {
      log('error', 'bericht', `${who} via email versturen mislukt`, { error: e instanceof Error ? e.message : String(e), to: conv.customer_email }, row.conversation_id)
    }
  } else if (conv?.customer_phone) {
    try {
      sid = await sendWhatsAppText(conv.customer_phone, text, { media, replyTo: row.reply_to })
      log('info', providerLogCategory(), `${who} verstuurd via ${providerName()}`, { sid, to: conv.customer_phone, media: media.length || undefined }, row.conversation_id)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      errorCode = errorCodeFrom(message)
      log('error', providerLogCategory(), `${who} versturen via ${providerName()} mislukt`, { error: message, to: conv.customer_phone }, row.conversation_id)
    }
  }

  const sent = !!(sid || emailMessageId)
  db.prepare(`
    UPDATE messages SET status = ?, status_error = ?, twilio_sid = ?, email_message_id = ?, email_account_id = COALESCE(?, email_account_id)
    WHERE id = ?
  `).run(sent ? 'sent' : errorCode ? 'failed' : 'demo', sent ? null : errorCode, sid, emailMessageId, accountId, id)

  learnFromSent(row.conversation_id, ai, row.content)
}

async function deliverTemplate(row: MessageRow, phone: string | null) {
  const call = templateCallOf(row)
  let sid: string | null = null
  let errorCode: string | null = null
  if (call && phone) {
    try {
      sid = call.provider === 'meta'
        ? await sendMetaTemplate(phone, call.metaName, call.language, call.params)
        : await sendWhatsAppTemplate(phone, call.contentSid, call.contentVariables)
      log('info', call.provider === 'meta' ? 'whatsapp' : 'twilio', `Template "${call.name}" verstuurd (${call.language})`, { sid, to: phone }, row.conversation_id)
    } catch (e) {
      // Twilio's error carries its code next to the message; Meta's is in the message
      const err = e as { code?: number; status?: number; moreInfo?: string; details?: unknown }
      const message = e instanceof Error ? e.message : String(e)
      errorCode = errorCodeFrom(message) ?? (err?.code ? String(err.code) : null)
      log('error', call.provider === 'meta' ? 'whatsapp' : 'twilio', `Template "${call.name}" versturen mislukt`, {
        error: message, language: call.language, to: phone,
        ...(call.provider === 'twilio' ? { twilio_code: err?.code, twilio_status: err?.status, more_info: err?.moreInfo, details: err?.details, content_sid: call.contentSid } : {}),
      }, row.conversation_id)
    }
  }
  getDb().prepare('UPDATE messages SET status = ?, status_error = ?, twilio_sid = ? WHERE id = ?')
    .run(sid ? 'sent' : errorCode ? 'failed' : 'demo', sid ? null : errorCode, sid, row.id)
}

// What the team did with the AI draft, for the confidence overview and the knowledge base. Only
// once the message really went out: a message taken back puts the draft back in the AI panel.
function learnFromSent(conversationId: number, ai: boolean, finalAnswer: string) {
  const draft = takeDraft(conversationId)
  const customerMessage = lastInboundDutch(conversationId)
  if (!ai) {
    // The AI draft was set aside for the team member's own text. Short messages ("Top, fijne
    // dag!") teach nothing and only cost a call.
    if (draft?.scoreId) settleDraftScore(draft.scoreId, 'manual')
    if (finalAnswer.trim().length >= 20 && customerMessage) {
      learnFromInteraction({
        conversationId, customerMessage, finalAnswer,
        aiDraft: draft?.draft ?? null, instructions: draft?.instructions ?? [], origin: 'manual',
      })
    }
    return
  }
  // A draft sent unchanged teaches nothing new: that came from the knowledge base or the site
  if (draft?.scoreId) settleDraftScore(draft.scoreId, sentOutcome(draft.instructions, draft.draft, finalAnswer))
  const edited = !!draft && (draft.instructions.length > 0 || draft.draft.trim() !== finalAnswer.trim())
  if (draft && customerMessage && edited) {
    learnFromInteraction({
      conversationId, customerMessage, finalAnswer,
      aiDraft: draft.draft, instructions: draft.instructions, origin: 'ai',
    })
  }
}

/** Sends every held message whose 20 seconds are up, each on its own. */
export function deliverDueMessages(now = new Date()): Promise<void[]> {
  const due = getDb().prepare(`SELECT id FROM messages WHERE status = 'held' AND send_after <= ?`)
    .all(now.toISOString()) as { id: number }[]
  return Promise.all(due.map(({ id }) => deliverHeld(id).catch(e => {
    log('error', 'bericht', 'Vastgehouden bericht versturen mislukt', { error: e instanceof Error ? e.message : String(e) })
  })))
}

const TIMER = Symbol.for('cs-assistant.held-sender')

/** Checks every second for held messages whose time is up; started once with the server. */
export function startHeldSender() {
  const g = globalThis as { [TIMER]?: ReturnType<typeof setInterval> }
  if (g[TIMER]) return
  g[TIMER] = setInterval(() => { deliverDueMessages().catch(() => {}) }, 1000)
}
