// Meta WhatsApp Cloud API: reading webhooks into provider-neutral events and building the
// JSON the Graph API expects. Without imports, so tests/ can load this file directly.

// --- Webhook signature ---

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('')
}

/** True when X-Hub-Signature-256 is the HMAC-SHA256 of the raw body with the app secret. */
export async function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!appSecret || !header?.startsWith('sha256=')) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const expected = toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)))
  const given = header.slice('sha256='.length)
  if (given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i)
  return diff === 0
}

// --- Customers ---

/** 'whatsapp:+<digits>' like the Twilio conversations, or 'whatsapp:<BSUID>' without a phone number. */
export function customerKey(from: string | undefined, userId: string | undefined): string | null {
  const digits = (from || '').replace(/\D/g, '')
  if (digits) return `whatsapp:+${digits}`
  return userId ? `whatsapp:${userId}` : null
}

// --- Webhook events ---

export interface MetaInbound {
  id: string
  from: string
  userId?: string
  profileName?: string
  timestamp: number
  type: string
  text: string
  media: { id: string; mimeType: string; filename?: string } | null
  replyTo: string | null
  /** For type 'unsupported': what Meta did not pass on (edit, album, poll_creation, …) */
  unsupportedType?: string
  /** The text is our own Dutch notice, not the customer's words: not translated */
  notice?: boolean
}

export type MetaEvent =
  | { kind: 'message'; message: MetaInbound }
  | { kind: 'reaction'; from: string; userId?: string; targetId: string; emoji: string | null }
  | { kind: 'status'; id: string; status: string; errorCode: string | null }
  | { kind: 'template'; templateId: string; name: string; language: string; event: string; reason: string | null }

type Json = Record<string, any>
const MEDIA_TYPES = ['image', 'video', 'audio', 'document', 'sticker']
// Types whose text is the customer's own; anything else gets a notice from us
const CUSTOMER_TEXT_TYPES = new Set([...MEDIA_TYPES, 'text', 'location', 'contacts', 'button', 'interactive', 'system'])
// Unsupported notices without anything for the team: an album's photos arrive as separate
// messages, a pin or keep-in-chat changes nothing in the conversation
const NOISE_TYPES = new Set(['album', 'pin', 'keep_in_chat'])

/** What the customer did that Meta does not pass on, as a short Dutch line. */
function unsupportedText(m: Json): string {
  if (m.errors?.[0]?.code === 131060) return '⚠️ Bericht niet beschikbaar bij WhatsApp. Vraag de klant het opnieuw te sturen.'
  const type: string = m.unsupported?.type || ''
  switch (type) {
    case 'edit': return '✏️ Klant heeft een bericht bewerkt (de nieuwe tekst geeft WhatsApp niet door)'
    case 'poll_creation': return '📊 Klant stuurde een peiling (de inhoud geeft WhatsApp niet door)'
    case 'poll_update': return '📊 Klant stemde in een peiling'
    case 'image': case 'gif': case 'media_placeholder':
      return '⚠️ Foto of video kwam niet door. Vraag de klant hem opnieuw te sturen.'
    case 'group_invite': return '👥 Klant stuurde een uitnodiging voor een WhatsApp-groep'
    default: return type ? `⚠️ Niet-ondersteund bericht (${type})` : '⚠️ Niet-ondersteund bericht'
  }
}

/** A notice that is not stored as a message (see NOISE_TYPES). */
export function isNoiseMessage(m: MetaInbound): boolean {
  return m.type === 'unsupported' && NOISE_TYPES.has(m.unsupportedType || '')
}

function textOf(m: Json): string {
  switch (m.type) {
    case 'text': return m.text?.body || ''
    case 'image': case 'video': case 'document': return m[m.type]?.caption || ''
    case 'audio': case 'sticker': return ''
    case 'location': {
      const l = m.location || {}
      const place = [l.name, l.address].filter(Boolean).join(', ')
      return `📍 ${place || 'Locatie'}\nhttps://maps.google.com/?q=${l.latitude},${l.longitude}`
    }
    case 'contacts':
      return (m.contacts || []).map((c: Json) =>
        `👤 ${[c.name?.formatted_name, ...(c.phones || []).map((p: Json) => p.phone)].filter(Boolean).join(', ')}`).join('\n')
    case 'button': return m.button?.text || ''
    case 'interactive': {
      const i = m.interactive || {}
      return i.button_reply?.title || i.list_reply?.title || i.nfm_reply?.body || ''
    }
    case 'system': return m.system?.body || ''
    case 'unsupported': return unsupportedText(m)
    default: return '⚠️ Niet-ondersteund bericht'
  }
}

