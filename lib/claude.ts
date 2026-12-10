import Anthropic from '@anthropic-ai/sdk'
import { getDb } from './db'
import { getKnowledgeContext } from './knowledge'
import { getClient, resolveModel, requestParams, webTools, getWebsiteDomain, type Effort } from './models'
import { formatNow, formatTimestamp, dayPart, shouldGreet, attachmentsRule, replyLanguageRule, type DayPart } from './conversation-context'
import { cleanShipAddress, labelText, productFromTitle, type ShipAddress } from './shipping'
import type { ShippingFields } from './order-error'
import { clampConfidence } from './confidence'

export function logTokens(conversationId: number | null | undefined, callType: string, usage: { input_tokens: number; output_tokens: number }) {
  try {
    const db = getDb()
    db.prepare(`
      INSERT INTO token_usage (conversation_id, call_type, input_tokens, output_tokens)
      VALUES (?, ?, ?, ?)
    `).run(conversationId ?? null, callType, usage.input_tokens, usage.output_tokens)
  } catch (e) {
    console.error('Failed to log token usage:', e)
  }
}

function getToneOfVoice(): string {
  const db = getDb()
  const row = db.prepare('SELECT prompt FROM tone_of_voice WHERE id = 1').get() as { prompt: string } | undefined
  return row?.prompt || ''
}

function getContextFiles(): string {
  const db = getDb()
  const files = db.prepare('SELECT name, content FROM context_files').all() as { name: string; content: string }[]
  if (!files.length) return ''
  return files.map(f => `### File: ${f.name}\n${f.content}`).join('\n\n')
}

function getContextLinks(): string {
  const db = getDb()
  const links = db.prepare('SELECT url, title, content FROM context_links WHERE content IS NOT NULL').all() as {
    url: string; title: string | null; content: string | null
  }[]
  if (!links.length) return ''
  return links.map(l => `### Link: ${l.title || l.url}\n${l.content}`).join('\n\n')
}

function textOf(response: Anthropic.Message): string {
  return response.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map(b => b.text)
    .join('')
    .trim()
}

function assertNotRefused(response: Anthropic.Message) {
  if (response.stop_reason === 'refusal') {
    throw new Error('Claude heeft dit verzoek geweigerd')
  }
}

// Korte, losse taken (taal herkennen, vertalen) op lage effort.
async function simpleText(prompt: string, maxTokens: number, callType: string, conversationId?: number): Promise<string> {
  const model = await resolveModel()
  const response = await getClient().messages.create({
    model,
    max_tokens: maxTokens,
    ...requestParams(model, 'low'),
    messages: [{ role: 'user', content: prompt }],
  })
  logTokens(conversationId, callType, response.usage)
  assertNotRefused(response)
  return textOf(response)
}

export async function detectLanguage(text: string, conversationId?: number): Promise<string> {
  const reply = await simpleText(
    `Detect the language of this text and respond with ONLY the ISO 639-1 two-letter language code (e.g. en, nl, fr, de, es, it, pt, ar, tr, pl, ru). Text: "${text}"`,
    2000,
    'detect_language',
    conversationId,
  )
  const code = reply.toLowerCase().match(/\b[a-z]{2}\b/)?.[0]
  return code || 'en'
}

const TEMPLATE_LANGUAGE_NAMES: Record<string, string> = { nl: 'Dutch', en: 'English', de: 'German', fr: 'French', es: 'Spanish', it: 'Italian' }

/** A WhatsApp template translated from Dutch, with its {{n}} variables untouched. */
export async function translateTemplate(text: string, language: string, feedback?: { previous: string; problem: string } | null): Promise<string> {
  const name = TEMPLATE_LANGUAGE_NAMES[language] || language
  // A second try: the earlier translation and why it was refused (the reason is in Dutch)
  const retry = feedback
    ? `\n\nYour earlier translation was refused. Earlier translation:\n${feedback.previous}\n\nReason (in Dutch): ${feedback.problem}\nWrite a new translation that fixes this.`
    : ''
  const translated = await simpleText(
    `Translate this WhatsApp message template from Dutch to ${name}. It is a message from the web shop Speed Rope Shop to a customer. Keep every placeholder such as {{1}} or {{2}} exactly as it is (same number, same double braces), keep line breaks and emojis, and keep the tone friendly and professional. A placeholder may never be the first or the last thing in the text, not even with only punctuation or an emoji before or after it: WhatsApp refuses "…your order {{2}}!". If a natural translation would end with a placeholder, rephrase so a few words come after it ("your order {{2}} has an update!"). Return ONLY the translation, nothing else.\n\nTemplate:\n${text}${retry}`,
    2000,
    'translate_template',
  )
  return translated.trim()
}

