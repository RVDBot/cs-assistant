import { NextRequest, NextResponse } from 'next/server'
import { hasSession, unauthorized } from '@/lib/session'
import { testMetaConnection } from '@/lib/meta'

// "Test verbinding": the saved Meta settings against Meta's API
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  try {
    return NextResponse.json(await testMetaConnection())
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
