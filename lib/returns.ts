// Returns processed by the fulfilment centre (Bee Hive): reading their lines, grouping them per
// order and working out what to refund. No runtime imports, so the tests load this file directly.
import type BetterSqlite3 from 'better-sqlite3'
import type { WcOrder } from './woocommerce'

type Db = BetterSqlite3.Database

export type ReturnStatus = 'open' | 'refunded' | 'dismissed'

export interface ReturnLine {
  beeDocId: string
  beeId: number | null
  returnedAt: string
  externalOrder: string
  /** The WooCommerce order (REST id) for a web shop order SRS<id>; null for other orders (events). */
  wcOrderId: number | null
  sku: string
  quantity: number
  /** The first language of Bee's reason ("Niet afgehaald bij afhaalpunt / Not collected …" → Dutch). */
  reason: string
  damaged: boolean
  comment: string
}

/** A Firestore REST value ({ stringValue: … }) as a plain value. */
export function firestoreValue(v: unknown): unknown {
  if (!v || typeof v !== 'object') return v
  const [[type, x]] = Object.entries(v as Record<string, unknown>)
  if (type === 'mapValue') {
    const fields = ((x as { fields?: Record<string, unknown> })?.fields) || {}
    return Object.fromEntries(Object.entries(fields).map(([k, w]) => [k, firestoreValue(w)]))
  }
  if (type === 'arrayValue') return (((x as { values?: unknown[] })?.values) || []).map(firestoreValue)
  if (type === 'integerValue') return Number(x)
  if (type === 'doubleValue') return Number(x)
  if (type === 'nullValue') return null
  return x // string, boolean, timestamp (ISO), reference
}

/** One returnitems document (fields already decoded) as a return line; null without SKU, order or date. */
export function parseReturnItem(doc: { name: string; fields: Record<string, unknown> }): ReturnLine | null {
  const f = doc.fields
  const sku = typeof f.sku === 'string' ? f.sku.replace(/^SR_/, '') : ''
  const externalOrder = typeof f.externalOrderNumber === 'string' ? f.externalOrderNumber.trim() : ''
  const returnedAt = typeof f.returnDate === 'string' ? f.returnDate : ''
  if (!sku || !externalOrder || !returnedAt) return null
  const web = externalOrder.match(/^SRS(\d+)$/)
  const reason = (typeof f.returnReason === 'string' ? f.returnReason : '').split(' / ')[0].trim()
  return {
    beeDocId: doc.name.split('/').pop() || doc.name,
    beeId: typeof f.id === 'number' ? f.id : null,
    returnedAt,
    externalOrder,
    wcOrderId: web ? Number(web[1]) : null,
    sku,
    quantity: Math.max(1, Math.round(Number(f.quantity) || 1)),
    reason: reason || 'Reden onbekend',
    damaged: f.type === 'RETOUR_BESCHADIGD',
    comment: typeof f.comment === 'string' ? f.comment.trim() : '',
  }
}

export function returnTitle(orderNumber: string): string {
  return `Retour ontvangen voor ${orderNumber}`
}

// ---- Refund plan ----

export interface TaxPart { id: number; total: number }

export interface PlanLine {
  lineId: number
  name: string
  sku: string
  /** Ordered quantity. */
  quantity: number
  /** Quantity this refund covers: what came back, or the whole line when nothing of it came back. */
  qty: number
  /** Refund for qty, including tax. */
  amount: number
  net: number
  taxes: TaxPart[]
  checked: boolean
  /** A part of a set: no price of its own, refunded through the set's main line. */
  partOfSet?: boolean
  note?: string
}

export interface RefundPlan {
  lines: PlanLine[]
  shipping: { amount: number; checked: boolean; lines: { id: number; net: number; taxes: TaxPart[] }[] } | null
  fullOrder: boolean
  /** Already refunded in WooCommerce. */
  refunded: number
  /** What can still be refunded: order total minus earlier refunds. */
  maxRefundable: number
}

const round2 = (n: number) => Math.round(n * 100) / 100
const num = (s: unknown) => Number(s) || 0

type Line = WcOrder['line_items'][number]

function bundledBy(l: Line): number | null {
  return typeof l.bundled_by === 'number' && l.bundled_by > 0 ? l.bundled_by : null
}

function part(l: Line, qty: number): Pick<PlanLine, 'amount' | 'net' | 'taxes'> {
  const share = l.quantity ? qty / l.quantity : 0
  const net = round2(num(l.total) * share)
  const taxes = (l.taxes || []).map(t => ({ id: t.id, total: round2(num(t.total) * share) })).filter(t => t.total !== 0)
  return { net, taxes, amount: round2(net + round2(num(l.total_tax) * share)) }
}

