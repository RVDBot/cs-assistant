import { NextRequest, NextResponse } from 'next/server'
import { hasSession, unauthorized } from '@/lib/session'
import { log } from '@/lib/logger'
import { subscribeMetaApp, testMetaConnection } from '@/lib/meta'

// "App koppelen": subscribe our Meta app to the account, then show the connection test again
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  try {
    await subscribeMetaApp()
    log('info', 'whatsapp', 'Meta-app gekoppeld aan het WhatsApp-account')
    return NextResponse.json(await testMetaConnection())
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
