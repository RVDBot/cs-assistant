import { NextRequest, NextResponse } from 'next/server'
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server'
import type { RegistrationResponseJSON, AuthenticationResponseJSON } from '@simplewebauthn/server'
import { getSecret } from './security'
import { CHALLENGE_COOKIE, SHORT_TTL_MS, signShortLived, readShortLived, shortCookieOptions } from './auth-token'
import { getPublicBaseUrl } from './public-url'
import { listPasskeys, getPasskey, addPasskey, updatePasskeyUsage, getWebauthnUserId } from './auth-store'

// Passkey ceremonies (WebAuthn) for the single owner of the app. The challenge travels in
// a short-lived signed cookie, so nothing needs to be kept in memory between the steps.

const RP_NAME = 'CS Assistant'

/**
 * The domain passkeys belong to. In production the configured public URL, so a passkey
 * keeps working whatever proxy header arrives; locally the address in the browser.
 */
export function rpFromRequest(req: NextRequest): { rpID: string; origin: string } {
  const base = process.env.NODE_ENV === 'production' ? getPublicBaseUrl() : ''
  if (base) {
    try {
      const url = new URL(base)
      return { rpID: url.hostname, origin: url.origin }
    } catch {
      // An invalid base URL must not lock the owner out: fall back to the request
    }
  }
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || 'localhost'
  const hostname = host.split(':')[0]
  const proto = req.headers.get('x-forwarded-proto') || (hostname === 'localhost' ? 'http' : 'https')
  return { rpID: hostname, origin: `${proto}://${host}` }
}

/** "iPhone", "Mac", …: a first name for a new passkey, which the owner can change. */
export function deviceName(userAgent: string | null): string {
  const ua = userAgent || ''
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows'
  return 'Apparaat'
}

async function setChallenge(res: NextResponse, purpose: 'register' | 'login', challenge: string) {
  res.cookies.set(CHALLENGE_COOKIE, await signShortLived(getSecret(), purpose, challenge, SHORT_TTL_MS), shortCookieOptions())
}

async function takeChallenge(req: NextRequest, purpose: 'register' | 'login'): Promise<string | null> {
  const token = req.cookies.get(CHALLENGE_COOKIE)?.value
  return token ? readShortLived(token, getSecret(), purpose) : null
}

export function clearChallenge(res: NextResponse) {
  res.cookies.set(CHALLENGE_COOKIE, '', { path: '/', maxAge: 0 })
}

// --- Registration ---

export async function registrationOptionsResponse(req: NextRequest): Promise<NextResponse> {
  const { rpID } = rpFromRequest(req)
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userName: 'eigenaar',
    userDisplayName: 'CS Assistant',
    userID: getWebauthnUserId(),
    attestationType: 'none',
    excludeCredentials: listPasskeys().map(p => ({ id: p.id, transports: JSON.parse(p.transports) })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
  const res = NextResponse.json(options)
  await setChallenge(res, 'register', options.challenge)
  return res
}

/** Verifies and stores a new passkey. Returns its id, or null when it does not check out. */
export async function verifyAndStoreRegistration(req: NextRequest, response: RegistrationResponseJSON): Promise<string | null> {
  const expectedChallenge = await takeChallenge(req, 'register')
  if (!expectedChallenge) return null
  const { rpID, origin } = rpFromRequest(req)
  try {
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    })
    if (!result.verified) return null
    const { credential } = result.registrationInfo
    addPasskey({
      id: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports ?? response.response.transports ?? [],
      name: deviceName(req.headers.get('user-agent')),
    })
    return credential.id
  } catch {
    return null
  }
}

// --- Authentication (login and step-up) ---

export async function authenticationOptionsResponse(req: NextRequest): Promise<NextResponse> {
  const { rpID } = rpFromRequest(req)
  // No allowCredentials: the passkey is discoverable, the browser offers it itself
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' })
  const res = NextResponse.json(options)
  await setChallenge(res, 'login', options.challenge)
  return res
}

/** True when the response proves possession of one of our passkeys (with Face ID / Touch ID). */
export async function verifyAuthentication(req: NextRequest, response: AuthenticationResponseJSON): Promise<boolean> {
  const expectedChallenge = await takeChallenge(req, 'login')
  if (!expectedChallenge) return false
  const passkey = getPasskey(response.id)
  if (!passkey) return false
  const { rpID, origin } = rpFromRequest(req)
  try {
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(passkey.public_key),
        counter: passkey.counter,
        transports: JSON.parse(passkey.transports),
      },
    })
    if (!result.verified) return false
    updatePasskeyUsage(passkey.id, result.authenticationInfo.newCounter)
    return true
  } catch {
    return false
  }
}
