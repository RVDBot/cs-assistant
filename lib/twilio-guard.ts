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

/**
 * The URL as Twilio actually requested it (behind the proxy: X-Forwarded-Proto/-Host),
 * the way Twilio's own SDK checks signatures. It covers a webhook set in Twilio with a
 * query string or another hostname, and with http:// (signed before the redirect to
 * https). The path is always the route's own, so a signature for another endpoint never fits.
 */
export function receivedUrls(received: { proto: string; host: string; search: string }, path: string): string[] {
  const host = received.host.trim()
  if (!host) return []
  const proto = received.proto.split(',')[0].trim() === 'http' ? 'http' : 'https'
  const urls = [`${proto}://${host}${path}${received.search}`]
  if (proto === 'https') urls.push(`http://${host}${path}${received.search}`)
  return urls
}

/** Alerts about refused webhooks go out at most once an hour. */
export function alertDue(lastAlertAt: number | null, now: number): boolean {
  return lastAlertAt === null || now - lastAlertAt >= 60 * 60 * 1000
}

const USUAL_TYPES = new Set(['text', 'image', 'video', 'audio', 'document'])

/**
 * A WhatsApp request the app would otherwise drop or not recognise (no text and no media,
 * or a type like a reaction): worth logging in full, to see what Twilio sends.
 */
export function unusualInbound(params: Record<string, string>): boolean {
  const empty = !params.Body && !(parseInt(params.NumMedia || '0', 10) > 0)
  return empty || (!!params.MessageType && !USUAL_TYPES.has(params.MessageType))
}

/** A copy of the request for the log, with long values cut short. */
export function paramsSnapshot(params: Record<string, string>, max = 300): Record<string, string> {
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v.length > max ? `${v.slice(0, max)}…` : v]))
}
