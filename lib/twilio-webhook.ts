import { NextRequest } from 'next/server'
import { webhookUrls, receivedUrls } from './twilio-guard'
import { getPublicBaseUrlCandidates } from './public-url'

/**
 * Every URL a genuine Twilio request to this route may be signed for: the configured
 * base URLs plus the URL as it arrived. The signature itself (HMAC with the auth token)
 * is what proves the request comes from Twilio.
 */
export function twilioSignedUrls(req: NextRequest, path: string): string[] {
  const received = {
    proto: req.headers.get('x-forwarded-proto') || 'https',
    host: req.headers.get('x-forwarded-host') || req.headers.get('host') || '',
    search: req.nextUrl.search,
  }
  const urls = [...webhookUrls(getPublicBaseUrlCandidates(), path), ...receivedUrls(received, path)]
  return urls.filter((url, i) => urls.indexOf(url) === i)
}
