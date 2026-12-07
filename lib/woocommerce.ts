import { getDb } from './db'
import { phoneFromCustomerKey } from './meta-format'
import type { ShippingFields, WooVariation } from './order-error'

function getCredentials() {
  const db = getDb()
  const get = (key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value || ''

  return {
    storeUrl: (get('wc_store_url') || process.env.WC_STORE_URL || '').replace(/\/$/, ''),
    consumerKey: get('wc_consumer_key') || process.env.WC_CONSUMER_KEY || '',
    consumerSecret: get('wc_consumer_secret') || process.env.WC_CONSUMER_SECRET || '',
  }
}

export interface WcAddress {
  first_name: string
  last_name: string
  address_1: string
  address_2: string
  city: string
  postcode: string
  state: string
  country: string
  email?: string
  phone?: string
}

export interface WcLineItem {
  id: number
  name: string
  quantity: number
  total: string
  sku: string
  price: number
  product_id: number
  variation_id: number
  total_tax?: string
  taxes?: { id: number; total: string }[]
  /** Product Bundles: the main line's id on a part of a set ('' or absent otherwise). */
  bundled_by?: number | ''
  /** Product Bundles: the parts' line ids on a set's main line. */
  bundled_items?: number[]
}

export interface WcTrackingItem {
  tracking_provider: string
  tracking_number: string
  tracking_link: string
  date_shipped: string
}

export interface WcOrder {
  id: number
  number: string
  status: string
  date_created: string
  billing: WcAddress
  shipping: WcAddress
  line_items: WcLineItem[]
  total: string
  currency: string
  payment_method_title: string
  meta_data: { key: string; value: unknown }[]
  customer_id?: number
  payment_method?: string
  /** Earlier refunds; total is negative. */
  refunds?: { id: number; total: string }[]
  shipping_lines?: { id: number; method_title: string; total: string; total_tax: string; taxes?: { id: number; total: string }[] }[]
}

export interface OrderDetails {
  id: number
  number: string
  status: string
  statusLabel: string
  dateCreated: string
  billing: WcAddress
  shipping: WcAddress
  sameAddress: boolean
  items: WcLineItem[]
  tracking: WcTrackingItem[]
  total: string
  currency: string
  adminUrl: string
  paymentMethod: string
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'In afwachting van betaling',
  processing: 'In behandeling',
  'on-hold': 'In de wacht',
  completed: 'Afgehandeld',
  cancelled: 'Geannuleerd',
  refunded: 'Terugbetaald',
  failed: 'Mislukt',
  trash: 'Verwijderd',
}

const TRACKING_URLS: Record<string, string> = {
  postnl: 'https://postnl.nl/tracktrace/?B={number}',
  'post nl': 'https://postnl.nl/tracktrace/?B={number}',
  dhl: 'https://www.dhl.com/nl-nl/home/tracking.html?tracking-id={number}',
  'dhl parcel': 'https://www.dhl.com/nl-nl/home/tracking.html?tracking-id={number}',
  'dhl parcel nl': 'https://www.dhl.com/nl-nl/home/tracking.html?tracking-id={number}',
  dpd: 'https://tracking.dpd.de/status/nl_NL/parcel/{number}',
  ups: 'https://www.ups.com/track?tracknum={number}',
  gls: 'https://gls-group.com/NL/nl/volg-je-pakket.html?match={number}',
  fedex: 'https://www.fedex.com/fedextrack/?trknbr={number}',
  tnt: 'https://www.fedex.com/fedextrack/?trknbr={number}',
}

function buildTrackingLink(provider: string, number: string, existingLink: string): string {
  if (existingLink) return existingLink
  const key = provider.toLowerCase().trim()
  const template = TRACKING_URLS[key]
  if (template) return template.replace('{number}', encodeURIComponent(number))
  return ''
}

/**
 * A request to any REST path of the store (e.g. 'sab/v1/invoices'), with the same key and
 * query-string authentication as the WooCommerce API. Returns the raw response.
 */
export async function storeFetch(restPath: string, params: Record<string, string> = {}): Promise<Response> {
  const { storeUrl, consumerKey, consumerSecret } = getCredentials()
  if (!storeUrl || !consumerKey || !consumerSecret) {
    throw new Error('WooCommerce niet geconfigureerd')
  }
  const url = new URL(`${storeUrl}/wp-json/${restPath}`)
  url.searchParams.set('consumer_key', consumerKey)
  url.searchParams.set('consumer_secret', consumerSecret)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  return fetch(url.toString(), { signal: AbortSignal.timeout(15000) })
}

async function wcFetch(endpoint: string, params: Record<string, string> = {}): Promise<unknown> {
  const { storeUrl, consumerKey, consumerSecret } = getCredentials()
  if (!storeUrl || !consumerKey || !consumerSecret) {
    const missing = [
      !storeUrl && 'WC_STORE_URL',
      !consumerKey && 'WC_CONSUMER_KEY',
      !consumerSecret && 'WC_CONSUMER_SECRET',
    ].filter(Boolean).join(', ')
    throw new Error(`WooCommerce niet geconfigureerd (ontbreekt: ${missing})`)
  }

  const url = new URL(`${storeUrl}/wp-json/wc/v3/${endpoint}`)
  url.searchParams.set('consumer_key', consumerKey)
  url.searchParams.set('consumer_secret', consumerSecret)
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v)
  }

  const res = await fetch(url.toString(), {
    signal: AbortSignal.timeout(15000),
    headers: { 'Accept': 'application/json' },
  })

  if (!res.ok) {
    throw new Error(`WooCommerce API error: ${res.status}`)
  }

  return res.json()
}

