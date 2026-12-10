import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HOLD_SECONDS, holdUntil, holdLeftMs, looksUntranslated } from '../lib/send-hold.ts'

test('a message is held 20 seconds before it goes out', () => {
  assert.equal(HOLD_SECONDS, 20)
  const now = new Date('2026-12-10T16:56:00.000Z')
  assert.equal(holdUntil(now), '2026-12-10T16:56:20.000Z')
})

test('the time left to take a message back', () => {
  const now = Date.parse('2026-12-10T16:56:05.000Z')
  assert.equal(holdLeftMs('2026-12-10T16:56:20.000Z', now), 15000)
  assert.equal(holdLeftMs('2026-12-10T16:56:00.000Z', now), 0)
  assert.equal(holdLeftMs(null, now), 0)
  assert.equal(holdLeftMs('garbage', now), 0)
})

test('the same Dutch text as the customer text, for a customer of another language', () => {
  const dutch = 'Je bestelling is opnieuw verzonden. Hier kun je het pakket volgen.'
  assert.equal(looksUntranslated(dutch, dutch, 'fr'), true)
  assert.equal(looksUntranslated(dutch, `  ${dutch}\n`, 'fr'), true)
  // Translated, or a Dutch customer
  assert.equal(looksUntranslated(dutch, 'Ta commande a été renvoyée.', 'fr'), false)
  assert.equal(looksUntranslated(dutch, dutch, 'nl'), false)
  // A link or a thumbs-up reads the same in every language
  assert.equal(looksUntranslated('https://www.laposte.fr/x', 'https://www.laposte.fr/x', 'fr'), false)
  assert.equal(looksUntranslated('👍', '👍', 'de'), false)
})
