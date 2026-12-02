// Ondertekende, tijdelijke links naar mediabestanden, zodat Twilio een bestand kan
// ophalen zonder inlogcookie. Zonder imports, zodat de tests in tests/ dit bestand
// direct met `node --test` kunnen laden (ook geschikt voor de middleware).

/** Twilio fetches media within minutes; a day leaves room for retries. */
export const MEDIA_LINK_TTL_MS = 24 * 60 * 60 * 1000

const encoder = new TextEncoder()

async function key(secret: string, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage])
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0))
}

/** Query string `exp=<ms>&sig=<base64url>` that opens `/api/media/<id>` without a session. */
export async function signMediaPath(id: string, secret: string, now: number = Date.now()): Promise<string> {
  const exp = now + MEDIA_LINK_TTL_MS
  const sig = await crypto.subtle.sign('HMAC', await key(secret, 'sign'), encoder.encode(`media|${id}|${exp}`))
  return `exp=${exp}&sig=${toBase64Url(new Uint8Array(sig))}`
}

export async function verifyMediaSignature(id: string, exp: string | null, sig: string | null, secret: string, now: number = Date.now()): Promise<boolean> {
  if (!exp || !sig || !/^\d+$/.test(exp)) return false
  if (now > Number(exp)) return false
  try {
    return await crypto.subtle.verify('HMAC', await key(secret, 'verify'), fromBase64Url(sig), encoder.encode(`media|${id}|${exp}`))
  } catch {
    return false
  }
}

const MEDIA_PREFIX = '/api/media/'

/** The media id in '/api/media/<id>' or '/api/media/<id>/<file name>'. */
export function mediaIdFromPath(pathname: string): string | null {
  if (!pathname.startsWith(MEDIA_PREFIX)) return null
  const segment = pathname.slice(MEDIA_PREFIX.length).split('/')[0]
  if (!segment) return null
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/** '/api/media/<id>', with a readable file name after it when given (shown by WhatsApp). */
export function mediaPath(id: string, name?: string): string {
  return `${MEDIA_PREFIX}${encodeURIComponent(id)}${name ? `/${encodeURIComponent(name)}` : ''}`
}