/** Every message, reaction, status and template update in one webhook POST (Meta batches them). */
export function parseMetaWebhook(body: unknown): MetaEvent[] {
  const events: MetaEvent[] = []
  const entries = (body as Json)?.entry
  if (!Array.isArray(entries)) return events
  for (const entry of entries) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value: Json = change?.value || {}
      if (change?.field === 'message_template_status_update') {
        events.push({
          kind: 'template', templateId: String(value.message_template_id ?? ''), name: value.message_template_name || '',
          language: value.message_template_language || '', event: value.event || '', reason: value.reason ?? null,
        })
        continue
      }
      if (change?.field !== 'messages') continue
      const contacts: Json[] = Array.isArray(value.contacts) ? value.contacts : []
      for (const m of Array.isArray(value.messages) ? value.messages : []) {
        const contact = contacts.find(c => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id)) || contacts[0]
        const userId: string | undefined = m.from_user_id || contact?.user_id || undefined
        const from = customerKey(m.from, userId)
        if (!from || !m.id) continue
        if (m.type === 'reaction') {
          events.push({ kind: 'reaction', from, targetId: m.reaction?.message_id || '', emoji: m.reaction?.emoji || null })
          continue
        }
        const media = MEDIA_TYPES.includes(m.type) && m[m.type]?.id
          ? { id: m[m.type].id, mimeType: m[m.type].mime_type || 'application/octet-stream', ...(m[m.type].filename ? { filename: m[m.type].filename } : {}) }
          : null
        events.push({
          kind: 'message',
          message: {
            id: m.id, from, ...(userId ? { userId } : {}), ...(contact?.profile?.name ? { profileName: contact.profile.name } : {}),
            timestamp: Number(m.timestamp) || 0, type: m.type || 'unknown', text: textOf(m), media, replyTo: m.context?.id || null,
            ...(m.type === 'unsupported' && m.unsupported?.type ? { unsupportedType: String(m.unsupported.type) } : {}),
            ...(CUSTOMER_TEXT_TYPES.has(m.type) ? {} : { notice: true }),
          },
        })
      }
      for (const s of Array.isArray(value.statuses) ? value.statuses : []) {
        if (!s?.id || !s.status) continue
        const code = s.errors?.[0]?.code
        events.push({ kind: 'status', id: s.id, status: s.status, errorCode: code !== undefined && code !== null ? String(code) : null })
      }
    }
  }
  return events
}

// --- Payloads for POST /<PHONE_NUMBER_ID>/messages ---

function recipient(to: string): Json {
  if (to.startsWith('whatsapp:+')) return { to: to.slice('whatsapp:'.length) }
  if (to.startsWith('whatsapp:')) return { recipient: to.slice('whatsapp:'.length) }
  return { to }
}

const base = (to: string): Json => ({ messaging_product: 'whatsapp', recipient_type: 'individual', ...recipient(to) })

