// Order errors from the fulfilment centre ("Melding SRS: ERROR SRS"): reading the mail and the
// rules around an order-error item. Without imports, so tests/ can load this file directly.

export type OrderErrorKind = 'address' | 'stock' | 'push' | 'unknown'
export type OrderErrorStatus = 'open' | 'fixed' | 'resolved' | 'dismissed'

export interface ParsedOrderError {
  wcOrderId: number
  orderNumber: string
  kind: OrderErrorKind
  /** The fulfilment centre's message, without the order id in front and the JSON behind it */
  message: string
  /** For a stock error: the SKUs they cannot deliver */
  skus: string[]
  /** The WooCommerce order as they sent it, or null when it was cut off or unreadable */
  order: Record<string, unknown> | null
}

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/**
 * The mail body is `<wc order id> error: <message> JSON: <order>`. Null when the subject is
 * not an error mail or the body does not start with an order id.
 */
export function parseOrderErrorMail(subject: string, text: string): ParsedOrderError | null {
  if (!/ERROR/.test(subject)) return null
  const decoded = decodeEntities(text)
  const at = decoded.indexOf(' JSON:')
  const head = (at >= 0 ? decoded.slice(0, at) : decoded).trim()
  const rest = at >= 0 ? decoded.slice(at + ' JSON:'.length).trim() : ''
  const m = head.match(/^(\d+)\s+error:\s*([\s\S]+)$/)
  if (!m) return null
  const message = m[2].trim()

  let kind: OrderErrorKind = 'unknown'
  let skus: string[] = []
  if (/AddressError/.test(message)) kind = 'address'
  else if (/^SR_/.test(message)) {
    kind = 'stock'
    skus = message.split(',').map(s => s.trim().replace(/^SR_/, '')).filter(Boolean)
  } else if (/ShippingOrderError/.test(message)) kind = 'push'

  let order: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(rest)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) order = parsed as Record<string, unknown>
  } catch { /* cut off or not JSON: the order is fetched from WooCommerce instead */ }

  const fromOrder = order && typeof order.number === 'string' ? order.number : ''
  const orderNumber = fromOrder || decoded.match(/"number":"([^"]+)"/)?.[1] || ''

  return { wcOrderId: Number(m[1]), orderNumber, kind, message, skus, order }
}

export function orderErrorTitle(kind: OrderErrorKind, orderNumber: string): string {
  switch (kind) {
    case 'address': return `Bestelling ${orderNumber} heeft een verkeerd adres`
    case 'stock': return `Bestelling ${orderNumber} heeft een uitverkocht artikel`
    case 'push': return `Bestelling ${orderNumber} kon niet naar het fulfilmentcentrum`
    default: return `Bestelling ${orderNumber} heeft een fout`
  }
}

/** What a new mail does to the newest item for the same order and kind. */
export function occurrencePlan(existing: { status: OrderErrorStatus } | null): 'create' | 'count' | 'reopen' {
  if (!existing || existing.status === 'resolved' || existing.status === 'dismissed') return 'create'
  return existing.status === 'fixed' ? 'reopen' : 'count'
}

/** The fulfilment centre pauses about 13 hours at night, so 16 hours of silence means it went through. */
export const RESOLVE_AFTER_MS = 16 * 3600 * 1000

const DONE_ORDER_STATUSES = new Set(['completed', 'cancelled', 'refunded'])

export function shouldResolve(item: { status: OrderErrorStatus; last_seen: string }, now: Date, wooStatus: string | null): boolean {
  if (item.status !== 'open' && item.status !== 'fixed') return false
  if (wooStatus && DONE_ORDER_STATUSES.has(wooStatus)) return true
  const last = Date.parse(item.last_seen)
  return Number.isFinite(last) && now.getTime() - last >= RESOLVE_AFTER_MS
}

export interface WooVariation {
  id: number
  sku: string
  attributes: { name: string; option: string }[]
  stock_status: string
  stock_quantity: number | null
  permalink: string
}

export interface Alternative {
  sku: string
  name: string
  variant: string
  stock: number | null
  url: string
}

export function variantLabel(attributes: { name: string; option: string }[]): string {
  return attributes.map(a => a.option).filter(Boolean).join(' / ')
}

/** Other variants of the product that are in stock, most stock first; unknown stock last. */
export function pickAlternatives(parentName: string, variations: WooVariation[], missingSku: string): Alternative[] {
  return variations
    .filter(v => v.sku !== missingSku && v.stock_status === 'instock' && (v.stock_quantity === null || v.stock_quantity > 0))
    .sort((a, b) => (b.stock_quantity ?? -1) - (a.stock_quantity ?? -1))
    .map(v => ({ sku: v.sku, name: parentName, variant: variantLabel(v.attributes), stock: v.stock_quantity, url: v.permalink }))
}

/** Delivered orders from the same country with a second address line or a house-number addition: the shape the fulfilment centre accepts. */
export function addressExamples(
  orders: { shipping: { address_1: string; address_2: string; country: string }; meta_data?: { key: string; value: unknown }[] }[],
  country: string,
  limit = 5,
): { address_1: string; address_2: string }[] {
  return orders
    .filter(o => o.shipping.country === country)
    .filter(o => o.shipping.address_2.trim() !== '' ||
      (o.meta_data || []).some(m => m.key === '_shipping_house_number_addition' && String(m.value ?? '').trim() !== ''))
    .slice(0, limit)
    .map(o => ({ address_1: o.shipping.address_1, address_2: o.shipping.address_2 }))
}