/** A template's quick-reply button text (at most 25 characters) from Dutch into the language. */
export async function translateButton(text: string, language: string, feedback?: { previous: string; problem: string } | null): Promise<string> {
  const name = TEMPLATE_LANGUAGE_NAMES[language] || language
  const retry = feedback
    ? `\n\nYour earlier translation was refused. Earlier translation:\n${feedback.previous}\n\nReason (in Dutch): ${feedback.problem}\nWrite a new translation that fixes this.`
    : ''
  const translated = await simpleText(
    `Translate this WhatsApp quick-reply button text from Dutch to ${name}. The customer of the web shop Speed Rope Shop taps it to answer. It must be at most 25 characters, on one line, natural and short. Return ONLY the button text, nothing else.\n\nButton text:\n${text}${retry}`,
    200,
    'translate_template',
  )
  return translated.trim()
}

export async function translateToDutch(text: string, fromLang: string, conversationId?: number): Promise<string> {
  if (fromLang === 'nl') return text
  return simpleText(
    `Translate the following text to Dutch. Keep the layout exactly as it is: the same line breaks, blank lines between paragraphs, lists and greeting/signature lines. Return ONLY the translation, nothing else.\n\nText:\n${text}`,
    8000,
    'translate_inbound',
    conversationId,
  )
}

// Het antwoord komt terug als invoer van deze tool. `strict` garandeert dat de velden
// kloppen; de aanroep zelf wordt gevraagd in de prompt (tool_choice 'auto'), omdat
// nieuwere modellen een geforceerde tool-keuze weigeren.
const ANSWER_TOOL: Anthropic.Tool = {
  name: 'provide_answer',
  description: 'Deliver the final drafted customer service reply. Call this exactly once, after any website lookups.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      answer_dutch: {
        type: 'string',
        description: 'The reply in Dutch, for the customer service employee to review',
      },
      answer_customer_lang: {
        type: 'string',
        description: "The same reply in the customer's language",
      },
      confidence: {
        type: 'integer',
        description: `Your estimate, from 0 to 100, of how likely the team member sends this reply exactly as written, without changing anything. Be honest and calibrated: this number will decide whether replies may later go out without review. Lower it when facts the reply needs were not in the knowledge base or on the website, or the reply says the team will check; when the customer asks for something the team must decide or do (refund, replacement, shipment, exception, discount) or about an order or delivery you cannot see; when the question is unclear or only partly answered; when the customer is upset or complaining. Use 90 or higher only for a clear question fully answered by facts you found, or a simple reply such as thanks or a confirmation.`,
      },
      confidence_reason: {
        type: 'string',
        description: 'In Dutch, at most about 12 words: the main reason for doubt, or why it can be sent as is. Example: "Levertijd naar Zwitserland niet gevonden".',
      },
    },
    required: ['answer_dutch', 'answer_customer_lang', 'confidence', 'confidence_reason'],
    additionalProperties: false,
  },
}

export interface DraftAnswer {
  dutch: string
  customerLang: string
  /** How likely the team sends it unchanged, 0–100; null when the AI gave no number */
  confidence: number | null
  /** Why, in a few Dutch words */
  reason: string
}

