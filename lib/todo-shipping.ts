import { getDb } from '@/lib/db'
import { newestOrderAddress, type ShipAddress, type WooAddressLike } from '@/lib/shipping'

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