/**
 * What to refund for the returned SKUs. Paid lines are listed (checked when they came back);
 * returned parts of a set are listed without a price. A set counts as back when all its parts
 * came back. When the whole order is back, shipping is checked too. After an earlier refund
 * nothing is pre-checked: the team decides.
 */
export function planRefund(order: WcOrder, returned: { sku: string; quantity: number }[]): RefundPlan {
  const back = new Map<string, number>()
  for (const r of returned) back.set(r.sku, (back.get(r.sku) || 0) + r.quantity)
  const take = (sku: string, max: number) => {
    const n = Math.min(back.get(sku) || 0, max)
    if (n > 0) back.set(sku, (back.get(sku) || 0) - n)
    return n
  }

  const items = order.line_items || []
  const byId = new Map(items.map(l => [l.id, l]))
  const returnedQty = new Map<number, number>()
  for (const l of items) if (l.sku) returnedQty.set(l.id, take(l.sku, l.quantity))

  const refunded = round2((order.refunds || []).reduce((s, r) => s + Math.abs(num(r.total)), 0))
  const lines: PlanLine[] = []
  let fullOrder = true
  for (const l of items) {
    const parent = bundledBy(l)
    if (parent) {
      const n = returnedQty.get(l.id) || 0
      if (n > 0) {
        const setName = byId.get(parent)?.name || 'een set'
        lines.push({ lineId: l.id, name: l.name, sku: l.sku, quantity: l.quantity, qty: n, amount: 0, net: 0, taxes: [], checked: false, partOfSet: true, note: `Onderdeel van ${setName}` })
      }
      continue
    }
    const children = (l.bundled_items || []).map(id => byId.get(id)).filter((c): c is Line => !!c)
    const paid = num(l.total) + num(l.total_tax) > 0
    let n: number
    let note: string | undefined
    if (children.length) {
      const allBack = children.every(c => (returnedQty.get(c.id) || 0) >= c.quantity)
      const someBack = children.some(c => (returnedQty.get(c.id) || 0) > 0)
      n = allBack ? l.quantity : (returnedQty.get(l.id) || 0)
      if (!allBack && someBack) note = 'Niet alle onderdelen van de set zijn retour'
    } else {
      n = returnedQty.get(l.id) || 0
    }
    if (!paid) continue
    if (n < l.quantity) fullOrder = false
    const qty = n > 0 ? n : l.quantity
    lines.push({ lineId: l.id, name: l.name, sku: l.sku, quantity: l.quantity, qty, ...part(l, qty), checked: n > 0 && refunded === 0, ...(note ? { note } : {}) })
  }
  if (!lines.some(l => !l.partOfSet)) fullOrder = false

  const ship = (order.shipping_lines || []).map(s => ({
    id: s.id,
    net: round2(num(s.total)),
    taxes: (s.taxes || []).map(t => ({ id: t.id, total: round2(num(t.total)) })).filter(t => t.total !== 0),
    amount: round2(num(s.total) + num(s.total_tax)),
  })).filter(s => s.amount > 0)
  const shipping = ship.length ? {
    amount: round2(ship.reduce((s, x) => s + x.amount, 0)),
    checked: fullOrder && refunded === 0,
    lines: ship.map(({ id, net, taxes }) => ({ id, net, taxes })),
  } : null

  return { lines, shipping, fullOrder, refunded, maxRefundable: Math.max(0, round2(num(order.total) - refunded)) }
}

export interface RefundSelection { lineIds: number[]; shipping: boolean }

function selected(plan: RefundPlan, sel: RefundSelection): PlanLine[] {
  return plan.lines.filter(l => !l.partOfSet && l.amount > 0 && sel.lineIds.includes(l.lineId))
}

/** The amount for the chosen lines (and shipping). */
export function refundTotal(plan: RefundPlan, sel: RefundSelection): number {
  return round2(selected(plan, sel).reduce((s, l) => s + l.amount, 0) + (sel.shipping && plan.shipping ? plan.shipping.amount : 0))
}

/** More than the order still has open: refused, never capped (the refund lines would not match the money). */
export function overOpen(plan: RefundPlan, sel: RefundSelection): boolean {
  return refundTotal(plan, sel) > plan.maxRefundable + 0.001
}

type RefundRecord = { line_items?: { quantity?: number; meta_data?: { key: string; value: unknown }[] }[]; shipping_lines?: { total?: string; meta_data?: { key: string; value: unknown }[] }[] }

