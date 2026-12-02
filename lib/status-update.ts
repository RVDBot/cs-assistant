import { getDb } from './db'
import { log, type LogCategory } from './logger'
import { nextStatus } from './message-status'

/**
 * A delivery status from the provider for one of our messages: only moves forward, a failure
 * after "sent" is kept with its error code. False when the message is unknown or nothing changed.
 */
export function applyStatusUpdate(messageId: string, status: string, errorCode: string | null, category: LogCategory): boolean {
  const db = getDb()
  const current = db.prepare('SELECT status FROM messages WHERE twilio_sid = ?').get(messageId) as { status: string } | undefined
  if (!current) return false
  const next = nextStatus(current.status, status)
  if (!next) return false
  db.prepare('UPDATE messages SET status = ?, status_at = CURRENT_TIMESTAMP, status_error = ? WHERE twilio_sid = ?')
    .run(next, errorCode, messageId)
  log(errorCode ? 'error' : 'info', category, `Berichtstatus bijgewerkt: ${next}`, { sid: messageId, prev: current.status, errorCode: errorCode || undefined })
  return true
}
