// The customer's orders as text for the AI: what was ordered, where it went, the parcel and
// where it is now, and the e-mail address in the order. Kept free of runtime imports so
// `node --test` can run it.
import type { ParcelStatus } from './tracking-status'

interface PromptAddress {
  first_name: string
  last_name: string
  address_1: string
  address_2: string
  postcode: string
  city: string
  country: string
}

export interface PromptOrder {
  number: string
  status: string
  statusLabel: string
  dateCreated: string
  billing: PromptAddress & { email: string }
  shipping: PromptAddress
  items: { name: string; quantity: number }[]
  tracking: { tracking_provider: string; tracking_number: string; tracking_link: string; date_shipped: string }[]
}

const DAY_MS = 24 * 60 * 60 * 1000

function ageInDays(order: PromptOrder, now: Date): number {
  const t = new Date(order.dateCreated).getTime()
  return Number.isFinite(t) ? (now.getTime() - t) / DAY_MS : Infinity
}

/** Newest first, at most `max`, from the last `days` days; with only older orders the newest one. */
export function recentOrders(orders: PromptOrder[], now: Date, max = 5, days = 120): PromptOrder[] {
  const sorted = [...orders].sort((a, b) => ageInDays(a, now) - ageInDays(b, now))
  const recent = sorted.filter(o => ageInDays(o, now) <= days)
  return (recent.length ? recent : sorted.slice(0, 1)).slice(0, max)
}

/** A parcel recent enough that where it is now still matters. */
export function needsLiveStatus(order: PromptOrder, now: Date, days = 60): boolean {
  return order.tracking.length > 0 && ageInDays(order, now) <= days
}

/**
 * The tracking items with every field as text: the Shipment Tracking plugin stores the ship date as
 * a number (unix seconds), and older cached orders may have numbers elsewhere too.
 */
export function normalizeTracking(items: unknown): PromptOrder['tracking'] {
  if (!Array.isArray(items)) return []
  const text = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim()
  return items
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .map(t => ({
      tracking_provider: text(t.tracking_provider),
      tracking_number: text(t.tracking_number),
      tracking_link: text(t.tracking_link),
      date_shipped: text(t.date_shipped),
    }))
    .filter(t => t.tracking_number)
}

/** The Shipment Tracking plugin stores unix seconds (as a number); some stores write a date. */
export function shippedDate(raw: unknown): string | null {
  const value = (raw === null || raw === undefined ? '' : String(raw)).trim()
  if (!value) return null
  const date = /^\d{9,11}$/.test(value) ? new Date(Number(value) * 1000) : new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null
}

function addressLine(a: PromptAddress): string {
  const name = `${a.first_name || ''} ${a.last_name || ''}`.trim()
  const street = [a.address_1, a.address_2].filter(Boolean).join(' ')
  const place = [a.postcode, a.city].filter(Boolean).join(' ')
  return [name, street, place, a.country].filter(Boolean).join(', ')
}

function liveLine(status: ParcelStatus | null): string {
  if (!status) return 'Live status: unknown (the carrier did not answer)'
  if (status.delivered) return `Live status: delivered${status.deliveredAt ? ` at ${status.deliveredAt}` : ''}`
  const parts = [`Live status: not delivered yet${status.phase ? ` — ${status.phase}` : ''}`]
  if (status.lastEvent) parts.push(`latest scan "${status.lastEvent.text}" at ${status.lastEvent.at}`)
  if (status.expected) parts.push(`expected between ${status.expected.start} and ${status.expected.end}`)
  return parts.join('; ')
}

/** colisprive.com for https://www.colisprive.com/…: who the carrier is when the order has no name for it */
function linkSite(link: string): string {
  try { return new URL(link).hostname.replace(/^www\./, '') } catch { return '' }
}

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * `statuses` holds the live status per tracking number from a carrier we read directly (PostNL,
 * DHL); `pages` the text of the tracking page for other carriers. A number that is missing from
 * both was not checked (an older parcel); null means nothing usable came back.
 */
export function ordersPromptContext(
  orders: PromptOrder[],
  statuses: Record<string, ParcelStatus | null>,
  customerEmail: string | null,
  pages: Record<string, string | null> = {},
): string {
  const from = customerEmail?.trim() || ''
  const lines: string[] = []
  if (from) lines.push(`The customer writes from: ${from}`)
  if (!orders.length) {
    lines.push('No orders found in the web shop for this customer (searched by their e-mail address, phone number and the order numbers in the conversation).')
    return lines.join('\n')
  }

  for (const o of orders) {
    lines.push('')
    lines.push(`${o.number} · ordered ${o.dateCreated.slice(0, 10)} · status: ${o.statusLabel} (${o.status})`)
    lines.push(`  Products: ${o.items.map(i => `${i.quantity}× ${i.name}`).join('; ') || '-'}`)
    const ship = addressLine(o.shipping.address_1 ? o.shipping : o.billing)
    if (ship) lines.push(`  Ship to: ${ship}`)
    const email = o.billing.email?.trim()
    if (email) {
      const differs = from && !sameEmail(email, from) ? ' (differs from the address the customer writes from)' : ''
      lines.push(`  E-mail address in the order: ${email}${differs}`)
    }
    const tracking = normalizeTracking(o.tracking)
    if (!tracking.length) {
      lines.push('  No tracking code yet.')
      continue
    }
    for (const t of tracking) {
      const shipped = shippedDate(t.date_shipped)
      const parts = [`${t.tracking_provider || linkSite(t.tracking_link) || 'Carrier'} ${t.tracking_number}`]
      if (shipped) parts.push(`shipped ${shipped}`)
      if (t.tracking_link) parts.push(`link ${t.tracking_link}`)
      lines.push(`  Parcel: ${parts.join(', ')}`)
      if (t.tracking_number in statuses) {
        lines.push(`    ${liveLine(statuses[t.tracking_number])}`)
      } else if (t.tracking_number in pages) {
        const page = pages[t.tracking_number]
        lines.push(page
          ? `    Tracking page text (read just now): "${page}"`
          : '    Live status: unknown (the tracking page could not be read)')
      }
    }
  }
  return lines.join('\n')
}
