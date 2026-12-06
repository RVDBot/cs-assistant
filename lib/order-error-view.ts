// The shapes the order-error API returns (list row and full item).
import { orderAdminUrl } from './woocommerce'
import { orderErrorTitle, type ShippingFields } from './order-error'
import type { OrderErrorRow } from './order-errors'

export function listItem(r: OrderErrorRow) {
  return {
    id: r.id, title: orderErrorTitle(r.kind, r.order_number), kind: r.kind, status: r.status,
    order_number: r.order_number, customer_name: r.customer_name, country: r.country,
    occurrences: r.occurrences, last_seen: r.last_seen, seen: !!r.seen, reopened: !!r.reopened,
    conversation_id: r.conversation_id,
  }
}

export function shippingOf(r: OrderErrorRow): ShippingFields | null {
  const s = r.order_data?.shipping
  return s ? { address_1: s.address_1 || '', address_2: s.address_2 || '', postcode: s.postcode || '', city: s.city || '', country: s.country || '' } : null
}

export function fullItem(r: OrderErrorRow) {
  return {
    ...listItem(r),
    message: r.message, skus: r.skus, first_seen: r.first_seen,
    suggestion: r.suggestion, fixed_address: r.fixed_address, fixed_at: r.fixed_at,
    current: shippingOf(r),
    admin_url: orderAdminUrl(r.wc_order_id),
  }
}
