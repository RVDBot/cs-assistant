import { NextRequest, NextResponse } from 'next/server'
import { verifyAuthentication, clearChallenge } from '@/lib/passkeys'
import { issueSession } from '@/lib/session'

// POST /api/auth/passkey/login-verify — finish logging in with a passkey
export async function POST(req: NextRequest) {
  const { response } = await req.json().catch(() => ({}))
  if (!response || !(await verifyAuthentication(req, response))) {
    const res = NextResponse.json({ error: 'Inloggen met passkey mislukt' }, { status: 401 })
    clearChallenge(res)
    return res
  }
  const res = NextResponse.json({ ok: true })
  clearChallenge(res)
  await issueSession(res)
  return res
}
