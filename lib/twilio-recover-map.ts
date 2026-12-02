// Turns messages from the Twilio API into the fields the webhook receives, so missed
// messages go through exactly the same processing. Without imports, so tests/ can load
// this file directly with `node --test`.

/** How far back "Gemiste berichten ophalen" looks. */
export const RECOVER_WINDOW_MS = 48 * 60 * 60 * 1000

export interface TwilioApiMessage {
  sid: string
  from: string
  to: string
  body: string | null
  numMedia: string
  direction: string
  dateSent: Date | null
}

export interface TwilioApiMedia {
  contentType: string
  uri: string
}

/** '/2010-04-01/Accounts/…/Media/ME1.json' → the download URL Twilio sends in webhooks. */
export function mediaUrlFromUri(uri: string): string {
  return `https://api.twilio.com${uri.replace(/\.json$/, '')}`
}

export function webhookParamsFrom(message: TwilioApiMessage, media: TwilioApiMedia[]): Record<string, string> {
  const params: Record<string, string> = {
    From: message.from,
    To: message.to,
    Body: message.body || '',
    MessageSid: message.sid,
    NumMedia: String(media.length),
  }
  media.forEach((item, i) => {
    params[`MediaUrl${i}`] = mediaUrlFromUri(item.uri)
    params[`MediaContentType${i}`] = item.contentType
  })
  return params
}

/** 'YYYY-MM-DD HH:MM:SS' in UTC, the format SQLite's CURRENT_TIMESTAMP writes. */
export function sqliteTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

export function isRecoverable(message: TwilioApiMessage, now: number): boolean {
  if (message.direction !== 'inbound' || !message.dateSent) return false
  return new Date(message.dateSent).getTime() >= now - RECOVER_WINDOW_MS
}
