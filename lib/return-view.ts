// The shapes the returns API gives (list row and full item).
import { orderAdminUrl } from './woocommerce'
import { planRefund, returnTitle } from './returns'
import { returnLines, conversationHasMessages, type ReturnRow } from './returns-store'

export function listItem(r: ReturnRow) {
  const lines = returnLines(r.id)
  return {
    id: r.id,
    title: returnTitle(r.order_number || r.external_order),
    status: r.status,
    order_number: r.order_number || r.external_order,
    customer_name: r.customer_name,
    country: r.country,
    item_count: lines.reduce((s, l) => s + l.quantity, 0),
    returned_at: r.returned_at,
    seen: !!r.seen,
    conversation_id: r.conversation_id,
    has_messages: conversationHasMessages(r.conversation_id),
  }
}

export function fullItem(r: ReturnRow) {
  const lines = returnLines(r.id)
  const order = r.order_data
  const nameOf = (sku: string) => order?.line_items?.find(l => l.sku === sku)?.name || null
  return {
    ...listItem(r),
    reason: r.reason,
    damaged: !!r.damaged,
    first_seen: r.first_seen,
    lines: lines.map(l => ({ sku: l.sku, name: nameOf(l.sku), quantity: l.quantity, damaged: !!l.damaged })),
    plan: order ? planRefund(order, lines.map(l => ({ sku: l.sku, quantity: l.quantity }))) : null,
    order_status: order?.status || null,
    payment_method_title: order?.payment_method_title || null,
    refund_amount: r.refund_amount,
    refunded_at: r.refunded_at,
    refunding: !!r.refunding_since,
    admin_url: orderAdminUrl(r.wc_order_id),
  }
}
