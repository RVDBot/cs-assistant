// Addresses and to-do's for MyParcel labels: splitting and checking an address, reading
// one from a WooCommerce order, recognising a shipping to-do and the customer's name in
// it. Without imports, so tests/ can load this file directly with `node --test`.

/** A delivery address as the team sees and edits it: one street line, like WooCommerce. */
export interface ShipAddress {
  name: string
  address_1: string
  postcode: string
  city: string
  country: string
}

export interface WooAddressLike {
  first_name?: string
  last_name?: string
  address_1?: string
  address_2?: string
  postcode?: string
  city?: string
  country?: string
}

/** MyParcel package_type per choice in the app (3 = letter, 2 = mailbox package, 6 = small package, 1 = package). */
export const PACKAGE_TYPES: Record<string, number> = {
  ongefrankeerd: 3,
  brievenbuspakje: 2,
  klein_pakket: 6,
  normaal_pakket: 1,
}

export const LABEL_TYPES: { id: string; label: string }[] = [
  { id: 'ongefrankeerd', label: 'Ongefrankeerd' },
  { id: 'brievenbuspakje', label: 'Brievenbuspakje' },
  { id: 'klein_pakket', label: 'Klein pakket' },
  { id: 'normaal_pakket', label: 'Normaal pakket' },
]

export function parseStreet(line: string): { street: string; number: string; number_suffix: string } {
  const trimmed = line.trim()
  const m = trimmed.match(/^(.*?)\s+(\d+)\s*[-/ ]?\s*([A-Za-z0-9]{0,6})$/)
  if (m && m[1].trim()) return { street: m[1].trim(), number: m[2], number_suffix: m[3] }
  return { street: trimmed, number: '', number_suffix: '' }
}

const SPLIT_COUNTRIES = new Set(['NL', 'BE'])

/** The recipient block MyParcel expects. NL and BE get street and number apart; elsewhere the whole line goes in street. */
export function toRecipient(a: ShipAddress): Record<string, string> {
  const cc = (a.country || 'NL').trim().toUpperCase()
  const postcode = a.postcode.trim()
  const r: Record<string, string> = {
    cc,
    person: a.name.trim().slice(0, 40),
    city: a.city.trim(),
    postal_code: cc === 'NL' ? postcode.replace(/\s/g, '').toUpperCase() : postcode,
  }
  if (SPLIT_COUNTRIES.has(cc)) {
    const { street, number, number_suffix } = parseStreet(a.address_1)
    r.street = street
    r.number = number
    if (number_suffix) {
      if (cc === 'BE') r.box_number = number_suffix.slice(0, 8)
      else r.number_suffix = number_suffix
    }
  } else {
    r.street = a.address_1.trim()
  }
  return r
}

/** What keeps this address from getting a label, in Dutch; null when it is complete. */
export function addressProblem(a: ShipAddress | null): string | null {
  if (!a) return 'Geen adres'
  if (!a.name.trim()) return 'Naam ontbreekt'
  if (!a.address_1.trim()) return 'Adres ontbreekt'
  const cc = a.country.trim().toUpperCase()
  if (!cc) return 'Land ontbreekt'
  if (!/^[A-Z]{2}$/.test(cc)) return 'Landcode klopt niet (bijv. NL)'
  if (!a.postcode.trim() && cc !== 'IE') return 'Postcode ontbreekt'
  if (cc === 'NL' && !/^\d{4}\s?[A-Za-z]{2}$/.test(a.postcode.trim())) return 'Postcode klopt niet'
  if (!a.city.trim()) return 'Plaats ontbreekt'
  if (SPLIT_COUNTRIES.has(cc) && !parseStreet(a.address_1).number) return 'Huisnummer ontbreekt'
  return null
}

const LIMITS: Record<keyof ShipAddress, number> = { name: 100, address_1: 200, postcode: 20, city: 100, country: 20 }

/** An address from a request body or the database: only the known fields, trimmed; null when there is nothing in it. */
export function cleanShipAddress(input: unknown): ShipAddress | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const src = input as Record<string, unknown>
  const out = {} as ShipAddress
  for (const key of Object.keys(LIMITS) as (keyof ShipAddress)[]) {
    const v = src[key]
    out[key] = typeof v === 'string' ? v.trim().slice(0, LIMITS[key]) : ''
  }
  out.country = out.country.toUpperCase()
  return Object.values(out).some(Boolean) ? out : null
}

