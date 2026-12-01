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
 * The public URLs Twilio may have signed the request for: one per configured base URL
 * (App URL setting, BASE_URL), without duplicates. Empty means no base URL is configured,
 * so the signature cannot be checked and the webhook must refuse the request.
 */
export function webhookUrls(bases: string[], path: string): string[] {
  const urls: string[] = []
  for (const base of bases) {
    const trimmed = (base || '').trim().replace(/\/+$/, '')
    if (trimmed && !urls.includes(`${trimmed}${path}`)) urls.push(`${trimmed}${path}`)
  }
  return urls
}

/** Alerts about refused webhooks go out at most once an hour. */
export function alertDue(lastAlertAt: number | null, now: number): boolean {
  return lastAlertAt === null || now - lastAlertAt >= 60 * 60 * 1000
}
