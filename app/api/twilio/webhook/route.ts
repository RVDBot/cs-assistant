import { NextRequest, NextResponse } from 'next/server'
import { log } from '@/lib/logger'
import { validateTwilioSignature } from '@/lib/security'
import { alertDue, unusualInbound, paramsSnapshot } from '@/lib/twilio-guard'
import { twilioSignedUrls } from '@/lib/twilio-webhook'
import { processInboundMessage, twilioToInbound, applyReaction } from '@/lib/inbound-whatsapp'
import { sendPushToAllDevices } from '@/lib/push'
import { getProvider } from '@/lib/whatsapp'

let lastRefusedAlertAt: number | null = null

/** Tells the team's devices that WhatsApp messages are refused, at most once an hour. */
function alertRefused(body: string) {
  if (!alertDue(lastRefusedAlertAt, Date.now())) return
  lastRefusedAlertAt = Date.now()
  sendPushToAllDevices({ title: 'WhatsApp-berichten worden geweigerd', body, url: '/', tag: 'webhook-refused' }).catch(() => {})
}

const TWIML_EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'

export async function POST(req: NextRequest) {
  const body = await req.text()
  const params = Object.fromEntries(new URLSearchParams(body))

  // C3 fix: validate Twilio webhook signature
  const signature = req.headers.get('x-twilio-signature') || ''
  // Fail closed: only a request signed by Twilio for one of our own URLs gets in
  const signedUrls = twilioSignedUrls(req, '/api/twilio/webhook')
  if (!signedUrls.some(url => validateTwilioSignature(url, params, signature))) {
    log('error', 'twilio', 'Ongeldige webhook signature', {
      ip: req.headers.get('x-forwarded-for'),
      from: params.From || null,
      checked: signedUrls,
      // Shape of the request only (no values): shows the cause when the URL is not it
      hasSignature: !!signature,
      contentType: req.headers.get('content-type'),
      fields: Object.keys(params).sort(),
    })
    console.error('[twilio] Ongeldige webhook signature, gecontroleerd tegen', signedUrls.join(', '))
    // A webhook URL in Twilio that doesn't match looks exactly like this; customers would wait unnoticed
    alertRefused('Een WhatsApp-bericht kwam niet door de controle. Bekijk de Logs en de webhook-URL in Twilio.')
    return new NextResponse('Forbidden', { status: 403 })
  }

  // After the switch Meta delivers every message itself; Twilio may still forward them while it is
  // a partner, and processing both would show each message twice
  if (getProvider() === 'meta') {
    log('info', 'twilio', 'Twilio-bericht genegeerd: WhatsApp loopt via Meta', { sid: params.MessageSid || null })
    return new NextResponse(TWIML_EMPTY, { headers: { 'Content-Type': 'text/xml' } })
  }

  // Requests the app can't place yet (unknown types): keep their full shape in the log
  if (unusualInbound(params)) {
    log('info', 'twilio', `Ongewoon WhatsApp-verzoek${params.MessageType ? ` (${params.MessageType})` : ''}`, paramsSnapshot(params))
  }

  const event = twilioToInbound(params)
  if (event.kind === 'invalid') {
    return new NextResponse('Bad Request', { status: 400 })
  }
  if (event.kind === 'reaction') {
    applyReaction(event.targetId, event.emoji)
  } else {
    await processInboundMessage(event.message)
  }
  return new NextResponse(TWIML_EMPTY, { headers: { 'Content-Type': 'text/xml' } })
}
