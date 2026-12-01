import { NextRequest } from 'next/server'
import { registrationOptionsResponse } from '@/lib/passkeys'
import { hasSession, hasStepUp, unauthorized, stepUpRequired } from '@/lib/session'

// POST /api/auth/passkeys/register-options — start adding a passkey
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  if (!(await hasStepUp(req))) return stepUpRequired()
  return registrationOptionsResponse(req)
}
