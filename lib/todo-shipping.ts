import { getDb } from '@/lib/db'
import { newestOrderAddress, type ShipAddress, type WooAddressLike } from '@/lib/shipping'
import type { WooBilling } from '@/lib/new-order'

/** The delivery address of the newest order linked to this conversation, from the order cache. */
export function orderAddressForConversation(conversationId: number | null): { address: ShipAddress; orderNumber: string } | null {
  if (!conversationId) return null
  const rows = getDb()
    .prepare('SELECT order_data FROM customer_orders WHERE conversation_id = ? AND order_data IS NOT NULL')
    .all(conversationId) as { order_data: string }[]
  const orders = rows.flatMap(r => {
    try {
      const o = JSON.parse(r.order_data) as { number?: string; dateCreated?: string; shipping?: WooAddressLike; billing?: WooAddressLike }
      return [{ number: String(o.number ?? ''), dateCreated: o.dateCreated || '', shipping: o.shipping, billing: o.billing }]
    } catch { return [] }
  })
  return newestOrderAddress(orders)
}

/** The newest order linked to this conversation (from the order cache), for its billing and account. */
export function newestLinkedOrder(conversationId: number | null): { wcOrderId: number; billing: WooBilling | null } | null {
  if (!conversationId) return null
  const rows = getDb()
    .prepare('SELECT wc_order_id, order_data FROM customer_orders WHERE conversation_id = ? AND order_data IS NOT NULL')
    .all(conversationId) as { wc_order_id: number; order_data: string }[]
  const orders = rows.flatMap(r => {
    try {
      const o = JSON.parse(r.order_data) as { dateCreated?: string; billing?: WooBilling }
      return [{ wcOrderId: r.wc_order_id, dateCreated: o.dateCreated || '', billing: o.billing ?? null }]
    } catch { return [] }
  })
  const newest = orders.sort((a, b) => b.dateCreated.localeCompare(a.dateCreated))[0]
  return newest ? { wcOrderId: newest.wcOrderId, billing: newest.billing } : null
}
