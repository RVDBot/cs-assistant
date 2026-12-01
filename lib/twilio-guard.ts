// Checks around the Twilio webhooks. Without imports, so tests/ can load this file
// directly with `node --test`.

/**
 * Only media hosted by Twilio itself may be downloaded: the download sends the Twilio
 * account credentials along, so any other host would receive them.
 */
export function isTwilioMediaUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname === 'api.twilio.com' && u.port === '' && !u.username && !u.password
  } catch {
    return false
  }
}

/**
 * The public URL Twilio signed the request for, or null when no base URL is configured.
 * Null means the signature cannot be checked, so the webhook must refuse the request.
 */
export function webhookUrl(base: string, path: string): string | null {
  const trimmed = base.trim().replace(/\/+$/, '')
  if (!trimmed) return null
  return `${trimmed}${path}`
}

/** Alerts about refused webhooks go out at most once an hour. */
export function alertDue(lastAlertAt: number | null, now: number): boolean {
  return lastAlertAt === null || now - lastAlertAt >= 60 * 60 * 1000
}