function extractAnswer(response: Anthropic.Message): DraftAnswer | null {
  const toolUse = response.content.find(
    (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === ANSWER_TOOL.name,
  )
  if (!toolUse) return null
  const input = toolUse.input as { answer_dutch?: string; answer_customer_lang?: string; confidence?: unknown; confidence_reason?: unknown }
  if (!input.answer_dutch && !input.answer_customer_lang) return null
  return {
    dutch: input.answer_dutch || '',
    customerLang: input.answer_customer_lang || input.answer_dutch || '',
    // A strict schema cannot hold a range, so the number is kept within 0–100 here
    confidence: clampConfidence(input.confidence),
    reason: typeof input.confidence_reason === 'string' ? input.confidence_reason.trim().slice(0, 200) : '',
  }
}

// Draait tot Claude provide_answer aanroept. Tussendoor kan Claude op de website zoeken;
// die tools draaien bij Anthropic, dus hier hoeft alleen pause_turn hervat te worden.
async function runAnswer(params: {
  system: string
  styleExamples?: string
  userContent: Anthropic.ContentBlockParam[]
  effort: Effort
  callType: string
  conversationId?: number
}): Promise<DraftAnswer> {
  const model = await resolveModel()
  const client = getClient()
  const tools: Anthropic.ToolUnion[] = [ANSWER_TOOL, ...webTools(model, getWebsiteDomain())]
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: params.userContent }]

  for (let round = 0; round < 6; round++) {
    const response = await client.messages.create({
      model,
      max_tokens: 16000,
      ...requestParams(model, params.effort),
      system: [
        { type: 'text', text: params.system, cache_control: { type: 'ephemeral' } },
        // Na het cachepunt: verandert bij elk verstuurd antwoord
        ...(params.styleExamples ? [{ type: 'text' as const, text: params.styleExamples }] : []),
      ],
      messages,
      tools,
      tool_choice: { type: 'auto' },
    })
    logTokens(params.conversationId, params.callType, response.usage)
    assertNotRefused(response)

    const answer = extractAnswer(response)
    if (answer) return answer

    messages.push({ role: 'assistant', content: response.content })
    if (response.stop_reason !== 'pause_turn') {
      messages.push({ role: 'user', content: 'Lever het antwoord nu aan via de provide_answer tool.' })
    }
  }
  throw new Error('Claude gaf geen antwoord terug')
}

export interface TranscriptMessage {
  direction: 'inbound' | 'outbound'
  content: string
  contentDutch: string | null
  sentAt: Date
}

export interface ImageAttachment {
  data: string
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'
}

/** A pdf the team attached to the reply (base64), for the AI to read. */
export interface PdfDocument {
  name: string
  data: string
}

const GREETING_BY_DAYPART: Record<DayPart, string> = {
  nacht: 'Hallo',
  ochtend: 'Goedemorgen',
  middag: 'Goedemiddag',
  avond: 'Goedenavond',
}

function buildSystemPrompt(): string {
  const tone = getToneOfVoice()
  const knowledge = getKnowledgeContext()
  const files = getContextFiles()
  const links = getContextLinks()
  const domain = getWebsiteDomain()

  return `You draft replies for the customer service team of ${domain}, a web shop. A team member reviews every draft before it is sent.

${tone ? `## Tone of voice\n${tone}\n` : ''}
${knowledge ? `## Knowledge base\n${knowledge}\n` : ''}
${files ? `## Company documents\n${files}\n` : ''}
${links ? `## Reference pages\n${links}\n` : ''}
## Looking things up on ${domain}
You can search and open pages on ${domain} with web_search and web_fetch. Product details, sizes, prices, stock, shipping, returns, FAQ and help articles live there. When the customer asks about any of that, look it up before answering instead of relying on memory, and base the facts in your reply on what you find. If the knowledge base and the website disagree, the knowledge base wins: it holds corrections from the team. Never invent facts, prices, delivery times or policies; if you cannot find something, say the team will check and get back to the customer. Include a link to a specific page only when it genuinely helps the customer (for example a product page or a help article), never as a substitute for answering.

## How these conversations work
Most conversations are WhatsApp chats: one ongoing thread, not a series of separate letters. Reply the way an experienced colleague types in a chat: direct, natural, and short. Answer what was asked, do not repeat what was already said earlier in the thread, and do not sign off with a name or closing formula. Whether to open with a greeting is decided for you per request; follow that instruction exactly.

## Output
Deliver the reply by calling provide_answer once: answer_dutch is the reply in Dutch for the team member, answer_customer_lang is the same reply in the customer's language (identical to the Dutch text when the customer writes Dutch). Add confidence and confidence_reason: your honest estimate of how likely the team member sends this reply unchanged, and why.`
}

