// Fetches where a parcel is from PostNL or DHL (lib/tracking-status.ts reads the answer).
// Only the carrier that already has the parcel gets its barcode and postcode.
import { carrierOf, parsePostnl, parseDhl, postnlUrl, dhlUrl, type ParcelStatus } from './tracking-status'

const TIMEOUT_MS = 8000
const CACHE_MS = 10 * 60 * 1000
const cache = new Map<string, { at: number; status: ParcelStatus | null }>()

/** The parcel's status, or null when the carrier is unknown, does not answer or the answer is not understood. */
export async function fetchParcelStatus(
  tracking: { provider: string; number: string },
  address: { postcode: string; country: string },
): Promise<ParcelStatus | null> {
  const carrier = carrierOf(tracking.provider, tracking.number)
  if (!carrier || !tracking.number.trim()) return null
  const key = `${carrier}:${tracking.number.trim().toUpperCase()}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.status

  let status: ParcelStatus | null = null
  try {
    const url = carrier === 'postnl'
      ? postnlUrl(tracking.number, address.country || 'NL', address.postcode)
      : dhlUrl(tracking.number, address.postcode)
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    // DHL answers 404 with plain text for a barcode it does not know
    if (res.ok) {
      const json: unknown = await res.json().catch(() => null)
      status = carrier === 'postnl' ? parsePostnl(json, tracking.number) : parseDhl(json)
    }
  } catch {
    status = null
  }
  // Only a real answer is kept: a time-out is tried again next time
  if (status) cache.set(key, { at: Date.now(), status })
  if (cache.size > 500) cache.delete(cache.keys().next().value as string)
  return status
}
