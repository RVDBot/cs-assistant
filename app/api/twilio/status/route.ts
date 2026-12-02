import { NextRequest, NextResponse } from 'next/server'
import { log } from '@/lib/logger'
import { validateTwilioSignature } from '@/lib/security'
import { twilioSignedUrls } from '@/lib/twilio-webhook'
import { applyStatusUpdate } from '@/lib/status-update'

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

  applyStatusUpdate(messageSid, status, params.ErrorCode || null, 'twilio')

  return new NextResponse(null, { status: 204 })
}