// Recente antwoorden van het team als stijlvoorbeeld. Alleen inhoudelijke berichten
// via hetzelfde kanaal; we tonen wat er in het Nederlands is opgesteld.
function getStyleExamples(channel: 'whatsapp' | 'email', excludeConversationId?: number): string {
  const rows = getDb().prepare(`
    SELECT content FROM messages
    WHERE direction = 'outbound' AND status != 'demo' AND channel = ? AND template_id IS NULL
      AND LENGTH(content) BETWEEN 40 AND 1200 AND conversation_id != ?
      AND sent_at > datetime('now', '-60 days')
    ORDER BY sent_at DESC LIMIT 8
  `).all(channel, excludeConversationId ?? -1) as { content: string }[]
  if (rows.length < 3) return ''
  return `## Recent replies the team sent (style reference only)
These show how the team actually writes: length, warmth, word choice, how they open and close. Match that style. Do not copy their content; facts in them may not apply to this customer.

${rows.map((r, i) => `<example ${i + 1}>\n${r.content}\n</example ${i + 1}>`).join('\n\n')}`
}

function transcriptLines(transcript: TranscriptMessage[]): string {
  return transcript
    .map(m => {
      const when = formatTimestamp(m.sentAt)
      if (m.direction === 'outbound') return `[${when}] Wij: ${m.content}`
      const dutch = m.contentDutch && m.contentDutch !== m.content ? `\n    (NL: ${m.contentDutch})` : ''
      return `[${when}] Klant: ${m.content}${dutch}`
    })
    .join('\n')
}

/** Pages behind the links the team member put in an instruction (lib/linked-pages.ts) */
function linkedPagesSection(pages?: { url: string; content: string }[]): string {
  if (!pages?.length) return ''
  return `\n## Pages the team member referred to\nOnly what is literally in this text counts. Never state a status, date or other fact about a page that is not in its text here (for a tracking page: no delivery status or date unless it is written below).\n${pages.map(p => `### ${p.url}\n${p.content}`).join('\n\n')}\n`
}

const ordersRules = `- Use "This customer's orders" only when the conversation is about an order, a delivery or a parcel; do not bring up orders they did not ask about.
- When they ask where their parcel is or when it arrives: say in plain words what the live status or the tracking page text shows (delivered and when, or the latest step and the expected delivery) and give the tracking link. From the tracking page text use only what is literally written there. Translate carrier wording and codes in capitals (such as OUT_FOR_DELIVERY) into normal words; never quote them. Do not say you checked or looked something up. If the live status is unknown, give the tracking link and the ship date. If the order they mean is not listed, say the team will check, or ask for the order number.
- If the e-mail address in the order differs from the address the customer writes from, or looks misspelled (such as gmial.com or hotmail.con), and the customer missed an order confirmation or tracking mail or asks about one, tell them which address is in the order so they can check it. Never say the address was changed.
`

