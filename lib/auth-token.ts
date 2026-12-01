// Ondertekende tokens voor de inlogcookies. Zonder imports, zodat de tests in
// tests/ dit bestand direct met `node --test` kunnen laden.

const DAY_MS = 24 * 60 * 60 * 1000

/** A session ends after this long without any use of the app. */
export const SESSION_MAX_AGE_MS = 30 * DAY_MS
/** While the app is used, the cookie is re-issued at most once per this interval. */
export const REFRESH_AFTER_MS = DAY_MS
/** Lifetime of a passkey challenge and of a fresh confirmation (step-up). */
export const SHORT_TTL_MS = 5 * 60 * 1000

export const AUTH_COOKIE = 'cs_auth'
export const STEPUP_COOKIE = 'cs_stepup'
export const CHALLENGE_COOKIE = 'cs_webauthn'

export type ShortLivedPurpose = 'register' | 'login' | 'stepup'

const encoder = new TextEncoder()

async function hmacKey(secret: string, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage])
}

async function sign(payload: string, secret: string): Promise<string> {
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), encoder.encode(payload))
  return `${payload}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`
}

/** Returns the signed payload when the signature is genuine, otherwise null. */
async function verify(token: string, secret: string): Promise<string | null> {
  try {
    const dot = token.lastIndexOf('.')
    if (dot === -1) return null
    const payload = token.slice(0, dot)
    const signature = Uint8Array.from(atob(token.slice(dot + 1)), c => c.charCodeAt(0))
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), signature, encoder.encode(payload))
    return ok ? payload : null
  } catch {
    return null
  }
}

/**
 * Session token. The version must match the current session version on the server;
 * raising that version ends every session at once ("log out everywhere").
 */
export async function signToken(secret: string, version: number, issuedAt: number = Date.now()): Promise<string> {
  return sign(`authenticated|${issuedAt}|${version}`, secret)
}

/** Returns issue time and version when the token is genuine and not expired, otherwise null. */
export async function readToken(token: string, secret: string, now: number = Date.now()): Promise<{ issuedAt: number; version: number } | null> {
  const payload = await verify(token, secret)
  if (!payload) return null
  const parts = payload.split('|')
  if (parts.length !== 3 || parts[0] !== 'authenticated') return null
  const issuedAt = Number(parts[1])
  const version = Number(parts[2])
  if (!Number.isInteger(issuedAt) || !Number.isInteger(version)) return null
  if (now - issuedAt > SESSION_MAX_AGE_MS) return null
  return { issuedAt, version }
}

export function needsRefresh(issuedAt: number, now: number = Date.now()): boolean {
  return now - issuedAt > REFRESH_AFTER_MS
}

/** A value bound to one purpose that expires after `ttlMs` (passkey challenge, step-up). */
export async function signShortLived(secret: string, purpose: ShortLivedPurpose, data: string, ttlMs: number, now: number = Date.now()): Promise<string> {
  return sign(`${purpose}|${now + ttlMs}|${data}`, secret)
}

export async function readShortLived(token: string, secret: string, purpose: ShortLivedPurpose, now: number = Date.now()): Promise<string | null> {
  const payload = await verify(token, secret)
  if (!payload) return null
  const first = payload.indexOf('|')
  const second = payload.indexOf('|', first + 1)
  if (first === -1 || second === -1) return null
  if (payload.slice(0, first) !== purpose) return null
  const expires = Number(payload.slice(first + 1, second))
  if (!Number.isFinite(expires) || now > expires) return null
  return payload.slice(second + 1)
}

export function authCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_MS / 1000,
  }
}

export function shortCookieOptions() {
  return { ...authCookieOptions(), maxAge: SHORT_TTL_MS / 1000 }
}
