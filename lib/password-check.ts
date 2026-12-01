import { NextRequest, NextResponse } from 'next/server'
import { getDb } from './db'
import { verifyPassword, hashPassword } from './security'
import { checkAttempts, clientIp } from './auth-limits'
import { getStoredPassword, recordAuthFailure, recentAuthFailures } from './auth-store'

/** A 429 response when this visitor (or everyone) has failed too often, otherwise null. */
export function attemptLimitResponse(req: NextRequest): NextResponse | null {
  const check = checkAttempts(recentAuthFailures(), clientIp(req.headers), Date.now())
  if (check.allowed) return null
  const minutes = Math.ceil(check.retryAfterMs / 60000)
  return NextResponse.json(
    { error: `Te veel mislukte pogingen. Probeer het over ${minutes} ${minutes === 1 ? 'minuut' : 'minuten'} opnieuw.` },
    { status: 429, headers: { 'Retry-After': String(Math.ceil(check.retryAfterMs / 1000)) } },
  )
}

export function recordFailure(req: NextRequest) {
  recordAuthFailure(clientIp(req.headers))
}

/** Checks the app password; a legacy plaintext password is hashed on first success. */
export function passwordMatches(password: string): boolean {
  const stored = getStoredPassword()
  if (!stored || !verifyPassword(password || '', stored)) return false
  if (!stored.includes(':')) {
    getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run('app_password', hashPassword(password))
  }
  return true
}
