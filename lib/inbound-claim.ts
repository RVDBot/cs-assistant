// Messages being processed right now, by provider message id. Processing waits on the AI
// (language, translation) before the row is stored, so a second delivery of the same message
// in that window would pass the "already stored?" check too and store it twice. The app runs
// as one Node process, so this in-memory set closes that window. Without imports, so tests/
// can load this file directly with `node --test`.

const inFlight = new Set<string>()

/** True when this call may process the message; false when another call already is. */
export function claimMessage(id: string): boolean {
  if (!id) return true
  if (inFlight.has(id)) return false
  inFlight.add(id)
  return true
}

export function releaseMessage(id: string): void {
  if (id) inFlight.delete(id)
}