const COUNTRY_LANGUAGE: Record<string, string> = {
  NL: 'nl', BE: 'nl', DE: 'de', AT: 'de', CH: 'de', FR: 'fr', ES: 'es', IT: 'it', PT: 'pt',
}

/** The shop language of the order (WPML), else the language of the country, else English. */
export function orderLanguage(wpmlLanguage: unknown, country: string): string {
  if (typeof wpmlLanguage === 'string' && /^[a-z]{2}$/i.test(wpmlLanguage.trim())) return wpmlLanguage.trim().toLowerCase()
  return COUNTRY_LANGUAGE[country.toUpperCase()] || 'en'
}

export interface ShippingFields {
  address_1: string
  address_2: string
  postcode: string
  city: string
  country: string
}

export interface StockLine {
  sku: string
  name: string
  variant: string
  quantity: number
  alternatives: Alternative[]
}

export type OrderErrorSuggestion =
  | { type: 'address'; address: ShippingFields; explanation: string }
  | { type: 'stock'; items: StockLine[] }

function addressLine(a: ShippingFields): string {
  return [a.address_1, a.address_2, `${a.postcode} ${a.city}`.trim(), a.country].filter(s => s && s.trim()).join(', ')
}

const KIND_WORDS: Record<OrderErrorKind, string> = {
  address: 'the fulfilment centre rejected the shipping address',
  stock: 'an item in the order is sold out at the fulfilment centre',
  push: 'the order could not be sent to the fulfilment centre (a fault on their side)',
  unknown: 'the fulfilment centre reported an error',
}

/** The order problem for the AI prompt. Never stock numbers: the customer must not be told quantities. */
export function orderErrorPromptContext(item: {
  kind: OrderErrorKind
  message: string
  orderNumber: string
  status: OrderErrorStatus
  current: ShippingFields | null
  suggestion: OrderErrorSuggestion | null
  fixedAddress: ShippingFields | null
}): string {
  const lines = [
    `Order ${item.orderNumber}: ${KIND_WORDS[item.kind]}.`,
    `Fulfilment centre message: ${item.message}`,
  ]
  if (item.current) lines.push(`Shipping address in the order now: ${addressLine(item.current)}`)
  if (item.fixedAddress && item.status === 'fixed') {
    lines.push(`We already corrected the shipping address to: ${addressLine(item.fixedAddress)}`)
  } else if (item.suggestion?.type === 'address') {
    lines.push(`Proposed corrected address: ${addressLine(item.suggestion.address)} (${item.suggestion.explanation})`)
  }
  if (item.suggestion?.type === 'stock') {
    for (const line of item.suggestion.items) {
      lines.push(`Sold out: ${line.name}${line.variant ? ` – ${line.variant}` : ''} (SKU ${line.sku}), ${line.quantity}× in the order.`)
      if (line.alternatives.length) {
        lines.push('Alternatives in stock:')
        for (const a of line.alternatives) lines.push(`- ${a.name}${a.variant ? ` – ${a.variant}` : ''} (SKU ${a.sku})`)
      } else {
        lines.push('No alternative variant of this product is in stock.')
      }
    }
  }
  return lines.join('\n')
}

function lastDigits(phone: string | null | undefined, n = 9): string {
  const digits = (phone || '').replace(/\D/g, '')
  return digits.length >= n ? digits.slice(-n) : ''
}

/** The customer's conversation for an order: by email first, then by phone (last 9 digits). */
export function matchConversation(
  order: { email: string; phone: string },
  convs: { id: number; customer_email: string | null; customer_phone: string | null }[],
): number | null {
  const email = order.email.trim().toLowerCase()
  if (email) {
    const byEmail = convs.find(c => (c.customer_email || '').toLowerCase() === email)
    if (byEmail) return byEmail.id
  }
  const phone = lastDigits(order.phone)
  if (phone) {
    const byPhone = convs.find(c => lastDigits(c.customer_phone) === phone)
    if (byPhone) return byPhone.id
  }
  return null
}

/**
 * What to do after a mail was stored. A new item is processed (order, customer, proposal) with a
 * push. A repeat is processed again, without a push, when the first processing failed (no order
 * data), the message changed (e.g. another SKU), or the error came back after a fix.
 */
export function followUp(r: { plan: 'create' | 'count' | 'reopen'; hadOrderData: boolean; messageChanged: boolean }): { process: boolean; push: boolean } {
  if (r.plan === 'create') return { process: true, push: true }
  return { process: r.plan === 'reopen' || !r.hadOrderData || r.messageChanged, push: false }
}

function sqliteOrIsoTime(value: string): number {
  return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value) ? `${value.replace(' ', 'T')}Z` : value)
}

/** True when the customer wrote nothing since the order error appeared: the AI writes a first message about it. */
export function isFirstMessage(inboundSentAt: string[], firstSeen: string): boolean {
  const since = sqliteOrIsoTime(firstSeen)
  return !inboundSentAt.some(t => sqliteOrIsoTime(t) >= since)
}