export function textPayload(to: string, body: string, replyTo?: string | null): Json {
  return { ...base(to), type: 'text', text: { body, preview_url: /https?:\/\//.test(body) }, ...(replyTo ? { context: { message_id: replyTo } } : {}) }
}

export type MetaMediaKind = 'image' | 'video' | 'audio' | 'document'

export function mediaPayload(to: string, kind: MetaMediaKind, mediaId: string, opts: { caption?: string; filename?: string; replyTo?: string | null } = {}): Json {
  return {
    ...base(to), type: kind,
    [kind]: { id: mediaId, ...(opts.caption && kind !== 'audio' ? { caption: opts.caption } : {}), ...(opts.filename && kind === 'document' ? { filename: opts.filename } : {}) },
    ...(opts.replyTo ? { context: { message_id: opts.replyTo } } : {}),
  }
}

export function templatePayload(to: string, name: string, language: string, params: string[]): Json {
  return {
    ...base(to), type: 'template',
    template: { name, language: { code: language }, ...(params.length ? { components: [{ type: 'body', parameters: params.map(text => ({ type: 'text', text })) }] } : {}) },
  }
}

/** An empty emoji removes the reaction. */
export function reactionPayload(to: string, messageId: string, emoji: string): Json {
  return { ...base(to), type: 'reaction', reaction: { message_id: messageId, emoji } }
}

export function readPayload(messageId: string): Json {
  return { messaging_product: 'whatsapp', status: 'read', message_id: messageId }
}

export function typingPayload(messageId: string): Json {
  return { ...readPayload(messageId), typing_indicator: { type: 'text' } }
}

/** Which Meta media kind a file is sent as. */
export function mediaKindFor(contentType: string): MetaMediaKind {
  if (contentType.startsWith('image/')) return 'image'
  if (contentType.startsWith('video/')) return 'video'
  if (contentType.startsWith('audio/')) return 'audio'
  return 'document'
}

// --- Templates ---

export const TEMPLATE_LANGUAGES = [
  { code: 'nl', label: 'Nederlands' },
  { code: 'en', label: 'Engels' },
  { code: 'de', label: 'Duits' },
  { code: 'fr', label: 'Frans' },
  { code: 'es', label: 'Spaans' },
  { code: 'it', label: 'Italiaans' },
]

/** Meta template names: lowercase letters, digits and underscores. */
export function templateSlug(name: string): string {
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 512)
  return slug || 'template'
}

/**
 * Meta keeps the name of a deleted template for about four weeks: a new template under that name
 * is refused while the old content "is being deleted".
 */
export function isNameBlockedError(message: string): boolean {
  return /is being deleted/i.test(message)
}

/** The name itself when free, else the first free numbered one: order_update_2, _3, … */
export function nextTemplateName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base
  let i = 2
  while (taken.has(`${base}_${i}`)) i++
  return `${base}_${i}`
}

function placeholders(text: string): string[] {
  return (text.match(/\{\{\d+\}\}/g) || []).sort()
}

/** A translation must carry exactly the same {{n}} variables as the source. */
export function checkPlaceholders(source: string, translated: string): string | null {
  const a = placeholders(source)
  const b = placeholders(translated)
  const missing = a.filter(p => !b.includes(p))
  const extra = b.filter(p => !a.includes(p))
  if (missing.length) return `Variabele ${missing.join(', ')} ontbreekt in de vertaling`
  if (extra.length) return `Variabele ${extra.join(', ')} staat niet in de brontekst`
  if (a.length !== b.length) return 'De vertaling gebruikt een variabele een ander aantal keer'
  return null
}

/** Meta's rules for a template body: not empty, at most 1024 characters, variables {{1}}…{{n}}, not at the edges. */
export function checkTemplateBody(text: string): string | null {
  const t = text.trim()
  if (!t) return 'De tekst is leeg'
  if (t.length > 1024) return 'De tekst mag hoogstens 1024 tekens hebben'
  // Meta also counts a variable with only punctuation, spaces or an emoji before or after it
  // ("… order {{2}}!") as leading or trailing, and refuses the template
  if (/^[^\p{L}\p{N}]*\{\{\d+\}\}/u.test(t)) return 'De tekst mag niet met een variabele beginnen, ook niet met alleen een leesteken of emoji ervoor. Zet er een woord voor.'
  if (/\{\{\d+\}\}[^\p{L}\p{N}]*$/u.test(t)) return 'De tekst mag niet met een variabele eindigen, ook niet met alleen een leesteken of emoji erna. Zet er een paar woorden achter.'
  const numbers = [...new Set((t.match(/\{\{(\d+)\}\}/g) || []).map(p => Number(p.slice(2, -2))))].sort((x, y) => x - y)
  for (let i = 0; i < numbers.length; i++) {
    if (numbers[i] !== i + 1) return `Nummer de variabelen vanaf {{1}} zonder gaten (gebruik {{${i + 1}}})`
  }
  return null
}

/**
 * A corrected text for one language of a submitted template: Meta's body rules, and the same
 * variables as the Dutch text (for Dutch itself: as the Dutch text it replaces).
 */
export function checkLanguageBody(dutch: string, body: string): string | null {
  return checkTemplateBody(body) || checkPlaceholders(dutch, body)
}

/**
 * A translation checked against Meta's rules; one that breaks them (most often a variable at the
 * end) is asked for once more, with the refused text and the reason.
 */
export async function translateChecked(
  dutch: string,
  translate: (feedback: { previous: string; problem: string } | null) => Promise<string>,
  check: (text: string) => string | null = text => checkLanguageBody(dutch, text),
): Promise<{ text: string; problem: string | null }> {
  const text = (await translate(null)).trim()
  const problem = check(text)
  if (!problem) return { text, problem: null }
  const retry = (await translate({ previous: text, problem })).trim()
  return { text: retry, problem: check(retry) }
}

