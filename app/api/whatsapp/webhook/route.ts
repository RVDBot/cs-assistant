import { NextRequest, NextResponse } from 'next/server'
import { log } from '@/lib/logger'
import { getMetaConfig, downloadMetaMedia } from '@/lib/meta'
import { verifyMetaSignature, parseMetaWebhook, isNoiseMessage, type MetaEvent } from '@/lib/meta-format'
import { getProvider } from '@/lib/whatsapp'
import { processInboundMessage, applyReaction } from '@/lib/inbound-whatsapp'
import { applyStatusUpdate } from '@/lib/status-update'
import { applyTemplateStatus } from '@/lib/meta-templates'
import { sqliteTimestamp } from '@/lib/twilio-recover-map'
import { alertDue } from '@/lib/twilio-guard'
import { sendPushToAllDevices } from '@/lib/push'

// Webhook for WhatsApp via Meta's Cloud API: the handshake (GET) and the signed events (POST).

let lastRefusedAlertAt: number | null = null

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams
  const { verifyToken } = getMetaConfig()
  const challenge = p.get('hub.challenge')
  if (p.get('hub.mode') === 'subscribe' && verifyToken && p.get('hub.verify_token') === verifyToken && challenge) {
    log('info', 'whatsapp', 'Meta-webhook gekoppeld')
    return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }
  log('error', 'whatsapp', 'Meta-webhook koppelen geweigerd: verify token klopt niet')
  return new NextResponse('Forbidden', { status: 403 })
}

export async function POST(req: NextRequest) {
  const raw = await req.text()
  const { appSecret } = getMetaConfig()
  if (!(await verifyMetaSignature(raw, req.headers.get('x-hub-signature-256'), appSecret))) {
    log('error', 'whatsapp', appSecret ? 'Meta-melding met ongeldige handtekening geweigerd' : 'Meta-melding geweigerd: geen app secret ingesteld')
    // Customers would wait unnoticed once Meta is the provider
    if (getProvider() === 'meta' && alertDue(lastRefusedAlertAt, Date.now())) {
      lastRefusedAlertAt = Date.now()
      sendPushToAllDevices({
        title: 'WhatsApp-berichten worden geweigerd',
        body: 'Meta-meldingen komen niet door de controle. Controleer het app secret in Instellingen → WhatsApp.',
        url: '/', tag: 'webhook-refused',
      }).catch(() => {})
    }
    return new NextResponse('Unauthorized', { status: 401 })
  }

  let events: MetaEvent[]
  try {
    events = parseMetaWebhook(JSON.parse(raw))
  } catch {
    return new NextResponse('Bad Request', { status: 400 })
  }

  // Before the switch: only show that Meta's events arrive, Twilio still handles everything
  if (getProvider() !== 'meta') {
    const counts = events.reduce<Record<string, number>>((acc, e) => ({ ...acc, [e.kind]: (acc[e.kind] || 0) + 1 }), {})
    log('info', 'whatsapp', 'Meta-melding ontvangen (genegeerd: WhatsApp loopt nog via Twilio)', counts)
    return NextResponse.json({ ok: true })
  }

  for (const event of events) {
    try {
      await handle(event)
    } catch (e) {
      log('error', 'whatsapp', `Meta-melding verwerken mislukt (${event.kind})`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  // Always 200 after a valid signature: Meta retries otherwise, for up to 7 days
  return NextResponse.json({ ok: true })
}

async function handle(event: MetaEvent): Promise<void> {
  switch (event.kind) {
    case 'message': {
      const m = event.message
      if (m.notice) log('info', 'whatsapp', `Niet-ondersteund WhatsApp-bericht (${m.unsupportedType || m.type})`, { id: m.id })
      // An album's photos arrive as separate messages; its notice, a pin or keep-in-chat add nothing
      if (isNoiseMessage(m)) return
      // A retry that arrives late keeps the real send time
      const sentAtMs = m.timestamp * 1000
      const late = sentAtMs > 0 && Date.now() - sentAtMs > 5 * 60 * 1000
      const result = await processInboundMessage({
        from: m.from,
        ...(m.userId ? { userId: m.userId } : {}),
        ...(m.profileName ? { profileName: m.profileName } : {}),
        body: m.text,
        messageId: m.id,
        media: m.media ? [{ contentType: m.media.mimeType.split(';')[0].trim(), filename: m.media.filename, download: () => downloadMetaMedia(m.media!.id) }] : [],
        replyTo: m.replyTo,
        ...(late ? { sentAt: sqliteTimestamp(new Date(sentAtMs)) } : {}),
        ...(m.notice ? { notice: true } : {}),
      })
      // Shows why Meta sent it again: seconds after sending (a retry comes late, a double subscription at once)
      if (result === 'duplicate') {
        log('info', 'whatsapp', 'Dubbele Meta-melding genegeerd', { id: m.id, secondsAfterSend: sentAtMs > 0 ? Math.round((Date.now() - sentAtMs) / 1000) : null })
      }
      return
    }
    case 'reaction':
      applyReaction(event.targetId, event.emoji)
      return
    case 'status':
      applyStatusUpdate(event.id, event.status, event.errorCode, 'whatsapp')
      return
    case 'template':
      applyTemplateStatus(event.templateId, event.name, event.language, event.event, event.reason)
      return
  }
}