/** A write to the WooCommerce API. A key without write access gets a message that says how to fix it. */
async function wcPost(
  endpoint: string,
  body: unknown,
  noAccessMessage = 'De WooCommerce-sleutel mag geen bestellingen aanmaken. Zet hem in WordPress op Lezen/Schrijven.',
  timeoutMs = 20000,
): Promise<unknown> {
  const { storeUrl, consumerKey, consumerSecret } = getCredentials()
  if (!storeUrl || !consumerKey || !consumerSecret) throw new Error('WooCommerce niet geconfigureerd')
  const url = new URL(`${storeUrl}/wp-json/wc/v3/${endpoint}`)
  url.searchParams.set('consumer_key', consumerKey)
  url.searchParams.set('consumer_secret', consumerSecret)
  const res = await fetch(url.toString(), {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 401 || res.status === 403) {
    throw new Error(noAccessMessage)
  }
  if (!res.ok) {
    const detail = await res.json().then((j: { message?: string }) => j?.message || '', () => '')
    throw new Error(`WooCommerce API error: ${res.status}${detail ? ` (${detail})` : ''}`)
  }
  return res.json()
}

export async function createOrder(body: unknown): Promise<WcOrder> {
  return await wcPost('orders', body) as WcOrder
}

/** Replaces the order's shipping address (WooCommerce takes POST for an update). */
export async function updateOrderShipping(orderId: number, fields: ShippingFields): Promise<WcOrder> {
  return await wcPost(`orders/${orderId}`, { shipping: fields },
    'De WooCommerce-sleutel mag geen bestellingen aanpassen. Zet hem in WordPress op Lezen/Schrijven.') as WcOrder
}

/**
 * Refunds through WooCommerce; with api_refund the payment provider (Mollie, PayPal) pays the money
 * back. A provider can take a while, hence the longer timeout.
 */
export async function createRefund(orderId: number, body: object): Promise<{ id: number; amount: string }> {
  return await wcPost(`orders/${orderId}/refunds`, body,
    'De WooCommerce-sleutel mag geen terugbetalingen doen. Zet hem in WordPress op Lezen/Schrijven.', 60000) as { id: number; amount: string }
}

/** Earlier refunds of an order with their lines (to see what was already paid back per line). Throws when unreadable. */
export async function getOrderRefunds(orderId: number): Promise<{ id: number; amount: string; line_items?: { quantity?: number; meta_data?: { key: string; value: unknown }[] }[]; shipping_lines?: { total?: string; meta_data?: { key: string; value: unknown }[] }[] }[]> {
  return await wcFetch(`orders/${orderId}/refunds`, { per_page: '100' }) as Awaited<ReturnType<typeof getOrderRefunds>>
}

export async function getProduct(id: number): Promise<{ id: number; name: string; permalink: string } | null> {
  try {
    const p = await wcFetch(`products/${id}`) as { id: number; name: string; permalink: string }
    return { id: p.id, name: p.name, permalink: p.permalink }
  } catch {
    return null
  }
}

export async function getVariations(productId: number): Promise<WooVariation[]> {
  const list = await wcFetch(`products/${productId}/variations`, { per_page: '100' }) as WooVariation[]
  return list.map(v => ({
    id: v.id, sku: v.sku || '', attributes: v.attributes || [], stock_status: v.stock_status,
    stock_quantity: typeof v.stock_quantity === 'number' ? v.stock_quantity : null, permalink: v.permalink || '',
  }))
}

/** Recent delivered orders, as examples of addresses the fulfilment centre accepted. */
export async function recentCompletedOrders(): Promise<WcOrder[]> {
  return await wcFetch('orders', { status: 'completed', per_page: '100' }) as WcOrder[]
}

/** A private note on the order, only visible to the team. */
export async function addOrderNote(orderId: number, note: string): Promise<void> {
  await wcPost(`orders/${orderId}/notes`, { note, customer_note: false })
}

function parseTracking(order: WcOrder): WcTrackingItem[] {
  const trackingMeta = order.meta_data?.find(m => m.key === '_wc_shipment_tracking_items')
  if (!trackingMeta?.value || !Array.isArray(trackingMeta.value)) return []

  return (trackingMeta.value as Record<string, string>[]).map(t => ({
    tracking_provider: t.tracking_provider || t.custom_tracking_provider || '',
    tracking_number: t.tracking_number || '',
    tracking_link: buildTrackingLink(
      t.tracking_provider || t.custom_tracking_provider || '',
      t.tracking_number || '',
      t.custom_tracking_link || t.tracking_link || ''
    ),
    // Stored as unix seconds, a number: kept as text like the other fields
    date_shipped: t.date_shipped ? String(t.date_shipped) : '',
  })).filter(t => t.tracking_number)
}

function addressesMatch(a: WcAddress, b: WcAddress): boolean {
  return a.address_1 === b.address_1 && a.city === b.city && a.postcode === b.postcode && a.country === b.country
}

/** The order's edit screen in WordPress. */
export function orderAdminUrl(orderId: number): string {
  return `${getCredentials().storeUrl}/wp-admin/admin.php?page=wc-orders&action=edit&id=${orderId}`
}

export function toOrderDetails(order: WcOrder): OrderDetails {
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    statusLabel: STATUS_LABELS[order.status] || order.status,
    dateCreated: order.date_created,
    billing: order.billing,
    shipping: order.shipping,
    sameAddress: addressesMatch(order.billing, order.shipping),
    items: order.line_items.map(i => ({ id: i.id, name: i.name, quantity: i.quantity, total: i.total, sku: i.sku, price: i.price, product_id: i.product_id, variation_id: i.variation_id })),
    tracking: parseTracking(order),
    total: order.total,
    currency: order.currency,
    adminUrl: orderAdminUrl(order.id),
    paymentMethod: order.payment_method_title,
  }
}

