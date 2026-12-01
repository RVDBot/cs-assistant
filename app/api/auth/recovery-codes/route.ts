import { NextRequest, NextResponse } from 'next/server'
import { replaceRecoveryCodes } from '@/lib/auth-store'
import { generateRecoveryCodes, hashRecoveryCode } from '@/lib/recovery-codes'
import { hasSession, hasStepUp, unauthorized, stepUpRequired, revokeAllAndKeepThisDevice } from '@/lib/session'

// POST /api/auth/recovery-codes — replace all recovery codes; the new ones are shown once
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  if (!(await hasStepUp(req))) return stepUpRequired()
  const codes = generateRecoveryCodes()
  replaceRecoveryCodes(codes.map(hashRecoveryCode))
  const res = NextResponse.json({ ok: true, recoveryCodes: codes })
  await revokeAllAndKeepThisDevice(res)
  return res
}
