import { getDb } from './db'
import { log } from './logger'
import { getProvider, sendReaction, markRead, sendTyping } from './whatsapp'

// Meta-only actions from the chat: blue ticks, "typt…", and reacting to a customer's message.

/** The newest customer message that Meta knows (wamid); Twilio messages can't be marked. */
function latestInboundWamid(conversationId: number): string | null {
  const row = getDb().prepare(`
    SELECT twilio_sid FROM messages
    WHERE conversation_id = ? AND direction = 'inbound' AND channel = 'whatsapp' AND twilio_sid LIKE 'wamid.%'
    ORDER BY sent_at DESC, id DESC LIMIT 1
  `).get(conversationId) as { twilio_sid: string } | undefined
  return row?.twilio_sid ?? null
}

/** Blue ticks for the customer, once per newest message. True when Meta was told. */
export async function markConversationRead(conversationId: number): Promise<boolean> {
  if (getProvider() !== 'meta') return false
  const db = getDb()
  const wamid = latestInboundWamid(conversationId)
  if (!wamid) return false
  const conv = db.prepare('SELECT wa_read_message_id FROM conversations WHERE id = ?').get(conversationId) as { wa_read_message_id: string | null } | undefined
  if (!conv || conv.wa_read_message_id === wamid) return false
  // Remember first: a refresh every few seconds must not send it twice
  db.prepare('UPDATE conversations SET wa_read_message_id = ? WHERE id = ?').run(wamid, conversationId)
  try {
    await markRead(wamid)
    return true
  } catch (e) {
    log('error', 'whatsapp', 'Gelezen markeren mislukt', { error: e instanceof Error ? e.message : String(e) }, conversationId)
    return false
  }
}

/** "typt…" for the customer (also marks their messages as read). */
export async function typingInConversation(conversationId: number): Promise<boolean> {
  if (getProvider() !== 'meta') return false
  const wamid = latestInboundWamid(conversationId)
  if (!wamid) return false
  try {
    await sendTyping(wamid)
    getDb().prepare('UPDATE conversations SET wa_read_message_id = ? WHERE id = ?').run(wamid, conversationId)
    return true
  } catch {
    return false
  }
}

/** React to a customer's WhatsApp message; an empty emoji takes the reaction back. */
export async function reactToMessage(messageId: number, emoji: string): Promise<void> {
  const db = getDb()
  const msg = db.prepare(`
    SELECT m.id, m.twilio_sid, m.conversation_id, c.customer_phone FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = ? AND m.direction = 'inbound' AND m.channel = 'whatsapp'
  `).get(messageId) as { id: number; twilio_sid: string | null; conversation_id: number; customer_phone: string | null } | undefined
  if (!msg?.twilio_sid?.startsWith('wamid.') || !msg.customer_phone) throw new Error('Op dit bericht kun je niet reageren')
  await sendReaction(msg.customer_phone, msg.twilio_sid, emoji)
  db.prepare('UPDATE messages SET reactions = ? WHERE id = ?').run(JSON.stringify(emoji ? [emoji] : []), msg.id)
  log('info', 'whatsapp', emoji ? `Gereageerd met ${emoji}` : 'Reactie ingetrokken', undefined, msg.conversation_id)
}