export function parseShipAddress(raw: string | null): ShipAddress | null {
  if (!raw) return null
  try { return cleanShipAddress(JSON.parse(raw)) } catch { return null }
}

/** A WooCommerce address as a ShipAddress. Dutch checkouts often put the house number in address_2. */
export function addressFromOrder(o: WooAddressLike): ShipAddress {
  let line = (o.address_1 || '').trim()
  const extra = (o.address_2 || '').trim()
  if (extra && /^\d/.test(extra) && !parseStreet(line).number) line = `${line} ${extra}`.trim()
  return {
    name: `${o.first_name || ''} ${o.last_name || ''}`.trim(),
    address_1: line,
    postcode: (o.postcode || '').trim(),
    city: (o.city || '').trim(),
    country: (o.country || '').trim().toUpperCase(),
  }
}

/** The delivery address of the newest order (billing when it has no shipping address). */
export function newestOrderAddress(
  orders: { number: string; dateCreated: string; shipping?: WooAddressLike; billing?: WooAddressLike }[],
): { address: ShipAddress; orderNumber: string } | null {
  const newest = [...orders].sort((a, b) => (b.dateCreated || '').localeCompare(a.dateCreated || ''))[0]
  if (!newest) return null
  const source = newest.shipping?.address_1?.trim() ? newest.shipping : newest.billing
  if (!source?.address_1?.trim()) return null
  return { address: addressFromOrder(source), orderNumber: newest.number }
}

/** "Verstuur…", "…opsturen", "Stuur…", "Nasturen…", "…verzenden"; not "doorsturen" or "terugsturen". */
export function isShippingTitle(title: string): boolean {
  return /\b(?:ver|op|na|toe)?stu(?:ur|urt|ren)\b|\bverzend(?:en)?\b/i.test(title)
}

/** ship is NULL for to-do's from before shipping was stored: then the title decides. */
export function isShipTodo(t: { ship: number | null; title: string }): boolean {
  return t.ship === null || t.ship === undefined ? isShippingTitle(t.title) : t.ship === 1
}

function findWord(title: string, word: string): { start: number; end: number } | null {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(^|[^\\p{L}\\p{N}])(${escaped})(?=$|[^\\p{L}\\p{N}])`, 'iu').exec(title)
  if (!m) return null
  const start = m.index + m[1].length
  return { start, end: start + m[2].length }
}

/** Where the customer's full name, or else their first name, appears in the title. */
export function findNameInTitle(title: string, name: string | null): { start: number; end: number } | null {
  const n = (name || '').trim().replace(/\s+/g, ' ')
  if (!n || n.includes('@') || !/\p{L}/u.test(n)) return null
  const full = findWord(title, n)
  if (full) return full
  const first = n.split(' ')[0]
  return first.length >= 2 && first !== n ? findWord(title, first) : null
}

/** MyParcel A4 positions from the chosen spot on (1 top left … 4 bottom right). */
export function labelPositions(start: number): string {
  const s = Number.isInteger(start) && start >= 1 && start <= 4 ? start : 1
  return [1, 2, 3, 4].filter(p => p >= s).join(';')
}

/** POST /shipments answers ids as objects ({ id, reference_identifier }); older answers had plain numbers. */
export function shipmentIds(json: unknown): number[] {
  const ids = (json as { data?: { ids?: unknown[] } } | null)?.data?.ids
  if (!Array.isArray(ids)) return []
  return ids
    .map(v => (typeof v === 'number' ? v : (v as { id?: unknown } | null)?.id))
    .filter((v): v is number => typeof v === 'number' && Number.isInteger(v))
}

/** MyParcel prints the label description in a small box: keep it short. */
export const LABEL_TEXT_MAX = 45

export function labelText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').slice(0, LABEL_TEXT_MAX).trim()
}

/** What goes in the package, from a title like "Verstuur uncoated kabel naar Daphne Stinis" → "Uncoated kabel". */
export function productFromTitle(title: string): string {
  const product = title
    .trim()
    .replace(/(^|\s+)naar\s.*$/i, '')
    .replace(/^(?:(?:ver|op|na|toe)?stu(?:ur|urt|ren)|verzend(?:en)?)(?:\s+|$)/i, '')
    .replace(/\s+(?:ver|op|na|toe)?stu(?:ur|urt|ren)$|\s+verzend(?:en)?$/i, '')
    .trim()
  return labelText(product.charAt(0).toUpperCase() + product.slice(1))
}
