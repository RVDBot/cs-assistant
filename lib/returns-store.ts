// Storage of returns from Bee Hive and their link to the customer's conversation.
import { getDb } from './db'
import type { WcOrder } from './woocommerce'
import { recordReturnLineIn, type ReturnLine, type ReturnStatus } from './returns'

export interface ReturnRow {
  id: number
  wc_order_id: number
  external_order: string
  order_number: string | null
  status: ReturnStatus
  reason: string
  damaged: number
  first_seen: string
  returned_at: string
  conversation_id: number | null
  customer_name: string | null
  country: string | null
  order_data: WcOrder | null
  refund_id: number | null
  refund_amount: number | null
  refunded_at: string | null
  refunding_since: string | null
  seen: number
  pushed: number
  bumped: number
}

export interface ReturnItemRow { bee_doc_id: string; sku: string; quantity: number; returned_at: string; reason: string; damaged: number }

function fromDb(row: Record<string, unknown> | undefined): ReturnRow | undefined {
  if (!row) return undefined
  let order: WcOrder | null = null
  if (typeof row.order_data === 'string' && row.order_data) {
    try { order = JSON.parse(row.order_data) as WcOrder } catch {}
  }
  return { ...(row as unknown as ReturnRow), order_data: order }
}

export function recordReturnLine(line: ReturnLine) {
  return recordReturnLineIn(getDb(), line)
}

export function getReturn(id: number): ReturnRow | undefined {
  return fromDb(getDb().prepare('SELECT * FROM returns WHERE id = ?').get(id) as Record<string, unknown> | undefined)
}

/** Open returns, newest first. */
export function listOpenReturns(): ReturnRow[] {
  return (getDb().prepare("SELECT * FROM returns WHERE status = 'open' ORDER BY returned_at DESC").all() as Record<string, unknown>[]).map(r => fromDb(r)!)
}

/** All returns of a conversation (for the blocks in the chat), oldest first. */
export function returnsForConversation(conversationId: number): ReturnRow[] {
  return (getDb().prepare('SELECT * FROM returns WHERE conversation_id = ? ORDER BY returned_at ASC').all(conversationId) as Record<string, unknown>[]).map(r => fromDb(r)!)
}

/** The return the AI should know about: an open one, or one refunded in the last 7 days. */
export function currentReturnForConversation(conversationId: number): ReturnRow | undefined {
  return fromDb(getDb().prepare(`
    SELECT * FROM returns WHERE conversation_id = ?
      AND (status = 'open' OR (status = 'refunded' AND refunded_at >= ?))
    ORDER BY returned_at DESC LIMIT 1
  `).get(conversationId, new Date(Date.now() - 7 * 86400000).toISOString()) as Record<string, unknown> | undefined)
}

export function returnLines(returnId: number): ReturnItemRow[] {
  return getDb().prepare('SELECT bee_doc_id, sku, quantity, returned_at, reason, damaged FROM return_items WHERE return_id = ? ORDER BY returned_at, bee_doc_id').all(returnId) as ReturnItemRow[]
}

export function conversationHasMessages(conversationId: number | null): boolean {
  if (!conversationId) return false
  return !!getDb().prepare('SELECT 1 FROM messages WHERE conversation_id = ? LIMIT 1').get(conversationId)
}

type UpdatableFields = Partial<Pick<ReturnRow,
  'status' | 'seen' | 'conversation_id' | 'customer_name' | 'country' | 'order_number' | 'order_data' | 'refund_id' | 'refund_amount' | 'refunded_at' | 'refunding_since' | 'pushed' | 'bumped'>>

export function updateReturn(id: number, fields: UpdatableFields): void {
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined)
  if (!entries.length) return
  const sets = entries.map(([k]) => `${k} = ?`).join(', ')
  const values = entries.map(([k, v]) => (k === 'order_data' ? (v === null ? null : JSON.stringify(v)) : v))
  getDb().prepare(`UPDATE returns SET ${sets} WHERE id = ?`).run(...values, id)
}