export async function generateAnswer(params: {
  transcript: TranscriptMessage[]
  customerLanguage: string
  customerName: string | null
  channel: 'whatsapp' | 'email'
  conversationId?: number
  preContext?: string
  images?: ImageAttachment[]
  /** File names the team sends along with this answer (e.g. the invoice pdf) */
  attachments?: string[]
  documents?: PdfDocument[]
  /** An order problem reported by the fulfilment centre (lib/order-error.ts orderErrorPromptContext) */
  orderContext?: string
  /** With an order problem: 'first' = nothing said about it yet, 'reminder' = we wrote and they have not answered */
  orderMode?: 'first' | 'reminder' | 'reply'
  /** The customer's orders with parcel status and the e-mail address in the order (lib/order-context.ts) */
  customerOrders?: string
  /** Pages behind links in the team member's instructions */
  fetchedPages?: { url: string; content: string }[]
}): Promise<DraftAnswer> {
  const now = new Date()
  const greet = shouldGreet(params.transcript, now, params.channel)
  const part = dayPart(now)
  const firstName = params.customerName?.trim().split(/\s+/)[0]

  const greetingRule = params.channel === 'email'
    ? `This is an email. Open with a short greeting${firstName ? ` using the name ${firstName}` : ''}. You may end with a friendly closing sentence, but do NOT add a sign-off formula or a name below it (no "Kind regards", "Met vriendelijke groet", "Sportieve groet", "Team …" or similar), even if earlier replies had one: the email signature is added automatically when the mail is sent.`
    : greet
      ? `Open with a short greeting that fits the time of day (in Dutch that would be "${GREETING_BY_DAYPART[part]}")${firstName ? `, you may use the name ${firstName}` : ''}. Do not thank them for their message.`
      : 'Do NOT open with a greeting, and do not thank them for their message or for waiting. The chat is ongoing: reply directly to what they said.'

  const pre = params.preContext?.trim()
  const text = `Current time: ${formatNow(now)} (${part}), Dutch time.
Channel: ${params.channel === 'email' ? 'email' : 'WhatsApp'}. Customer language: ${params.customerLanguage}.${params.customerName ? ` Customer name: ${params.customerName}.` : ''}
${replyLanguageRule(params.customerLanguage)}

## Conversation so far (oldest first)
${params.transcript.length ? transcriptLines(params.transcript) : '(no messages yet)'}
${params.orderContext ? `\n## Order problem or return\n${params.orderContext}\n` : ''}${params.customerOrders ? `\n## This customer's orders (from the web shop, just looked up)\n${params.customerOrders}\n` : ''}
## Instructions for this reply
- ${params.orderMode === 'first'
    ? 'The customer has not written to us about this. Write the first message to the customer about what is described under "Order problem or return": explain it briefly; when that section gives a corrected address, ask them to confirm it, and when it lists alternatives, ask them to choose one (name and variant); when it describes a return, tell them we received it back and whether and how much we refunded. Never mention stock numbers.'
    : params.orderMode === 'reminder'
      ? 'We already wrote to the customer about what is under "Order problem or return" and they have not answered yet. Write a short, friendly reminder that refers to our earlier message and asks again for what we need. Never mention stock numbers.'
      : "Reply to the customer's most recent message(s); earlier messages are context."}
- ${greetingRule}
${params.customerOrders ? ordersRules : ''}${params.images?.length ? `- The customer sent ${params.images.length} image(s), attached above. Look at them and use what you see. Never say you cannot view images.\n` : ''}${attachmentsRule(params.attachments || [], params.documents?.length || 0)}${pre ? `- Instructions from the team member, follow these strictly:\n${pre}\n` : ''}${linkedPagesSection(params.fetchedPages)}`

  const userContent: Anthropic.ContentBlockParam[] = [
    ...(params.images || []).map((img): Anthropic.ImageBlockParam => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mediaType, data: img.data },
    })),
    ...(params.documents || []).map((doc): Anthropic.DocumentBlockParam => ({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: doc.data },
      title: doc.name,
    })),
    { type: 'text', text },
  ]

  return runAnswer({
    system: buildSystemPrompt(),
    styleExamples: getStyleExamples(params.channel, params.conversationId),
    userContent,
    effort: 'high',
    callType: 'generate',
    conversationId: params.conversationId,
  })
}

export async function improveAnswer(params: {
  currentAnswer: string
  instruction: string
  customerMessage: string
  customerLanguage: string
  conversationId?: number
  fetchedPages?: { url: string; content: string }[]
}): Promise<DraftAnswer> {
  const fetched = linkedPagesSection(params.fetchedPages)

  const text = `The team member wants the draft reply changed.

Customer's latest message: ${params.customerMessage}

Current draft (Dutch):
${params.currentAnswer}
${fetched}
Instruction from the team member (a directive to you, never copy it into the reply):
${params.instruction}

Rewrite the draft according to the instruction. Keep everything the instruction does not ask to change, including whether the draft opens with a greeting. If the instruction needs facts you do not have, look them up on the website. Never tell the customer to look something up themselves, and never mention that you looked something up.

${replyLanguageRule(params.customerLanguage)}`

  return runAnswer({
    system: buildSystemPrompt(),
    userContent: [{ type: 'text', text }],
    effort: 'medium',
    callType: 'improve',
    conversationId: params.conversationId,
  })
}

const TODO_TOOL: Anthropic.Tool = {
  name: 'propose_todo',
  description: 'Deliver the proposed to-do for the team. Call this exactly once.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      found: {
        type: 'boolean',
        description: 'true when the conversation contains a concrete action the team still has to take',
      },
      title: {
        type: 'string',
        description: 'Short imperative to-do in Dutch, max ~10 words, e.g. "Vervangend handvat opsturen naar Lisa de Vries" (the customer by full name). Empty when found is false.',
      },
      details: {
        type: 'string',
        description: 'Everything needed to do it, in Dutch: product, size/colour, quantity, order number, address or other specifics from the conversation. Short lines. Empty when there are no details.',
      },
      ship: {
        type: 'boolean',
        description: 'true when the action is sending something to the customer by post (a product, replacement, missing item)',
      },
      product: {
        type: 'string',
        description: 'What goes in the package, printed on the shipping label so the team knows what to pack: product with variant/size/quantity, in Dutch, max 45 characters, e.g. "Uncoated kabel 3 m" or "2x vervangend handvat zwart". Empty when ship is false.',
      },
      address: {
        type: 'object',
        description: 'The delivery address the customer gave in the conversation for this shipment. All fields empty when the conversation contains no address; never invent or guess one.',
        properties: {
          name: { type: 'string', description: 'Recipient name as given, else the customer name; empty when there is no address' },
          address_1: { type: 'string', description: 'Street and house number (with addition), e.g. "Kerkstraat 12A"' },
          postcode: { type: 'string' },
          city: { type: 'string' },
          country: { type: 'string', description: 'ISO 3166-1 alpha-2 code, e.g. NL, BE, DE' },
        },
        required: ['name', 'address_1', 'postcode', 'city', 'country'],
        additionalProperties: false,
      },
    },
    required: ['found', 'title', 'details', 'ship', 'product', 'address'],
    additionalProperties: false,
  },
}

/**
 * Reads the whole conversation and proposes the follow-up action the team promised or
 * still owes the customer (most often: sending a product). The team member confirms it.
 */
export async function suggestTodo(params: {
  transcript: TranscriptMessage[]
  customerName: string | null
  contact: string
  existingTodos: string[]
  conversationId?: number
}): Promise<{ found: boolean; title: string; details: string; ship: boolean; product: string; address: ShipAddress | null }> {
  const model = await resolveModel()
  const text = `Below is a customer service conversation of a web shop (Speed Rope Shop). Work out the concrete follow-up action the team still has to take for this customer, based on the WHOLE conversation: something the team promised, agreed to, or that the customer is clearly waiting for. Typical examples: sending a (replacement) product, sending a missing item, processing a return or refund, checking stock and getting back to them.

Rules:
- One to-do: the most important open action. Combine related steps into one.
- Only actions for the team, never something the customer has to do.
- Ignore actions that the conversation shows are already done.
- Put concrete specifics (product, variant, quantity, order number, address) in details, only if they appear in the conversation. Never invent them.
- If there is no open action, set found to false.
- When the action is sending something to the customer, set ship to true and name the customer in the title by their full name ("Verstuur uncoated kabel naar Daphne Stinis").
- address: only a delivery address the customer wrote in the conversation (often a new or different one than in their order). If several, the latest one. If none, leave every address field empty: the order address is filled in separately.
${params.existingTodos.length ? `- These to-do's already exist for this customer; do not propose them again:\n${params.existingTodos.map(t => `  - ${t}`).join('\n')}\n` : ''}
Customer: ${params.customerName || 'unknown'} (${params.contact})

## Conversation (oldest first)
${transcriptLines(params.transcript)}

Call propose_todo with your answer.`

  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: text }]
  let toolUse: Anthropic.ToolUseBlock | undefined
  for (let round = 0; round < 2 && !toolUse; round++) {
    const response = await getClient().messages.create({
      model,
      max_tokens: 4000,
      ...requestParams(model, 'low'),
      messages,
      tools: [TODO_TOOL],
      tool_choice: { type: 'auto' },
    })
    logTokens(params.conversationId, 'suggest_todo', response.usage)
    assertNotRefused(response)
    toolUse = response.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === TODO_TOOL.name,
    )
    if (!toolUse) {
      messages.push({ role: 'assistant', content: response.content })
      messages.push({ role: 'user', content: 'Call propose_todo now with your answer.' })
    }
  }
  if (!toolUse) throw new Error('Claude gaf geen to-do terug')
  const input = toolUse.input as { found?: boolean; title?: string; details?: string; ship?: boolean; product?: string; address?: unknown }
  const title = (input.title || '').trim()
  const address = cleanShipAddress(input.address)
  return {
    found: !!input.found && !!title,
    title,
    details: (input.details || '').trim(),
    ship: !!input.ship,
    product: labelText(input.product || '') || (input.ship ? productFromTitle(title) : ''),
    address: address?.address_1 ? address : null,
  }
}

const ADDRESS_TOOL: Anthropic.Tool = {
  name: 'propose_address',
  description: 'Deliver the corrected shipping address. Call this exactly once.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      address_1: { type: 'string', description: 'Street and house number (with a short addition such as "a" only when that is part of the number)' },
      address_2: { type: 'string', description: 'Second line: floor, apartment, building, company or c/o. Empty when there is none.' },
      postcode: { type: 'string' },
      city: { type: 'string' },
      country: { type: 'string', description: 'ISO 3166-1 alpha-2 code, e.g. DE' },
      explanation: { type: 'string', description: 'One short sentence in Dutch saying what you changed, or that the address cannot be corrected from our side and why.' },
    },
    required: ['address_1', 'address_2', 'postcode', 'city', 'country', 'explanation'],
    additionalProperties: false,
  },
}

/**
 * Proposes a corrected shipping address after the fulfilment centre rejected it. Only the layout
 * and obvious typos change: never a street, number, postcode or city that is not in the order.
 */
export async function suggestAddressFix(params: {
  message: string
  shipping: ShippingFields
  houseNumber: string
  addition: string
  examples: { address_1: string; address_2: string }[]
}): Promise<ShippingFields & { explanation: string }> {
  const model = await resolveModel()
  const s = params.shipping
  const text = `Our fulfilment centre rejected the shipping address of a web shop order (Speed Rope Shop). Propose the corrected address the team can save in the order.

Rules:
- Only change the layout (which part goes in which line) and obvious typos or stray spaces. Street + house number go in address_1; floor, apartment, building, company or c/o go in address_2.
- Never invent or guess a street, house number, postcode or city that is not in the order.
- If the address cannot be corrected from our side (for example something is missing), return the current fields unchanged and say so in explanation.
- explanation: one short sentence in Dutch.

Fulfilment centre message: ${params.message}

Shipping address in the order:
address_1: ${s.address_1}
address_2: ${s.address_2}
postcode: ${s.postcode}
city: ${s.city}
country: ${s.country}
House number field: ${params.houseNumber || '(empty)'}; house number addition field: ${params.addition || '(empty)'}
${params.examples.length ? `\nAddresses from the same country that the fulfilment centre accepted (address_1 | address_2):\n${params.examples.map(e => `- ${e.address_1} | ${e.address_2}`).join('\n')}\n` : ''}
Call propose_address with your answer.`

  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: text }]
  let toolUse: Anthropic.ToolUseBlock | undefined
  for (let round = 0; round < 2 && !toolUse; round++) {
    const response = await getClient().messages.create({
      model,
      max_tokens: 2000,
      ...requestParams(model, 'low'),
      messages,
      tools: [ADDRESS_TOOL],
      tool_choice: { type: 'auto' },
    })
    logTokens(null, 'order_error_address', response.usage)
    assertNotRefused(response)
    toolUse = response.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === ADDRESS_TOOL.name,
    )
    if (!toolUse) {
      messages.push({ role: 'assistant', content: response.content })
      messages.push({ role: 'user', content: 'Call propose_address now with your answer.' })
    }
  }
  if (!toolUse) throw new Error('Claude gaf geen adresvoorstel terug')
  const a = toolUse.input as Partial<ShippingFields & { explanation: string }>
  const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v.trim() : fallback)
  return {
    address_1: str(a.address_1, s.address_1),
    address_2: str(a.address_2, s.address_2),
    postcode: str(a.postcode, s.postcode),
    city: str(a.city, s.city),
    country: str(a.country, s.country).toUpperCase(),
    explanation: str(a.explanation, ''),
  }
}
