import { NextRequest, NextResponse } from 'next/server'
import { setPassword } from '@/lib/auth-store'
import { hasSession, hasStepUp, unauthorized, stepUpRequired, revokeAllAndKeepThisDevice } from '@/lib/session'

// POST /api/auth/password — change the app password
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  if (!(await hasStepUp(req))) return stepUpRequired()
  const { password } = await req.json().catch(() => ({})) as { password?: string }
  if (!password || password.length < 8) {
    return NextResponse.json({ error: 'Kies een wachtwoord van minstens 8 tekens' }, { status: 400 })
  }
  setPassword(password)
  const res = NextResponse.json({ ok: true })
  await revokeAllAndKeepThisDevice(res)
  return res
}
