import { getDb } from './db'
import { mediaKindFor, mediaPayload, textPayload, templatePayload, reactionPayload, readPayload, typingPayload, tokenProblems, withMessagingAccount, messagingTargets, type TokenInfo } from './meta-format'

// WhatsApp via Meta's own Cloud API (Graph API), with a system user token of the business.

const DEFAULT_GRAPH = 'https://graph.facebook.com/v23.0'

function graphBase(): string {
  return (process.env.META_GRAPH_URL || DEFAULT_GRAPH).replace(/\/+$/, '')
}

export interface MetaConfig {
  token: string
  phoneNumberId: string
  wabaId: string
  appSecret: string
  verifyToken: string
}

export function getMetaConfig(): MetaConfig {
  const db = getDb()
  const get = (key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value?.trim() || ''
  return {
    token: get('meta_access_token'),
    phoneNumberId: get('meta_phone_number_id'),
    wabaId: get('meta_waba_id'),
    appSecret: get('meta_app_secret'),
    verifyToken: get('meta_verify_token'),
  }
}

function requireConfig(...keys: Array<keyof MetaConfig>): MetaConfig {
  const config = getMetaConfig()
  const missing = keys.filter(k => !config[k])
  if (missing.length) throw new Error(`Meta niet ingesteld (ontbreekt: ${missing.join(', ')})`)
  return config
}

/** A Graph API call; Meta's error message comes back as a readable Error. */
async function graph<T = any>(path: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<T> {
  const { token } = requireConfig('token')
  const res = await fetch(`${graphBase()}/${path.replace(/^\/+/, '')}`, {
    method: init.method || (init.json || init.form ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, ...(init.json ? { 'Content-Type': 'application/json' } : {}) },
    body: init.json ? JSON.stringify(init.json) : init.form,
    signal: AbortSignal.timeout(20000),
  })
  const data = await res.json().catch(() => ({})) as any
  if (!res.ok || data?.error) {
    const err = data?.error
    if (!err) throw new Error(`Meta: HTTP ${res.status}`)
    // Everything Meta says about the cause: the subcode and the explanation for people
    const code = err.code ? ` (code ${err.code}${err.error_subcode ? `, subcode ${err.error_subcode}` : ''})` : ''
    const detail = [err.error_user_title, err.error_user_msg, err.error_data?.details].filter(Boolean).join(' — ')
    throw new Error(`Meta: ${err.message || 'fout'}${code}${detail ? `: ${detail}` : ''}${err.fbtrace_id ? ` [trace ${err.fbtrace_id}]` : ''}`)
  }
  return data as T
}

/** Sends one message payload; returns Meta's message id (wamid). */
export async function sendMeta(payload: Record<string, unknown>): Promise<string> {
  const { phoneNumberId, wabaId } = requireConfig('token', 'phoneNumberId')
  const data = await graph<{ messages?: Array<{ id: string }> }>(`${phoneNumberId}/messages`, { json: withMessagingAccount(payload, wabaId) })
  const id = data.messages?.[0]?.id
  if (!id) throw new Error('Meta gaf geen bericht-ID terug')
  return id
}

/** Status-only calls (read receipt, typing indicator): no message id comes back. */
async function sendMetaStatus(payload: Record<string, unknown>): Promise<void> {
  const { phoneNumberId } = requireConfig('token', 'phoneNumberId')
  await graph(`${phoneNumberId}/messages`, { json: payload })
}

/** Uploads a file to Meta for sending; returns the media id. */
export async function uploadMetaMedia(buffer: Buffer, contentType: string, filename: string): Promise<string> {
  const { phoneNumberId } = requireConfig('token', 'phoneNumberId')
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', contentType)
  form.append('file', new Blob([new Uint8Array(buffer)], { type: contentType }), filename)
  const data = await graph<{ id?: string }>(`${phoneNumberId}/media`, { form })
  if (!data.id) throw new Error('Meta gaf geen media-ID terug')
  return data.id
}

/** Downloads an incoming media file: its short-lived URL first, then the file (both with the token). */
export async function downloadMetaMedia(mediaId: string): Promise<Buffer> {
  const { token, phoneNumberId } = requireConfig('token', 'phoneNumberId')
  const info = await graph<{ url?: string }>(`${encodeURIComponent(mediaId)}?phone_number_id=${encodeURIComponent(phoneNumberId)}`)
  if (!info.url) throw new Error('Meta gaf geen download-URL')
  const url = new URL(info.url)
  // The token goes along: only to Meta's own hosts (or the test server set in META_GRAPH_URL)
  const testHost = process.env.META_GRAPH_URL ? new URL(process.env.META_GRAPH_URL).host : null
  const metaHost = url.protocol === 'https:' && /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/.test(url.hostname)
  if (!metaHost && url.host !== testHost) throw new Error('Onverwachte media-URL van Meta')
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw new Error(`Media downloaden bij Meta mislukt: ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

export interface StoredMedia { id: string; contentType: string; name?: string }

/**
 * Sends text and/or stored files. One file per WhatsApp message: the text goes along as the
 * caption of the first file when possible, otherwise as its own message first. Returns the
 * id of the first message (the one the app stores).
 */
export async function sendMetaMessage(
  to: string, body: string, media: StoredMedia[], readFile: (id: string) => Buffer | null, replyTo?: string | null,
): Promise<string> {
  let firstId: string | null = null
  const kinds = media.map(m => mediaKindFor(m.contentType))
  const captionFits = body && media.length > 0 && kinds[0] !== 'audio' && body.length <= 1024
  if (body && !captionFits) {
    firstId = await sendMeta(textPayload(to, body, replyTo))
  }
  for (let i = 0; i < media.length; i++) {
    const m = media[i]
    const file = readFile(m.id)
    if (!file) throw new Error('Bijlage niet gevonden')
    const mediaId = await uploadMetaMedia(file, m.contentType, m.name || m.id)
    const id = await sendMeta(mediaPayload(to, kinds[i], mediaId, {
      caption: i === 0 && captionFits ? body : undefined,
      filename: m.name || m.id,
      replyTo: firstId ? undefined : replyTo,
    }))
    firstId = firstId || id
  }
  if (!firstId) throw new Error('Leeg bericht')
  return firstId
}

export async function sendMetaTemplate(to: string, name: string, language: string, params: string[]): Promise<string> {
  return sendMeta(templatePayload(to, name, language, params))
}

export async function sendMetaReaction(to: string, messageId: string, emoji: string): Promise<string> {
  return sendMeta(reactionPayload(to, messageId, emoji))
}

export async function markMetaRead(messageId: string): Promise<void> {
  await sendMetaStatus(readPayload(messageId))
}

export async function sendMetaTyping(messageId: string): Promise<void> {
  await sendMetaStatus(typingPayload(messageId))
}

/** Checks the settings against Meta: the number, its name and quality, and the subscribed apps. */
export async function testMetaConnection(): Promise<{
  number: string; name: string; quality: string; subscribedApps: string[]; app: string; scopes: string[]; problems: string[]; sendsFor: string[] | null
}> {
  const { token, phoneNumberId, wabaId } = requireConfig('token', 'phoneNumberId', 'wabaId')
  // What the token may do, per Meta: the usual cause of "no permission" (code 10)
  const debug = await graph<{ data?: TokenInfo & { application?: string } }>(`debug_token?input_token=${encodeURIComponent(token)}`).catch(() => null)
  const phone = await graph<{ display_phone_number?: string; verified_name?: string; quality_rating?: string }>(
    `${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`)
  const apps = await graph<{ data?: Array<{ whatsapp_business_api_data?: { name?: string; id?: string } }> }>(`${wabaId}/subscribed_apps`)
  return {
    number: phone.display_phone_number || '',
    name: phone.verified_name || '',
    quality: phone.quality_rating || '',
    subscribedApps: (apps.data || []).map(a => a.whatsapp_business_api_data?.name || a.whatsapp_business_api_data?.id || '?'),
    app: debug?.data?.application || '',
    scopes: debug?.data?.scopes || [],
    problems: debug?.data ? tokenProblems(debug.data, wabaId) : ['De rechten van het token konden niet worden opgevraagd'],
    sendsFor: debug?.data ? messagingTargets(debug.data) : null,
  }
}

export interface MetaTemplateInfo { id: string; name: string; language: string; status: string; category?: string; rejected_reason?: string; components?: Array<{ type: string; text?: string; buttons?: Array<{ type: string; text?: string }> }> }

export async function listMetaTemplates(): Promise<MetaTemplateInfo[]> {
  const { wabaId } = requireConfig('token', 'wabaId')
  const all: MetaTemplateInfo[] = []
  let path: string | null = `${wabaId}/message_templates?fields=id,name,language,status,category,rejected_reason,components&limit=100`
  for (let page = 0; path && page < 20; page++) {
    const data: { data?: MetaTemplateInfo[]; paging?: { cursors?: { after?: string }; next?: string } } = await graph(path)
    all.push(...(data.data || []))
    const after = data.paging?.next ? data.paging?.cursors?.after : undefined
    path = after ? `${wabaId}/message_templates?fields=id,name,language,status,category,rejected_reason,components&limit=100&after=${encodeURIComponent(after)}` : null
  }
  return all
}

/** The body, and the quick-reply button when there is one (tapping it reopens the 24-hour window). */
function templateComponents(body: string, examples: string[], button?: string | null): Record<string, unknown>[] {
  const component: Record<string, unknown> = { type: 'BODY', text: body }
  if (examples.length) component.example = { body_text: [examples] }
  return button ? [component, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: button }] }] : [component]
}

export async function createMetaTemplate(t: { name: string; language: string; category: 'UTILITY' | 'MARKETING'; body: string; examples: string[]; button?: string | null }): Promise<{ id: string; status: string }> {
  const { wabaId } = requireConfig('token', 'wabaId')
  const data = await graph<{ id?: string; status?: string }>(`${wabaId}/message_templates`, {
    json: { name: t.name, language: t.language, category: t.category, components: templateComponents(t.body, t.examples, t.button) },
  })
  return { id: data.id || '', status: data.status || 'PENDING' }
}

/** New text for a template language Meta already has (a rejected one, say); it goes back into review. */
export async function editMetaTemplate(metaId: string, t: { body: string; examples: string[]; button?: string | null }): Promise<void> {
  await graph(encodeURIComponent(metaId), { json: { components: templateComponents(t.body, t.examples, t.button) } })
}

/** Deletes a template (all its languages) at Meta. */
export async function deleteMetaTemplate(name: string): Promise<void> {
  const { wabaId } = requireConfig('token', 'wabaId')
  await graph(`${wabaId}/message_templates?name=${encodeURIComponent(name)}`, { method: 'DELETE' })
}

/**
 * Subscribes the token's own app to the account's webhooks (what Meta's API Setup screen
 * would do), so Meta sends this app the messages for the number.
 */
export async function subscribeMetaApp(): Promise<void> {
  const { wabaId } = requireConfig('token', 'wabaId')
  await graph(`${wabaId}/subscribed_apps`, { method: 'POST', json: {} })
}
