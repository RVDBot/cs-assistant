import { NextRequest, NextResponse } from 'next/server'
import { verifyAndStoreRegistration, clearChallenge } from '@/lib/passkeys'
import { countUnusedRecoveryCodes, replaceRecoveryCodes } from '@/lib/auth-store'
import { generateRecoveryCodes, hashRecoveryCode } from '@/lib/recovery-codes'
import { hasSession, hasStepUp, unauthorized, stepUpRequired, revokeAllAndKeepThisDevice } from '@/lib/session'

// POST /api/auth/passkeys/register-verify — finish adding a passkey. When no unused
// recovery codes exist (first passkey), a fresh set is returned once.
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  if (!(await hasStepUp(req))) return stepUpRequired()
  const { response } = await req.json().catch(() => ({}))
  const id = response ? await verifyAndStoreRegistration(req, response) : null
  if (!id) {
    const res = NextResponse.json({ error: 'Passkey toevoegen mislukt' }, { status: 400 })
    clearChallenge(res)
    return res
  }
  let recoveryCodes: string[] | undefined
  if (countUnusedRecoveryCodes() === 0) {
    recoveryCodes = generateRecoveryCodes()
    replaceRecoveryCodes(recoveryCodes.map(hashRecoveryCode))
  }
  const res = NextResponse.json({ ok: true, recoveryCodes })
  clearChallenge(res)
  await revokeAllAndKeepThisDevice(res)
  return res
}
