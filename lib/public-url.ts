import { getDb } from './db'

/** The app's public base URL: the `base_url` setting, otherwise the BASE_URL env variable. */
export function getPublicBaseUrl(): string {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = 'base_url'").get() as { value: string } | undefined
  return (row?.value || process.env.BASE_URL || '').trim()
}

/** Both configured base URLs (setting first, then env), for checking Twilio signatures. */
export function getPublicBaseUrlCandidates(): string[] {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = 'base_url'").get() as { value: string } | undefined
  return [row?.value || '', process.env.BASE_URL || '']
}
