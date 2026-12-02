import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signMediaPath, verifyMediaSignature, MEDIA_LINK_TTL_MS } from '../lib/media-signature.ts'
import { mediaIdFromPath, mediaPath } from '../lib/media-signature.ts'

const secret = 's'
const now = Date.parse('2026-12-01T12:00:00Z')
const parse = (q: string) => new URLSearchParams(q)

test('a signed media link is valid for the same file within 24 hours', async () => {
  const q = parse(await signMediaPath('123-abc.jpg', secret, now))
  assert.equal(await verifyMediaSignature('123-abc.jpg', q.get('exp'), q.get('sig'), secret, now + MEDIA_LINK_TTL_MS - 1), true)
  assert.equal(MEDIA_LINK_TTL_MS, 24 * 60 * 60 * 1000)
})

test('a signed link does not open another file, after expiry, with a changed expiry, or another secret', async () => {
  const q = parse(await signMediaPath('123-abc.jpg', secret, now))
  const exp = q.get('exp'), sig = q.get('sig')
  assert.equal(await verifyMediaSignature('999-other.jpg', exp, sig, secret, now), false)
  assert.equal(await verifyMediaSignature('123-abc.jpg', exp, sig, secret, now + MEDIA_LINK_TTL_MS + 1), false)
  assert.equal(await verifyMediaSignature('123-abc.jpg', String(Number(exp) + 1000), sig, secret, now), false)
  assert.equal(await verifyMediaSignature('123-abc.jpg', exp, sig, 'other', now), false)
  assert.equal(await verifyMediaSignature('123-abc.jpg', null, sig, secret, now), false)
  assert.equal(await verifyMediaSignature('123-abc.jpg', exp, null, secret, now), false)
  assert.equal(await verifyMediaSignature('123-abc.jpg', exp, 'AAAA', secret, now), false)
})

test('the media id is the first path segment; a file name after it is only cosmetic', () => {
  assert.equal(mediaIdFromPath('/api/media/abc.pdf'), 'abc.pdf')
  assert.equal(mediaIdFromPath('/api/media/abc.pdf/Factuur-1.pdf'), 'abc.pdf')
  assert.equal(mediaIdFromPath('/api/media/'), null)
})

test('a media path carries an optional readable file name', () => {
  assert.equal(mediaPath('abc.pdf'), '/api/media/abc.pdf')
  assert.equal(mediaPath('abc.pdf', 'Factuur 1.pdf'), '/api/media/abc.pdf/Factuur%201.pdf')
})
