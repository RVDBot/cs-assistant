import { NextRequest } from 'next/server'
import { authenticationOptionsResponse } from '@/lib/passkeys'

// POST /api/auth/passkey/login-options — start logging in with a passkey
export async function POST(req: NextRequest) {
  return authenticationOptionsResponse(req)
}
