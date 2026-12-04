// Haalt de geciteerde voorgeschiedenis uit binnenkomende mail, zodat elk bericht
// in de chat alleen het nieuwe stuk toont. Zonder relatieve imports, zodat de
// tests in tests/ dit bestand direct met `node --test` kunnen laden.
import * as cheerio from 'cheerio'
import { convert } from 'html-to-text'
import type { AnyNode, Element } from 'domhandler'

// "On … wrote:", "Op … schreef …:", "Op … heeft … (het volgende) geschreven:", etc.
const ATTRIBUTION = [
  /^On .+ wrote:$/i,
  /^Op .+ schreef .*:$/i,
  /^Op .+ heeft .+ geschreven:$/i,
  /^Am .+ schrieb .*:$/i,
  /^Le .+ a écrit\s?:$/i,
  /^El .+ escribió:$/i,
  /^Il .+ ha scritto:$/i,
]
const SEPARATORS = [
  /^-{3,}\s*(Original Message|Oorspronkelijk bericht|Ursprüngliche Nachricht|Message d'origine)\s*-{3,}/i,
  /^_{5,}$/,
  /^(From|Van|Von|De):\s/,
]

const isAttribution = (line: string) => ATTRIBUTION.some(p => p.test(line.trim()))

export function stripQuotedText(text: string): string {
  const lines = text.split('\n')
  let cut = lines.length
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    const joined = `${line} ${(lines[i + 1] || '').trim()}`.trim()
    if (isAttribution(line) || isAttribution(joined) || SEPARATORS.some(p => p.test(line)) || /^>/.test(line)) {
      cut = i
      break
    }
  }
  const result = lines.slice(0, cut).join('\n').trim()
  return result || text.trim()
}

// Containers that mail clients wrap around quoted history
const QUOTE_SELECTORS = [
  '.gmail_quote', '.gmail_extra', '.gmail_attr',
  '.protonmail_quote',
  '.yahoo_quoted', '#yahoo_quoted',
  '.moz-cite-prefix',
  '[data-marker="__QUOTED_TEXT__"]', '[data-marker="__HEADERS__"]',
  'blockquote',
].join(',')

// A reply header ("From: … Sent/Date: … Subject: …") in the languages customers write in
const HEADER_FROM = /^(From|Van|Von|De|Da|Från|Fra)\s?:\s*\S/
const HEADER_DATE = /(?<!\p{L})(Sent|Date|Verzonden|Datum|Gesendet|Envoyé|Enviado|Inviato|Data|Skickat|Sendt)\s?:/u
const HEADER_SUBJECT = /(?<!\p{L})(Subject|Onderwerp|Betreff|Objet|Asunto|Oggetto|Assunto|Ämne|Emne)\s?:/u
const isReplyHeader = (text: string) => HEADER_FROM.test(text) && HEADER_DATE.test(text) && HEADER_SUBJECT.test(text)

const BLOCKS = new Set(['p', 'div', 'table', 'tr', 'td', 'li', 'ul', 'ol', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'hr'])
/** The text as read, with a break at every <br> and block, so header lines don't run together. */
function readText(node: AnyNode): string {
  if (node.type === 'text') return node.data
  if (node.type !== 'tag' && node.type !== 'root') return ''
  if (node.type === 'tag' && node.name === 'br') return '\n'
  const inner = node.children.map(readText).join('')
  return node.type === 'tag' && BLOCKS.has(node.name) ? `\n${inner}\n` : inner
}
const lineText = (node: AnyNode) => readText(node).replace(/\s+/g, ' ').trim()

/** The first bit of text in an element: a cheap check before reading all of it. */
function firstText(node: AnyNode): string {
  if (node.type === 'text') return node.data.trim()
  if (node.type !== 'tag') return ''
  for (const child of node.children) { const t = firstText(child); if (t) return t }
  return ''
}
const STARTS_WITH_FROM = /^(From|Van|Von|De|Da|Från|Fra)(?!\p{L})/u

const isBlank = ($: cheerio.CheerioAPI, node: AnyNode) => {
  const $n = $(node)
  if (node.type === 'text') return !$n.text().trim()
  if (node.type !== 'tag') return node.type === 'comment'
  if ($n.is('img, video, iframe, object') || $n.find('img, video, iframe, object').length) return false
  return !$n.text().trim()
}

/**
 * Removes `start` and everything after it in reading order, also where it shares a wrapper
 * with the new text above it; then the separator line, breaks and empty paragraphs the
 * cut leaves dangling at the end.
 */
function cutFrom($: cheerio.CheerioAPI, start: cheerio.Cheerio<AnyNode>) {
  let node: AnyNode | null = start.get(0) ?? null
  let first = true
  while (node) {
    for (let sib = node.next; sib; ) { const next: AnyNode | null = sib.next; $(sib).remove(); sib = next }
    const parent: AnyNode | null = node.parent && node.parent.type === 'tag' ? node.parent : null
    if (first) { $(node).remove(); first = false }
    node = parent
  }
  for (let guard = 0; guard < 200; guard++) {
    let last: AnyNode | undefined = $.root().get(0)?.lastChild ?? undefined
    while (last && last.type === 'tag' && last.lastChild && !isBlank($, last)) last = last.lastChild
    if (!last || !isBlank($, last)) break
    $(last).remove()
  }
}

export function stripQuotedHtml(html: string): string {
  const $ = cheerio.load(html, null, false)

  // Outlook: everything from the reply header onwards is history
  const outlookStart = $('#appendonsend, #divRplyFwdMsg, #x_divRplyFwdMsg, #mail-editor-reference-message-container').first()
  if (outlookStart.length) cutFrom($, outlookStart.prev().is('hr') ? outlookStart.prev() : outlookStart)

  // A reply header without a known container (Outlook desktop, Outlook for Mac after
  // sanitising): cut at the first element that starts with one
  const root = $.root().get(0)
  const allText = root ? lineText(root) : ''
  if (HEADER_DATE.test(allText) && HEADER_SUBJECT.test(allText)) {
    const header = $('div, p, span, font, td, table').filter((_, el: Element) => STARTS_WITH_FROM.test(firstText(el)) && isReplyHeader(lineText(el))).first()
    if (header.length) cutFrom($, header)
  }

  $(QUOTE_SELECTORS).remove()

  // Attribution lines left behind outside a quote container ("Op … heeft … geschreven:")
  $('div, p, span').each((_, el) => {
    const $el = $(el)
    if ($el.children('div, p, blockquote').length) return
    if (isAttribution($el.text().replace(/\s+/g, ' '))) $el.remove()
  })

  const result = $.html().trim()
  const hasContent = $.root().text().trim().length > 0 || $('img').length > 0
  return hasContent ? result : html
}

/**
 * Readable plain text from mail HTML: keeps paragraphs and line breaks, shows link
 * text without the target (no "[mailto:…]" or tracking URLs) and skips images.
 */
export function htmlToPlainText(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' },
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
      { selector: 'h3', options: { uppercase: false } },
      { selector: 'table', format: 'block' },
      { selector: 'tr', format: 'block' },
      { selector: 'td', format: 'inline' },
      { selector: 'th', format: 'inline' },
    ],
  }).replace(/\n{3,}/g, '\n\n').trim()
}
