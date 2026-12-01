import { NextRequest, NextResponse } from 'next/server'
import { hasSession, unauthorized, revokeAllAndKeepThisDevice } from '@/lib/session'

// POST /api/auth/logout-all — end every other session; push notifications keep coming
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  const res = NextResponse.json({ ok: true })
  await revokeAllAndKeepThisDevice(res)
  return res
}
