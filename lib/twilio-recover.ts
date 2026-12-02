import { getDb } from './db'
import { log } from './logger'
import { getTwilioClient } from './twilio'
import { processInboundMessage, twilioToInbound } from './inbound-whatsapp'
import { RECOVER_WINDOW_MS, isRecoverable, sqliteTimestamp, webhookParamsFrom, type TwilioApiMessage } from './twilio-recover-map'

/**
 * Fetches the inbound WhatsApp messages of the last 48 hours from Twilio and processes the
 * ones the app doesn't have (a refused or failed webhook). Oldest first, each once.
 */
export async function recoverMissedInbound(
  now = Date.now(),
  twilio?: Awaited<ReturnType<typeof getTwilioClient>>,
): Promise<{ checked: number; stored: number }> {
  const { client, whatsappNumber } = twilio ?? await getTwilioClient()
  const listed = await client.messages.list({ to: whatsappNumber, dateSentAfter: new Date(now - RECOVER_WINDOW_MS), limit: 1000 })

  const candidates: TwilioApiMessage[] = listed
    .map(m => ({
      sid: m.sid, from: m.from || '', to: m.to || '', body: m.body, numMedia: m.numMedia || '0',
      direction: String(m.direction), dateSent: m.dateSent ? new Date(m.dateSent) : null,
    }))
    .filter(m => isRecoverable(m, now))
    .sort((a, b) => a.dateSent!.getTime() - b.dateSent!.getTime())

  const known = getDb().prepare('SELECT 1 FROM messages WHERE twilio_sid = ?')
  const missing = candidates.filter(m => !known.get(m.sid))

  let stored = 0
  for (const m of missing) {
    const media = Number(m.numMedia) > 0
      ? (await client.messages(m.sid).media.list()).map(item => ({ contentType: item.contentType, uri: item.uri }))
      : []
    const event = twilioToInbound(webhookParamsFrom(m, media))
    if (event.kind !== 'message') continue
    const result = await processInboundMessage({ ...event.message, sentAt: sqliteTimestamp(m.dateSent!) }, { notify: false })
    if (result === 'stored') stored++
  }

  log('info', 'twilio', `Gemiste berichten opgehaald: ${stored}`, { checked: candidates.length, missing: missing.length })
  return { checked: candidates.length, stored }
}
