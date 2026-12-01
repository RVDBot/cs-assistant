import { NextRequest, NextResponse } from 'next/server'
import { getSecret } from './security'
import {
  AUTH_COOKIE, STEPUP_COOKIE, SHORT_TTL_MS,
  readToken, signToken, signShortLived, readShortLived, authCookieOptions, shortCookieOptions,
} from './auth-token'
import { getSessionVersion, bumpSessionVersion } from './auth-store'

// Helpers for the auth routes under /api/auth, which the middleware lets through: they
// check the session (and a fresh confirmation, "step-up") themselves.

export async function hasSession(req: NextRequest): Promise<boolean> {
  const token = req.cookies.get(AUTH_COOKIE)?.value
  const session = token ? await readToken(token, getSecret()) : null
  return !!session && session.version === getSessionVersion()
}

/** A confirmation (passkey or password) within the last five minutes, for this session version. */
export async function hasStepUp(req: NextRequest): Promise<boolean> {
  const token = req.cookies.get(STEPUP_COOKIE)?.value
  if (!token) return false
  const data = await readShortLived(token, getSecret(), 'stepup')
  return data === String(getSessionVersion())
}

export async function issueSession(res: NextResponse): Promise<void> {
  res.cookies.set(AUTH_COOKIE, await signToken(getSecret(), getSessionVersion()), authCookieOptions())
}

export async function grantStepUp(res: NextResponse): Promise<void> {
  res.cookies.set(STEPUP_COOKIE, await signShortLived(getSecret(), 'stepup', String(getSessionVersion()), SHORT_TTL_MS), shortCookieOptions())
}

/** Ends every other session; this device gets a new cookie and stays logged in. */
export async function revokeAllAndKeepThisDevice(res: NextResponse): Promise<void> {
  bumpSessionVersion()
  await issueSession(res)
  res.cookies.set(STEPUP_COOKIE, '', { path: '/', maxAge: 0 })
}

export function unauthorized() {
  return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
}

export function stepUpRequired() {
  return NextResponse.json({ error: 'stepup_required' }, { status: 403 })
}
