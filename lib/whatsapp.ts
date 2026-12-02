import { getDb } from './db'
import { sendWhatsAppMessage } from './twilio'
import { sendMetaMessage, sendMetaReaction, markMetaRead, sendMetaTyping, type StoredMedia } from './meta'
import { readMediaFile } from './media'
import { getPublicBaseUrl } from './public-url'
import { signMediaPath, mediaPath } from './media-signature'
import { getSecret } from './security'
import type { LogCategory } from './logger'

// Which WhatsApp provider the app uses: Twilio (until the switch) or Meta's own Cloud API.

export type WhatsAppProvider = 'twilio' | 'meta'

export function getProvider(): WhatsAppProvider {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = 'whatsapp_provider'").get() as { value: string } | undefined
  return row?.value === 'meta' ? 'meta' : 'twilio'
}

export function providerName(provider: WhatsAppProvider = getProvider()): string {
  return provider === 'meta' ? 'Meta' : 'Twilio'
}

export function providerLogCategory(provider: WhatsAppProvider = getProvider()): LogCategory {
  return provider === 'meta' ? 'whatsapp' : 'twilio'
}

/** Sends text and/or stored files to a customer; returns the provider's message id. */
export async function sendWhatsAppText(
  to: string, body: string, { media = [], replyTo }: { media?: StoredMedia[]; replyTo?: string | null } = {},
): Promise<string> {
  if (getProvider() === 'meta') {
    return sendMetaMessage(to, body, media, readMediaFile, replyTo)
  }
  // Twilio fetches the files itself, through signed temporary links without a login cookie
  const publicBase = getPublicBaseUrl()
  const mediaUrls = media.length && publicBase
    ? await Promise.all(media.map(async m =>
        `${publicBase.replace(/\/$/, '')}${mediaPath(m.id, m.name)}?type=${encodeURIComponent(m.contentType)}&${await signMediaPath(m.id, getSecret())}`))
    : undefined
  return sendWhatsAppMessage(to, body, mediaUrls)
}

function requireMeta(feature: string): void {
  if (getProvider() !== 'meta') throw new Error(`${feature} kan alleen via Meta`)
}

/** React to a customer's message (empty emoji takes the reaction back). Meta only. */
export async function sendReaction(to: string, messageId: string, emoji: string): Promise<string> {
  requireMeta('Reageren')
  return sendMetaReaction(to, messageId, emoji)
}

/** Blue ticks for the customer. Meta only. */
export async function markRead(messageId: string): Promise<void> {
  requireMeta('Gelezen markeren')
  await markMetaRead(messageId)
}

/** "typt…" for the customer, for up to 25 seconds. Meta only. */
export async function sendTyping(messageId: string): Promise<void> {
  requireMeta('Typ-indicator')
  await sendMetaTyping(messageId)
}
