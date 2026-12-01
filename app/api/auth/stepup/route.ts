import { NextRequest, NextResponse } from 'next/server'
import type { AuthenticationResponseJSON } from '@simplewebauthn/server'
import { countPasskeys } from '@/lib/auth-store'
import { authenticationOptionsResponse, verifyAuthentication, clearChallenge } from '@/lib/passkeys'
import { attemptLimitResponse, recordFailure, passwordMatches } from '@/lib/password-check'
import { hasSession, grantStepUp, unauthorized } from '@/lib/session'

// POST /api/auth/stepup — confirm it is really you, just before a sensitive change.
// With passkeys: { action: 'options' } then { response }. Without: { password }.
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  const body = await req.json().catch(() => ({})) as { action?: string; response?: unknown; password?: string }
  const passkeys = countPasskeys() > 0

  if (passkeys) {
    if (body.action === 'options') return authenticationOptionsResponse(req)
    const ok = !!body.response && await verifyAuthentication(req, body.response as AuthenticationResponseJSON)
    const res = ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Bevestigen met passkey mislukt' }, { status: 401 })
    clearChallenge(res)
    if (ok) await grantStepUp(res)
    return res
  }

  const limited = attemptLimitResponse(req)
  if (limited) return limited
  if (!passwordMatches(body.password || '')) {
    recordFailure(req)
    return NextResponse.json({ error: 'Ongeldig wachtwoord' }, { status: 401 })
  }
  const res = NextResponse.json({ ok: true })
  await grantStepUp(res)
  return res
}
