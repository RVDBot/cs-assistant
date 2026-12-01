import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signToken, readToken, needsRefresh, SESSION_MAX_AGE_MS, signShortLived, readShortLived, SHORT_TTL_MS } from '../lib/auth-token.ts'

const secret = 'test-secret'
const DAY = 24 * 60 * 60 * 1000
const now = Date.parse('2026-11-08T10:00:00Z')

async function hmac(payload: string, key: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(payload))
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
}

test('a fresh token is valid, carries its version, and does not need a refresh yet', async () => {
  const token = await signToken(secret, 3, now)
  assert.deepEqual(await readToken(token, secret, now + 1000), { issuedAt: now, version: 3 })
  assert.equal(needsRefresh(now, now + 1000), false)
})

test('a token used again after a day is refreshed, so the session slides along', () => {
  assert.equal(needsRefresh(now, now + DAY + 1), true)
})

test('a token older than the session lifetime, or signed with another secret, is rejected', async () => {
  const token = await signToken(secret, 1, now)
  assert.equal(await readToken(token, secret, now + SESSION_MAX_AGE_MS + 1), null)
  assert.equal(await readToken(token, 'other-secret', now + 1000), null)
  assert.equal(await readToken('garbage', secret, now), null)
})

test('a genuine token in the old format without a version is rejected, so everyone logs in once after the update', async () => {
  const payload = `authenticated|${now}`
  const old = `${payload}.${await hmac(payload, secret)}`
  assert.equal(await readToken(old, secret, now + 1000), null)
})

test('changing the version inside a token breaks its signature', async () => {
  const token = await signToken(secret, 1, now)
  const forged = token.replace(`|${now}|1.`, `|${now}|2.`)
  assert.notEqual(forged, token)
  assert.equal(await readToken(forged, secret, now + 1000), null)
})

test('the session lasts 30 days without use', () => {
  assert.equal(SESSION_MAX_AGE_MS, 30 * DAY)
})

test('a short-lived value comes back for the same purpose within five minutes', async () => {
  const t = await signShortLived(secret, 'stepup', '7', SHORT_TTL_MS, now)
  assert.equal(await readShortLived(t, secret, 'stepup', now + SHORT_TTL_MS - 1), '7')
  assert.equal(SHORT_TTL_MS, 5 * 60 * 1000)
})

test('a short-lived value is refused for another purpose, after expiry, or with another secret', async () => {
  const t = await signShortLived(secret, 'login', 'challenge|with|bars', SHORT_TTL_MS, now)
  assert.equal(await readShortLived(t, secret, 'login', now + 1), 'challenge|with|bars')
  assert.equal(await readShortLived(t, secret, 'register', now + 1), null)
  assert.equal(await readShortLived(t, secret, 'login', now + SHORT_TTL_MS + 1), null)
  assert.equal(await readShortLived(t, 'other-secret', 'login', now + 1), null)
  assert.equal(await readShortLived('nonsense', secret, 'login', now), null)
})