/** From WooCommerce's GET orders/{id}/refunds: how much of each order line (and shipping line) was refunded. */
export function refundedByLine(refunds: RefundRecord[]): Map<number, number> {
  const out = new Map<number, number>()
  const add = (meta: { key: string; value: unknown }[] | undefined, n: number) => {
    const id = Number(meta?.find(m => m.key === '_refunded_item_id')?.value)
    if (Number.isInteger(id) && id > 0 && n > 0) out.set(id, (out.get(id) || 0) + n)
  }
  for (const r of refunds) {
    for (const l of r.line_items || []) add(l.meta_data, Math.abs(Number(l.quantity) || 0))
    for (const s of r.shipping_lines || []) add(s.meta_data, Math.abs(num(s.total)) > 0 ? 1 : 0)
  }
  return out
}

/** The chosen lines (by name) that were already refunded, partly or wholly, so this refund would pay them twice. */
export function refundConflicts(plan: RefundPlan, sel: RefundSelection, refunded: Map<number, number>): string[] {
  const names = selected(plan, sel).filter(l => (refunded.get(l.lineId) || 0) + l.qty > l.quantity).map(l => l.name)
  if (sel.shipping && plan.shipping?.lines.some(s => (refunded.get(s.id) || 0) > 0)) names.push('Verzendkosten')
  return names
}

/**
 * What a recent return still needs: one push, and once, bringing its conversation to the top (only
 * a conversation with messages; a hidden one shows as a list row). Both are stored when done, so a
 * run that stopped halfway (a restart, an error) is finished by the next one. Old returns, like the
 * first run's backlog, get neither.
 */
export function returnFollowUp(r: { recent: boolean; pushed: boolean; bumped: boolean; linked: boolean; hasMessages: boolean }): { bump: boolean; push: boolean } {
  return { bump: r.recent && !r.bumped && r.linked && r.hasMessages, push: r.recent && !r.pushed }
}

/** The body for WooCommerce's POST orders/{id}/refunds: money back through the payment provider, no restocking. */
export function refundRequest(plan: RefundPlan, sel: RefundSelection, reason: string): object {
  const taxes = (t: TaxPart[]) => t.map(x => ({ id: x.id, refund_total: x.total.toFixed(2) }))
  const lineItems: object[] = selected(plan, sel).map(l => ({ id: l.lineId, quantity: l.qty, refund_total: l.net.toFixed(2), refund_tax: taxes(l.taxes) }))
  if (sel.shipping && plan.shipping) {
    for (const s of plan.shipping.lines) lineItems.push({ id: s.id, refund_total: s.net.toFixed(2), refund_tax: taxes(s.taxes) })
  }
  return { amount: refundTotal(plan, sel).toFixed(2), reason, line_items: lineItems, api_refund: true, api_restock: false }
}

/**
 * True when the refund may have gone through anyway: no answer, or a 5xx without WooCommerce's own
 * message (a proxy gave up while WordPress kept working). WooCommerce's own errors are certain.
 */
export function refundUncertain(message: string): boolean {
  if (/timeout|timed out|aborted|fetch failed|ECONN|ENOTFOUND|socket/i.test(message)) return true
  return /^WooCommerce API error: 5\d\d$/.test(message)
}

export function refundErrorMessage(message: string): string {
  if (refundUncertain(message)) {
    return 'WooCommerce reageerde niet. Controleer de bestelling: de terugbetaling kan toch zijn gedaan.'
  }
  const api = message.match(/^WooCommerce API error: (\d+)(?: \((.*)\))?$/)
  if (api) return `WooCommerce gaf een fout (${api[1]}${api[2] ? `: ${api[2]}` : ''}). Er is niets terugbetaald.`
  return message
}

/** The return for the AI panel (English, like the rest of the prompt). */
export function returnPromptContext(r: {
  orderNumber: string; items: { name: string; quantity: number }[]; reason: string; damaged: boolean
  status: ReturnStatus; refundAmount: number | null
}): string {
  const items = r.items.length ? r.items.map(i => `${i.quantity}× ${i.name}`).join(', ') : 'unknown items'
  const refund = r.status === 'refunded' && r.refundAmount != null
    ? `We refunded €${r.refundAmount.toFixed(2)} to the customer's original payment method; it can take a few days to show.`
    : 'Not refunded yet.'
  return [
    `Our fulfilment centre received a return of order ${r.orderNumber}: ${items}.`,
    `Reason given by the carrier/warehouse (Dutch): ${r.reason}.${r.damaged ? ' The items came back damaged.' : ''}`,
    `Refund: ${refund}`,
  ].join('\n')
}

