import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { log } from '@/lib/logger'
import { validateTwilioSignature } from '@/lib/security'
import { twilioSignedUrls } from '@/lib/twilio-webhook'
import { nextStatus } from '@/lib/message-status'

export async function POST(req: NextRequest) {
  const body = await req.text()
  const params = Object.fromEntries(new URLSearchParams(body))

  // C3 fix: validate Twilio webhook signature
  const signature = req.headers.get('x-twilio-signature') || ''
  // Fail closed: only a request signed by Twilio for one of our own URLs gets in
  const signedUrls = twilioSignedUrls(req, '/api/twilio/status')
  if (!signedUrls.some(url => validateTwilioSignature(url, params, signature))) {
    log('error', 'twilio', 'Ongeldige status webhook signature', { ip: req.headers.get('x-forwarded-for'), checked: signedUrls })
    return new NextResponse('Forbidden', { status: 403 })
  }

  const messageSid: string = params.MessageSid || ''
  const status: string = (params.MessageStatus || '').toLowerCase()

  if (!messageSid || !status) {
    return new NextResponse('Bad Request', { status: 400 })
  }

  const db = getDb()

  // Only advance status, never go backwards; a failure after "sent" is kept
  const current = db.prepare('SELECT status FROM messages WHERE twilio_sid = ?').get(messageSid) as
    { status: string } | undefined

  if (current) {
    const next = nextStatus(current.status, status)
    if (next) {
      const errorCode = params.ErrorCode || null
      db.prepare('UPDATE messages SET status = ?, status_at = CURRENT_TIMESTAMP, status_error = ? WHERE twilio_sid = ?')
        .run(next, errorCode, messageSid)
      log(errorCode ? 'error' : 'info', 'twilio', `Berichtstatus bijgewerkt: ${next}`, { sid: messageSid, prev: current.status, errorCode: errorCode || undefined })
    }
  }

  return new NextResponse(null, { status: 204 })
}
