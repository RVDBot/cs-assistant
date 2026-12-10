// Delivery status of outgoing messages (Twilio status callbacks) and how it shows in the chat.
// Without imports, so tests/ can load this file directly with `node --test`.

const PROGRESS: Record<string, number> = { accepted: 1, scheduled: 1, queued: 2, sending: 3, sent: 4, delivered: 5, read: 6 }
const FAILED = new Set(['failed', 'undelivered'])

/**
 * The status to store when Twilio reports `incoming`, or null to keep `current`.
 * Statuses only move forward; a failure after "sent" is kept (WhatsApp reports it after
 * "sent"), but never overrides a delivered or read message.
 */
export function nextStatus(current: string, incoming: string): string | null {
  const cur = PROGRESS[current] ?? 0
  if (FAILED.has(incoming)) {
    return cur >= PROGRESS.delivered || FAILED.has(current) ? null : incoming
  }
  const next = PROGRESS[incoming]
  if (next === undefined) return null
  return next > cur || (FAILED.has(current) && next >= PROGRESS.delivered) ? incoming : null
}

export type StatusKind = 'held' | 'pending' | 'sent' | 'delivered' | 'read' | 'failed' | 'notSent'

export function statusInfo(status: string, channel: string): { label: string; kind: StatusKind } {
  // Still within its 20 seconds: it can be taken back
  if (status === 'held') return { label: 'Nog niet verstuurd', kind: 'held' }
  if (status === 'demo') return { label: 'Niet verstuurd', kind: 'notSent' }
  if (FAILED.has(status)) return { label: 'Niet bezorgd', kind: 'failed' }
  if (status === 'sending') return { label: 'Wordt verstuurd', kind: 'pending' }
  if (channel === 'email') return { label: 'Verstuurd', kind: 'sent' }
  if (status === 'read') return { label: 'Gelezen', kind: 'read' }
  if (status === 'delivered') return { label: 'Bezorgd', kind: 'delivered' }
  if ((PROGRESS[status] ?? 99) < PROGRESS.sent) return { label: 'Wordt verstuurd', kind: 'pending' }
  return { label: 'Verstuurd', kind: 'sent' }
}

const ERRORS: Record<string, string> = {
  '63016': 'buiten het 24-uursvenster, stuur een template',
  '63003': 'dit nummer is niet bereikbaar op WhatsApp',
  '63024': 'ongeldige ontvanger',
  '63049': 'Meta heeft dit marketingbericht niet bezorgd',
  '63018': 'te veel berichten tegelijk, probeer het later opnieuw',
  '30003': 'telefoon van de klant onbereikbaar',
  '30005': 'onbekend nummer',
  '30006': 'vaste lijn of onbereikbare provider',
  '30008': 'onbekende fout bij de provider',
  // Meta Cloud API
  '131047': 'buiten het 24-uursvenster, stuur een template',
  '131026': 'kon niet bezorgd worden (geen WhatsApp of oude app)',
  '131049': 'Meta heeft dit marketingbericht niet bezorgd',
  '131051': 'dit berichttype wordt niet ondersteund',
  '131052': 'bijlage downloaden mislukt',
  '131053': 'bijlage uploaden mislukt',
  '131056': 'te veel berichten naar deze klant, probeer het later opnieuw',
  '130429': 'te veel berichten tegelijk, probeer het later opnieuw',
}

/** Why WhatsApp did not deliver, from Twilio's ErrorCode. */
export function statusErrorText(code: string | null | undefined): string {
  if (!code) return ''
  return ERRORS[code] || `foutcode ${code}`
}

/** The provider's error code in a send error ("… (code 131047)"), to show the reason. */
export function errorCodeFrom(message: string): string | null {
  return message.match(/\(code (\d+)/)?.[1] ?? null
}
