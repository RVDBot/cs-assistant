// Which email addresses "Bestellingen" searches WooCommerce for. Kept free of imports so
// `node --test` can run it.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * The conversation's own address first (for a conversation that started by mail, the
 * sender: it is not in the message text), then the addresses mentioned in the messages.
 * Lowercased, each address once.
 */
export function lookupEmails(customerEmail: string | null, mentioned: string[]): string[] {
  const all = [customerEmail, ...mentioned]
    .map(e => (e || '').trim().toLowerCase())
    .filter(e => EMAIL.test(e))
  return [...new Set(all)]
}