export async function searchOrders(query: string, modifiedAfter?: string): Promise<WcOrder[]> {
  const params: Record<string, string> = { search: query, per_page: '50', orderby: 'date', order: 'desc' }
  if (modifiedAfter) {
    // WooCommerce leest zo'n datum standaard in de tijdzone van de site; het watermerk
    // staat in UTC. Zonder dates_are_gmt mis je het tijdzoneverschil aan bestellingen.
    params.modified_after = toWcDate(modifiedAfter)
    params.dates_are_gmt = 'true'
  }
  const orders = await wcFetch('orders', params) as WcOrder[]
  return orders
}

/** WooCommerce verwacht YYYY-MM-DDTHH:MM:SS zonder tijdzone-achtervoegsel. */
export function toWcDate(iso: string): string {
  return new Date(iso).toISOString().slice(0, 19)
}

export async function getOrderById(orderId: number): Promise<WcOrder | null> {
  try {
    const order = await wcFetch(`orders/${orderId}`) as WcOrder
    return order
  } catch {
    return null
  }
}

export async function searchByPhone(phone: string): Promise<WcOrder[]> {
  // A customer known only by Meta's business-scoped id has no phone number to search for
  const cleaned = phoneFromCustomerKey(phone)
  if (!cleaned) return []

  // Build phone variants to try: +31612345678, 31612345678, 0612345678, 06 12345678
  const variants: string[] = [cleaned]
  if (cleaned.startsWith('+')) {
    variants.push(cleaned.slice(1)) // without +
  }
  // Convert international to local Dutch format: +316... -> 06...
  const nlMatch = cleaned.match(/^\+?31(\d+)$/)
  if (nlMatch) {
    variants.push('0' + nlMatch[1]) // 0612345678
  }

  // WC search param doesn't reliably match phone — try multiple approaches
  for (const variant of variants) {
    // Try search (works in some WC versions)
    let orders = await searchOrders(variant)
    if (orders.length > 0) return orders

    // Try filtering by billing phone directly via WC REST API params
    orders = await wcFetch('orders', {
      per_page: '50',
      orderby: 'date',
      order: 'desc',
      search: variant,
    }) as WcOrder[]

    // Also try fetching all recent orders and filtering client-side by phone
    if (orders.length === 0) {
      const recentOrders = await wcFetch('orders', {
        per_page: '100',
        orderby: 'date',
        order: 'desc',
      }) as WcOrder[]

      orders = recentOrders.filter(o => {
        const billingPhone = (o.billing.phone || '').replace(/[\s\-()]/g, '')
        return variants.some(v => billingPhone.includes(v) || v.includes(billingPhone))
      })
    }

    if (orders.length > 0) return orders
  }

  return []
}

