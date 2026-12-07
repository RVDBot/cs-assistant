// Helpers for searching the conversation list. Kept free of imports so `node --test` can run it.

/** For SQL `LIKE ? ESCAPE '\'`: % and _ in what the team typed are plain characters. */
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, c => `\\${c}`)
}

/** The words around the first match, on one line, with … where text was cut off. */
export function snippetAround(text: string, q: string, radius = 40): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const at = flat.toLowerCase().indexOf(q.trim().toLowerCase())
  if (at < 0) return flat.slice(0, radius * 2)
  const start = Math.max(0, at - radius)
  const end = Math.min(flat.length, at + q.trim().length + radius)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`
}

/**
 * `COM2613099`, `com-2613099`, `COM 2613099` or only the digits → the shop's order number; anything
 * else null. Only digits: 5 to 8, not starting with 0, so a phone number is not sent to the shop.
 */
export function orderNumberQuery(q: string): string | null {
  const value = q.trim()
  const withPrefix = value.match(/^com[\s-]?(\d{5,})$/i)
  if (withPrefix) return `COM${withPrefix[1]}`
  return /^[1-9]\d{4,7}$/.test(value) ? `COM${value}` : null
}

/** Same phone number: the last nine digits are equal (+31 6…, 06…, 0031 6… all match). */
export function phoneMatches(a: string | null, b: string | null): boolean {
  const da = (a || '').replace(/\D/g, '')
  const db = (b || '').replace(/\D/g, '')
  if (da.length < 9 || db.length < 9) return false
  return da.slice(-9) === db.slice(-9)
}
