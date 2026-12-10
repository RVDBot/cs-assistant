// What a WhatsApp template variable can stand for, and its value for one customer: taken from
// their newest order, so the team does not have to type it over. Also the rules for a template's
// quick-reply button. Kept free of imports so `node --test` can run it.

export type DataPoint = 'first_name' | 'order_number' | 'tracking_link'

export const DATA_POINTS: { value: DataPoint; label: string; example: string }[] = [
  { value: 'first_name', label: 'Voornaam', example: 'Sanne' },
  { value: 'order_number', label: 'Bestelnummer', example: 'COM12345' },
  { value: 'tracking_link', label: 'Track & trace-link', example: 'https://jouw.postnl.nl/track-and-trace/3SABCD1234567-NL-1234AB' },
]

export function isDataPoint(value: unknown): value is DataPoint {
  return DATA_POINTS.some(d => d.value === value)
}

export interface FieldOrder {
  number: string
  dateCreated: string
  billing: { first_name?: string }
  shipping?: { first_name?: string }
  tracking: { tracking_number: string; tracking_link: string }[]
}

/** 'sanne' and 'SANNE' become 'Sanne'; a name with its own capitals ('McKenzie') stays as it is. */
export function firstNameFrom(raw: string): string {
  const name = raw.trim().replace(/\s+/g, ' ')
  if (!name || (name !== name.toLowerCase() && name !== name.toUpperCase())) return name
  return name.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep, letter) => sep + letter.toUpperCase())
}

const time = (o: FieldOrder) => {
  const t = new Date(o.dateCreated).getTime()
  return Number.isFinite(t) ? t : 0
}

/**
 * The value of each variable that stands for a data point, from the newest order (all from the
 * same order, so the link belongs to the order number), with a note on where it came from. A
 * variable without a data point gets an empty value and no note; a value that could not be found
 * is empty with a note saying so.
 */
export function fillDataPoints(
  variables: { key: string; source?: DataPoint | null }[],
  orders: FieldOrder[],
  conversationName: string | null,
): { values: Record<string, string>; notes: Record<string, string> } {
  const newest = [...orders].sort((a, b) => time(b) - time(a))[0]
  const values: Record<string, string> = {}
  const notes: Record<string, string> = {}
  const noOrder = 'Geen bestelling gevonden, vul zelf in'
  for (const v of variables) {
    values[v.key] = ''
    if (v.source === 'first_name') {
      const fromOrder = firstNameFrom(newest?.billing.first_name || newest?.shipping?.first_name || '')
      // A conversation name can be a phone number (no name known): not a first name
      const word = (conversationName || '').trim().split(/\s+/)[0] || ''
      const fromName = /\d/.test(word) ? '' : firstNameFrom(word)
      if (fromOrder) { values[v.key] = fromOrder; notes[v.key] = `Uit bestelling ${newest!.number}` }
      else if (fromName) { values[v.key] = fromName; notes[v.key] = 'Uit de naam in het gesprek' }
      else notes[v.key] = 'Geen voornaam gevonden, vul zelf in'
    } else if (v.source === 'order_number') {
      if (newest) { values[v.key] = newest.number; notes[v.key] = `Nieuwste bestelling: ${newest.number} van ${newest.dateCreated.slice(0, 10)}` }
      else notes[v.key] = noOrder
    } else if (v.source === 'tracking_link') {
      // A later shipment is added last
      const link = [...(newest?.tracking || [])].reverse().find(t => t.tracking_link.trim())?.tracking_link.trim()
      if (link) { values[v.key] = link; notes[v.key] = `Uit bestelling ${newest!.number}` }
      else notes[v.key] = newest ? `Geen track & trace bij ${newest.number}, vul zelf in` : noOrder
    }
  }
  return { values, notes }
}

/** Meta's rules for a quick-reply button text. Null when fine. */
export function checkButtonText(text: string): string | null {
  const t = text.trim()
  if (!t) return 'De knoptekst is leeg'
  if (/[\r\n]/.test(t)) return 'De knoptekst moet op één regel'
  if (/\{\{\d+\}\}/.test(t)) return 'Een knop mag geen variabele hebben'
  if (t.length > 25) return `De knoptekst mag hoogstens 25 tekens hebben (nu ${t.length})`
  return null
}
