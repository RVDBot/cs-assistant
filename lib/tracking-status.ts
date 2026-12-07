// Where a parcel is, read from the same public data the carrier's own tracking page loads
// (no account or key). These addresses are not an official API, so everything here is
// defensive: an answer that does not look as expected means "status unknown" (null).
// Kept free of imports so `node --test` can run it.

export type Carrier = 'postnl' | 'dhl'

export interface ParcelStatus {
  delivered: boolean
  /** When it was delivered (as the carrier wrote it), or null */
  deliveredAt: string | null
  /** The carrier's summary: PostNL in Dutch ("Pakket is gesorteerd"), DHL a category ("IN DELIVERY") */
  phase: string
  /** The newest scan */
  lastEvent: { at: string; text: string } | null
  /** The expected delivery window, when the carrier gives one */
  expected: { start: string; end: string } | null
}

/** The carrier from the provider name in the order; without a known name, from the barcode's shape. */
export function carrierOf(provider: string, barcode: string): Carrier | null {
  const name = provider.toLowerCase().replace(/[\s_-]+/g, '')
  if (name.includes('postnl')) return 'postnl'
  if (name.includes('dhl')) return 'dhl'
  const code = barcode.trim().toUpperCase()
  if (/^3S[A-Z0-9]{8,}$/.test(code)) return 'postnl'
  if (/^(JVGL|JJD)[A-Z0-9]{8,}$/.test(code)) return 'dhl'
  return null
}

const compact = (s: string) => s.replace(/\s+/g, '').toUpperCase()

export function postnlUrl(barcode: string, country: string, postcode: string): string {
  const key = `${compact(barcode)}-${compact(country)}-${compact(postcode)}`
  return `https://tracking.postnl.nl/track-and-trace/api/trackAndTrace/${encodeURIComponent(key)}?language=nl`
}

export function dhlUrl(barcode: string, postcode: string): string {
  const key = postcode.trim() ? `${compact(barcode)}+${compact(postcode)}` : compact(barcode)
  return `https://api-gw.dhlparcel.nl/track-trace?key=${encodeURIComponent(key)}`
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

function window(start: unknown, end: unknown): ParcelStatus['expected'] {
  return str(start) && str(end) ? { start: str(start), end: str(end) } : null
}

/** PostNL: `colli[barcode]`; observations are newest first. */
export function parsePostnl(json: unknown, barcode: string): ParcelStatus | null {
  if (!isObj(json) || !isObj(json.colli)) return null
  const colli = json.colli
  const keys = Object.keys(colli)
  const key = keys.find(k => compact(k) === compact(barcode)) ?? (keys.length === 1 ? keys[0] : undefined)
  const collo = key === undefined ? undefined : colli[key]
  if (!isObj(collo)) return null

  const observations = Array.isArray(collo.observations) ? collo.observations.filter(isObj) : []
  const newest = observations[0]
  const phase = isObj(collo.statusPhase) ? str(collo.statusPhase.message) : ''
  const lastEvent = newest && str(newest.observationDate)
    ? { at: str(newest.observationDate), text: str(newest.description) }
    : null
  if (!phase && !lastEvent && collo.isDelivered !== true) return null

  const delivered = collo.isDelivered === true
  return {
    delivered,
    deliveredAt: delivered ? str(collo.deliveryDate) || lastEvent?.at || null : null,
    phase,
    lastEvent,
    expected: !delivered && isObj(collo.eta) ? window(collo.eta.start, collo.eta.end) : null,
  }
}

/** DHL Parcel: an array of shipments; events are oldest first. */
export function parseDhl(json: unknown): ParcelStatus | null {
  if (!Array.isArray(json) || !isObj(json[0])) return null
  const shipment = json[0]
  const events = Array.isArray(shipment.events) ? shipment.events.filter(isObj) : []
  const deliveredAt = str(shipment.deliveredAt) || null
  if (!events.length && !deliveredAt) return null

  const newest = events[events.length - 1]
  const planned = [...events].reverse().map(e => str(e.plannedDeliveryTimeframe)).find(Boolean)
  const [start, end] = planned ? planned.split('/') : []
  return {
    delivered: !!deliveredAt,
    deliveredAt,
    phase: newest ? str(newest.category) : 'DELIVERED',
    lastEvent: newest && str(newest.timestamp) ? { at: str(newest.timestamp), text: str(newest.status) } : null,
    expected: deliveredAt ? null : window(start, end),
  }
}
