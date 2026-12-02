// Welke instellingen een verse bevestiging (step-up) vragen. Zonder imports, zodat de
// tests in tests/ dit bestand direct met `node --test` kunnen laden.

/**
 * Settings that decide where secrets go or which domain passkeys belong to. A stolen
 * session could otherwise point the WooCommerce URL at its own server (the stored key and
 * secret travel along) or break every passkey and the Twilio check via the base URL.
 */
export const STEPUP_SETTINGS = [
  'base_url', 'wc_store_url',
  // Which provider sends WhatsApp, and Meta's credentials: messages and secrets go there
  'whatsapp_provider', 'meta_access_token', 'meta_app_secret', 'meta_phone_number_id', 'meta_waba_id',
] as const

const MASK = '••••••••'

export function needsStepUp(current: Record<string, string>, incoming: Record<string, unknown>): boolean {
  return STEPUP_SETTINGS.some(key => {
    const next = incoming[key]
    if (next === undefined || next === MASK) return false
    return String(next).trim() !== (current[key] ?? '').trim()
  })
}

/** An absolute http(s) address, or empty to clear it. */
export function isValidBaseUrl(value: string): boolean {
  const v = value.trim()
  if (!v) return true
  try {
    const u = new URL(v)
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname
  } catch {
    return false
  }
}
