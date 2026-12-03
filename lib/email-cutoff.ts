// Bepaalt welke mails de poller mag verwerken. Bewust zonder imports,
// zodat de tests in tests/ dit bestand direct met `node --test` kunnen laden.

function parseDbTime(value: string): Date {
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(value)) return new Date(value)
  return new Date(value.replace(' ', 'T') + 'Z')
}

/**
 * Keeps only messages that arrived on or after `pollSince` (SQLite UTC timestamp),
 * so an old unread backlog in a mailbox is not imported as new conversations.
 * Messages without an arrival date are kept: dropping mail silently is worse.
 */
export function selectNewUids(
  messages: Array<{ uid: number; internalDate?: Date | string }>,
  pollSince: string | null | undefined,
): number[] {
  if (!pollSince) return messages.map(m => m.uid)
  const cutoff = parseDbTime(pollSince).getTime()
  return messages
    .filter(m => {
      if (!m.internalDate) return true
      const arrived = new Date(m.internalDate).getTime()
      return Number.isNaN(arrived) || arrived >= cutoff
    })
    .map(m => m.uid)
}

/**
 * Which UIDs to fetch regardless of the read flag. Mail dragged into the polled mailbox (a
 * Proton label) is usually already read, so the poller also tracks the highest UID it has
 * seen. `lastUid` is what to store after this poll (null: leave as is). The first poll, or a
 * rebuilt mailbox (other UIDVALIDITY), only notes the position: its history is not imported.
 */
export function uidPlan(
  stored: { lastUid: number | null; uidValidity: string | null },
  box: { uidValidity: string; uidNext: number },
): { fetchAfter: number | null; lastUid: number | null } {
  if (!Number.isInteger(box.uidNext) || box.uidNext < 1) return { fetchAfter: null, lastUid: null }
  const top = box.uidNext - 1
  if (stored.lastUid == null || stored.uidValidity !== box.uidValidity) return { fetchAfter: null, lastUid: top }
  if (top > stored.lastUid) return { fetchAfter: stored.lastUid, lastUid: top }
  return { fetchAfter: null, lastUid: stored.lastUid }
}

/** An IMAP range "n:*" also returns the newest message when nothing is above n. */
export function pickNewUids(uids: number[], after: number): number[] {
  return uids.filter(u => u > after)
}

export function mergeUids(...lists: number[][]): number[] {
  return [...new Set(lists.flat())].sort((a, b) => a - b)
}

/**
 * Converts a mail's Date (header or arrival) to a SQLite UTC timestamp, so a message
 * shows when it was sent rather than when it was fetched. Missing, invalid or
 * future dates (wrong sender clock) fall back to `now`.
 */
export function mailDateToDb(date: Date | string | undefined, now: Date = new Date()): string {
  const d = date ? new Date(date) : null
  const t = d && !Number.isNaN(d.getTime()) && d.getTime() <= now.getTime() + 5 * 60_000 ? d : now
  return t.toISOString().slice(0, 19).replace('T', ' ')
}
