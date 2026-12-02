import { NextRequest, NextResponse } from 'next/server'
import { hasSession, unauthorized } from '@/lib/session'
import { log } from '@/lib/logger'
import { recoverMissedInbound } from '@/lib/twilio-recover'

// "Gemiste berichten ophalen": inbound WhatsApp messages Twilio has but the app doesn't
export async function POST(req: NextRequest) {
  if (!(await hasSession(req))) return unauthorized()
  try {
    return NextResponse.json(await recoverMissedInbound())
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    log('error', 'twilio', 'Gemiste berichten ophalen mislukt', { error: message })
    return NextResponse.json({ error: `Ophalen bij Twilio mislukt: ${message}` }, { status: 502 })
  }
}
