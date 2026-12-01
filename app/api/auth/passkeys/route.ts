import { NextRequest, NextResponse } from 'next/server'
import { listPasskeys, countUnusedRecoveryCodes } from '@/lib/auth-store'
import { hasSession, unauthorized } from '@/lib/session'

// GET /api/auth/passkeys — everything the Security settings show
export async function GET(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  const passkeys = listPasskeys().map(p => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at }))
  return NextResponse.json({ passkeys, recoveryCodesLeft: countUnusedRecoveryCodes() })
}
