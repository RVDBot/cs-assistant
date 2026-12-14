// Storage of order errors from the fulfilment centre and their link to the customer's conversation.
import { getDb } from './db'
import { toOrderDetails, type WcOrder } from './woocommerce'
import { customerKeyFromOrderPhone } from './meta-format'
import {
  recordOrderErrorMailIn, matchConversation, orderLanguage,
  type ParsedOrderError, type OrderErrorKind, type OrderErrorStatus, type OrderErrorSuggestion, type ShippingFields,
} from './order-error'

export interface OrderErrorRow {
  id: number
  wc_order_id: number
  order_number: string
  kind: OrderErrorKind
  message: string
  skus: string[]
  status: OrderErrorStatus
  occurrences: number
  first_seen: string
  last_seen: string
  conversation_id: number | null
  customer_name: string | null
  country: string | null
  order_data: WcOrder | null
  suggestion: OrderErrorSuggestion | null
  fixed_address: ShippingFields | null
  fixed_at: string | null
  resolved_at: string | null
  seen: number
  reopened: number
}

const JSON_FIELDS = ['skus', 'order_data', 'suggestion', 'fixed_address'] as const

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value) return fallback
  try { return JSON.parse(value) as T } catch { return fallback }
}

function fromDb(row: Record<string, unknown> | undefined): OrderErrorRow | undefined {
  if (!row) return undefined
  return {
    ...(row as unknown as OrderErrorRow),
    skus: parseJson<string[]>(row.skus, []),
    order_data: parseJson<WcOrder | null>(row.order_data, null),
    suggestion: parseJson<OrderErrorSuggestion | null>(row.suggestion, null),
    fixed_address: parseJson<ShippingFields | null>(row.fixed_address, null),
  }
}

/** Stores one fulfilment mail (see recordOrderErrorMailIn). */
export function recordOrderErrorMail(p: ParsedOrderError, messageId: string, receivedAt: string) {
  return recordOrderErrorMailIn(getDb(), p, messageId, receivedAt)
}

export function getOrderError(id: number): OrderErrorRow | undefined {
  return fromDb(getDb().prepare('SELECT * FROM order_errors WHERE id = ?').get(id) as Record<string, unknown> | undefined)
}

/** Open and fixed items, newest mail first. */
export function listActiveOrderErrors(): OrderErrorRow[] {
  const rows = getDb().prepare("SELECT * FROM order_errors WHERE status IN ('open', 'fixed') ORDER BY last_seen DESC").all() as Record<string, unknown>[]
  return rows.map(r => fromDb(r)!)
}

export function activeOrderErrorForConversation(conversationId: number): OrderErrorRow | undefined {
  return fromDb(getDb().prepare(
    "SELECT * FROM order_errors WHERE conversation_id = ? AND status IN ('open', 'fixed') ORDER BY last_seen DESC LIMIT 1",
  ).get(conversationId) as Record<string, unknown> | undefined)
}

type UpdatableFields = Partial<Pick<OrderErrorRow,
  'status' | 'seen' | 'conversation_id' | 'customer_name' | 'country' | 'order_number' | 'order_data' | 'suggestion' | 'fixed_address' | 'fixed_at' | 'resolved_at'>>

export function updateOrderError(id: number, fields: UpdatableFields): void {
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined)
  if (!entries.length) return
  const sets = entries.map(([k]) => `${k} = ?`).join(', ')
  const values = entries.map(([k, v]) =>
    (JSON_FIELDS as readonly string[]).includes(k) ? (v === null ? null : JSON.stringify(v)) : v)
  getDb().prepare(`UPDATE order_errors SET ${sets} WHERE id = ?`).run(...values, id)
}

function metaValue(order: WcOrder, key: string): unknown {
  return order.meta_data?.find(m => m.key === key)?.value
}

/**
 * The customer's conversation for this order: an existing one by email or phone, else a new one.
 * A new one for an order error or a return stays out of the conversation list until it has a
 * message (app/api/conversations). With `whatsapp`, a new one also gets the order's phone number,
 * so the team can send a template and the customer's reply lands in it.
 */
export function ensureConversationForOrder(order: WcOrder, opts: { source?: string; whatsapp?: boolean } = {}): number {
  const db = getDb()
  const email = (order.billing?.email || '').trim().toLowerCase()
  const phone = order.billing?.phone || order.shipping?.phone || ''
  const convs = db.prepare('SELECT id, customer_email, customer_phone FROM conversations').all() as
    { id: number; customer_email: string | null; customer_phone: string | null }[]
  let convId = matchConversation({ email, phone }, convs)
  // Matched by phone (a WhatsApp conversation): give it the order's email when free, so the team can mail
  if (convId && email && !convs.find(c => c.id === convId)?.customer_email && !convs.some(c => (c.customer_email || '').toLowerCase() === email)) {
    db.prepare('UPDATE conversations SET customer_email = ? WHERE id = ? AND customer_email IS NULL').run(email, convId)
  }
  if (!convId) {
    const name = `${order.billing?.first_name || ''} ${order.billing?.last_name || ''}`.trim() || null
    const lang = orderLanguage(metaValue(order, 'wpml_language'), order.billing?.country || order.shipping?.country || '')
    const key = opts.whatsapp ? customerKeyFromOrderPhone(phone, order.billing?.country || order.shipping?.country || '') : null
    const keyFree = key && !db.prepare('SELECT 1 FROM conversations WHERE customer_phone = ?').get(key)
    convId = Number(db.prepare(
      'INSERT INTO conversations (customer_email, customer_phone, customer_name, detected_language, unread_count) VALUES (?, ?, ?, ?, 0)',
    ).run(email || null, keyFree ? key : null, name, lang).lastInsertRowid)
  }
  db.prepare(`
    INSERT OR IGNORE INTO customer_orders (conversation_id, wc_order_id, order_number, customer_email, order_data, match_sources)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(convId, order.id, order.number, email || null, JSON.stringify(toOrderDetails(order)), JSON.stringify([opts.source || 'order-error']))
  return convId
}