/** The variable numbers in a template body, in order: '1', '2', … */
export function templateVariables(body: string): string[] {
  return [...new Set((body.match(/\{\{(\d+)\}\}/g) || []).map(p => p.slice(2, -2)))].sort((a, b) => Number(a) - Number(b))
}

/** The body with the given values in place of {{n}} (unknown ones stay as they are). */
export function fillTemplate(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{(\d+)\}\}/g, (match, n) => values[n] ?? match)
}

/** Which approved language a customer gets: theirs, else English, else the source language, else any. */
export function pickTemplateLanguage(approved: string[], customerLanguage: string, sourceLanguage: string): string | null {
  for (const lang of [customerLanguage, 'en', sourceLanguage]) if (approved.includes(lang)) return lang
  return approved[0] ?? null
}

/**
 * The phone number in a conversation key ('whatsapp:+316…' → '+316…'), or null for a customer
 * known only by Meta's business-scoped id ('whatsapp:NL.…') or without a key.
 */
export function phoneFromCustomerKey(key: string | null | undefined): string | null {
  const value = (key || '').replace(/^whatsapp:/i, '').replace(/[\s\-()]/g, '')
  return /^\+?\d{6,}$/.test(value) ? value : null
}

const CALLING_CODES: Record<string, string> = {
  NL: '31', BE: '32', FR: '33', ES: '34', IT: '39', CH: '41', AT: '43', GB: '44', DK: '45', SE: '46',
  NO: '47', PL: '48', DE: '49', LU: '352', PT: '351', IE: '353', FI: '358', CZ: '420',
}

/**
 * The phone number on an order as a customer key ('whatsapp:+<digits>'), so a conversation started
 * from the order can get a template and the customer's reply lands in it. A national number gets the
 * calling code of the order's country; null when that is unknown or the number is too short or long.
 */
export function customerKeyFromOrderPhone(phone: string | null | undefined, country: string): string | null {
  const typed = (phone || '').trim()
  const digits = typed.replace(/\D/g, '')
  let international: string | null = null
  if (typed.startsWith('+')) international = digits
  else if (digits.startsWith('00')) international = digits.slice(2)
  else {
    const code = CALLING_CODES[(country || '').toUpperCase()]
    if (!code) return null
    if (digits.startsWith('0') && code !== '39') international = code + digits.slice(1)
    else if (digits.startsWith(code) && digits.length - code.length >= 8) international = digits
    else international = code + digits
  }
  return international.length >= 10 && international.length <= 15 ? `whatsapp:+${international}` : null
}

export interface TokenInfo {
  is_valid?: boolean
  scopes?: string[]
  granular_scopes?: Array<{ scope: string; target_ids?: string[] }>
}

/** What keeps a token from sending for this account (from Meta's debug_token), in plain Dutch. */
export function tokenProblems(info: TokenInfo, accountId: string): string[] {
  if (info.is_valid === false) return ['Het token is ongeldig of verlopen: genereer een nieuw token']
  const problems: string[] = []
  const scopes = info.scopes || []
  for (const scope of ['whatsapp_business_messaging', 'whatsapp_business_management']) {
    if (!scopes.includes(scope)) problems.push(`Het token mist het recht ${scope}: genereer een nieuw token en vink het aan`)
  }
  const targets = info.granular_scopes?.find(s => s.scope === 'whatsapp_business_messaging')?.target_ids
  if (targets && accountId && !targets.includes(accountId)) {
    problems.push(`Het token mag niet versturen namens account ${accountId} (wel namens ${targets.join(', ') || 'geen enkel account'}): geef de systeemgebruiker toegang tot dat account en genereer het token opnieuw`)
  }
  return problems
}

/**
 * The Messaging account a send is billed to. Meta wants it when the token reaches more than
 * one Messaging account on the number (the business's own and the partner's).
 */
export function withMessagingAccount(payload: Record<string, unknown>, messagingAccountId: string): Record<string, unknown> {
  return messagingAccountId ? { ...payload, messaging_account_id: messagingAccountId } : payload
}

/** The Messaging accounts a token may send for (null when Meta doesn't list them). */
export function messagingTargets(info: TokenInfo): string[] | null {
  return info.granular_scopes?.find(s => s.scope === 'whatsapp_business_messaging')?.target_ids ?? null
}
