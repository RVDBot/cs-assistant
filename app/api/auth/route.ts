import { NextRequest, NextResponse } from 'next/server'
import { AUTH_COOKIE, STEPUP_COOKIE } from '@/lib/auth-token'
import { getStoredPassword, countPasskeys, consumeRecoveryCode } from '@/lib/auth-store'
import { hashRecoveryCode } from '@/lib/recovery-codes'
import { attemptLimitResponse, recordFailure, passwordMatches } from '@/lib/password-check'
import { issueSession, revokeAllAndKeepThisDevice } from '@/lib/session'

// GET /api/auth — what the login page should offer
export async function GET() {
  return NextResponse.json({
    passwordRequired: !!getStoredPassword(),
    passkeysEnabled: countPasskeys() > 0,
    // Which commit runs, to confirm a deploy from outside (the repository is public anyway)
    version: process.env.NEXT_PUBLIC_GIT_SHA || 'dev',
  })
}

// POST /api/auth — log in with the password; once passkeys exist only together with a recovery code
export async function POST(req: NextRequest) {
  const limited = attemptLimitResponse(req)
  if (limited) return limited

  const { password, recoveryCode } = await req.json().catch(() => ({})) as { password?: string; recoveryCode?: string }

  // Fail closed: without a configured password nobody gets in
  if (!getStoredPassword()) {
    return NextResponse.json(
      { error: 'Geen wachtwoord ingesteld. Stel een wachtwoord in via APP_PASSWORD environment variable.' },
      { status: 403 },
    )
  }

  const passkeys = countPasskeys() > 0
  // The password alone is not enough any more; answer before checking it, so this route
  // does not reveal whether a guessed password is right
  if (passkeys && !recoveryCode) {
    return NextResponse.json({ error: 'Log in met je passkey' }, { status: 403 })
  }

  if (!passwordMatches(password || '')) {
    recordFailure(req)
    return NextResponse.json({ error: passkeys ? 'Wachtwoord of herstelcode klopt niet' : 'Ongeldig wachtwoord' }, { status: 401 })
  }

  const res = NextResponse.json({ ok: true, recovered: passkeys })
  if (passkeys) {
    if (!consumeRecoveryCode(hashRecoveryCode(recoveryCode || ''))) {
      recordFailure(req)
      return NextResponse.json({ error: 'Wachtwoord of herstelcode klopt niet' }, { status: 401 })
    }
    // A recovery code was needed: whoever had a session before is logged out
    await revokeAllAndKeepThisDevice(res)
  } else {
    await issueSession(res)
  }
  return res
}

// DELETE /api/auth — log out on this device (push notifications keep coming)
export async function DELETE() {
  const res = NextResponse.json({ ok: true })
  res.cookies.set(AUTH_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 })
  res.cookies.set(STEPUP_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 })
  return res
}