// ---- Storage (the app passes getDb(); tests pass an in-memory database) ----

export const RETURNS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS returns (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    wc_order_id     INTEGER NOT NULL,
    external_order  TEXT NOT NULL,
    order_number    TEXT,
    status          TEXT NOT NULL DEFAULT 'open',
    reason          TEXT NOT NULL DEFAULT '',
    damaged         INTEGER NOT NULL DEFAULT 0,
    first_seen      TEXT NOT NULL,
    returned_at     TEXT NOT NULL,
    conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
    customer_name   TEXT,
    country         TEXT,
    order_data      TEXT,
    refund_id       INTEGER,
    refund_amount   REAL,
    refunded_at     TEXT,
    refunding_since TEXT,
    seen            INTEGER NOT NULL DEFAULT 0,
    pushed          INTEGER NOT NULL DEFAULT 0,
    bumped          INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_returns_status ON returns(status);
  CREATE INDEX IF NOT EXISTS idx_returns_conversation ON returns(conversation_id);
  CREATE TABLE IF NOT EXISTS return_items (
    bee_doc_id  TEXT PRIMARY KEY,
    return_id   INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
    sku         TEXT NOT NULL,
    quantity    INTEGER NOT NULL,
    bee_id      INTEGER,
    returned_at TEXT NOT NULL,
    reason      TEXT NOT NULL DEFAULT '',
    damaged     INTEGER NOT NULL DEFAULT 0
  );
`

/**
 * Stores one return line: with an open return of the same order it joins that one, else it starts
 * a new return. Null for a line already stored or one without a web shop order.
 */
export function recordReturnLineIn(db: Db, line: ReturnLine, now: string = new Date().toISOString()): { returnId: number; created: boolean } | null {
  if (line.wcOrderId == null) return null
  return db.transaction(() => {
    if (db.prepare('SELECT 1 FROM return_items WHERE bee_doc_id = ?').get(line.beeDocId)) return null
    const open = db.prepare("SELECT id FROM returns WHERE wc_order_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(line.wcOrderId) as { id: number } | undefined
    let returnId: number
    if (open) {
      returnId = open.id
      db.prepare(`
        UPDATE returns SET returned_at = MIN(returned_at, ?), damaged = MAX(damaged, ?), seen = 0 WHERE id = ?
      `).run(line.returnedAt, line.damaged ? 1 : 0, returnId)
    } else {
      returnId = Number(db.prepare(`
        INSERT INTO returns (wc_order_id, external_order, reason, damaged, first_seen, returned_at) VALUES (?, ?, ?, ?, ?, ?)
      `).run(line.wcOrderId, line.externalOrder, line.reason, line.damaged ? 1 : 0, now, line.returnedAt).lastInsertRowid)
    }
    db.prepare(`
      INSERT INTO return_items (bee_doc_id, return_id, sku, quantity, bee_id, returned_at, reason, damaged) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(line.beeDocId, returnId, line.sku, line.quantity, line.beeId, line.returnedAt, line.reason, line.damaged ? 1 : 0)
    return { returnId, created: !open }
  })()
}

const REFUND_LOCK_MS = 10 * 60 * 1000

/**
 * Takes the refund lock in one statement: only an open return without a running refund gets it,
 * so a double click or a second tab never refunds twice. A lock older than 10 minutes (a refund
 * whose answer never came) is free again; by then WooCommerce shows whether it went through.
 */
export function claimRefundIn(db: Db, id: number, now: string = new Date().toISOString()): boolean {
  const stale = new Date(Date.parse(now) - REFUND_LOCK_MS).toISOString()
  return db.prepare(`
    UPDATE returns SET refunding_since = ?
    WHERE id = ? AND status = 'open' AND (refunding_since IS NULL OR refunding_since < ?)
  `).run(now, id, stale).changes === 1
}

/** Ends a refund: with a result the return is refunded, without one the lock is freed. */
export function finishRefundIn(db: Db, id: number, result: { id: number; amount: number; at: string } | null): void {
  if (result) {
    db.prepare(`
      UPDATE returns SET status = 'refunded', refund_id = ?, refund_amount = ?, refunded_at = ?, refunding_since = NULL WHERE id = ?
    `).run(result.id, result.amount, result.at, id)
  } else {
    db.prepare('UPDATE returns SET refunding_since = NULL WHERE id = ?').run(id)
  }
}