export async function searchByEmail(email: string): Promise<WcOrder[]> {
  return searchOrders(email)
}

export async function searchByOrderNumber(orderNumber: string): Promise<WcOrder[]> {
  return searchOrders(orderNumber)
}

export async function fetchAllOrdersForEmail(email: string, modifiedAfter?: string): Promise<WcOrder[]> {
  if (!email) return []
  return searchOrders(email, modifiedAfter)
}

/**
 * Watermerk voor de volgende synchronisatie: het moment waarop deze begon, min een
 * marge. Die marge vangt bestellingen op die tijdens de aanroep zelf wijzigen én
 * klokverschil met de WordPress-host. Dubbel opgehaalde bestellingen worden toch
 * ge-upsert op wc_order_id.
 */
export const SYNC_OVERLAP_MS = 5 * 60 * 1000

export function syncWatermark(startedAt: number = Date.now()): string {
  return new Date(startedAt - SYNC_OVERLAP_MS).toISOString()
}

export function mapOrderDetails(orders: WcOrder[]): OrderDetails[] {
  return orders.map(toOrderDetails)
}

export function extractOrderNumbers(text: string): string[] {
  const matches = text.match(/COM-?\d+/gi)
  return matches ? [...new Set(matches.map(m => m.toUpperCase()))] : []
}

export function extractEmails(text: string): string[] {
  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g)
  return matches ? [...new Set(matches.map(m => m.toLowerCase()))] : []
}
