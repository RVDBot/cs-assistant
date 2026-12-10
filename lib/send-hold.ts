// A sent message waits a moment on the server before it really goes out, so it can still be
// taken back (WhatsApp and mail cannot recall a message once sent). Kept free of imports so
// `node --test` can run it.

export const HOLD_SECONDS = 20

/** When a message sent now really goes out (ISO, so it compares as text). */
export function holdUntil(now: Date): string {
  return new Date(now.getTime() + HOLD_SECONDS * 1000).toISOString()
}

/** How long a held message can still be taken back; 0 when its time is up. */
export function holdLeftMs(sendAfter: string | null | undefined, now: number): number {
  const t = sendAfter ? Date.parse(sendAfter) : NaN
  return Number.isFinite(t) ? Math.max(0, t - now) : 0
}

/**
 * The text for the customer is the Dutch text itself, for a customer of another language: the
 * translation went wrong. A link or an emoji reads the same in every language, so only a text of
 * a few words counts.
 */
export function looksUntranslated(dutch: string, customerText: string, language: string): boolean {
  if (!language || language === 'nl') return false
  const a = dutch.trim().replace(/\s+/g, ' ')
  if (a !== customerText.trim().replace(/\s+/g, ' ')) return false
  const words = a.split(' ').filter(w => /\p{L}{2,}/u.test(w) && !/^https?:/i.test(w))
  return words.length >= 3
}
