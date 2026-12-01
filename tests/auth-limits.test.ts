import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkAttempts, clientIp } from '../lib/auth-limits.ts'

const MIN = 60 * 1000
const now = Date.parse('2026-12-01T12:00:00Z')
const fails = (ip: string, n: number, minutesAgo = 1) => Array.from({ length: n }, () => ({ ip, at: now - minutesAgo * MIN }))

test('five failures from one address within 15 minutes block that address only', () => {
  const failures = fails('1.1.1.1', 5)
  const a = checkAttempts(failures, '1.1.1.1', now)
  assert.equal(a.allowed, false)
  assert.equal(a.allowed === false && a.reason, 'ip')
  assert.deepEqual(checkAttempts(failures, '2.2.2.2', now), { allowed: true })
})

test('four failures are still allowed', () => {
  assert.deepEqual(checkAttempts(fails('1.1.1.1', 4), '1.1.1.1', now), { allowed: true })
})

test('failures older than 15 minutes no longer count against the address', () => {
  assert.deepEqual(checkAttempts(fails('1.1.1.1', 5, 16), '1.1.1.1', now), { allowed: true })
})

test('twenty failures from many addresses in an hour close the password route for everyone, for at most an hour', () => {
  const failures = Array.from({ length: 20 }, (_, i) => ({ ip: `10.0.0.${i}`, at: now - 30 * MIN }))
  const r = checkAttempts(failures, '9.9.9.9', now)
  assert.equal(r.allowed, false)
  if (r.allowed === false) {
    assert.equal(r.reason, 'global')
    assert.ok(r.retryAfterMs > 0 && r.retryAfterMs <= 60 * MIN)
  }
})

test('the client address is the last X-Forwarded-For entry, the one our proxy added', () => {
  const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null })
  assert.equal(clientIp(h({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' })), '2.2.2.2')
  assert.equal(clientIp(h({ 'x-real-ip': '3.3.3.3' })), '3.3.3.3')
  assert.equal(clientIp(h({})), 'unknown')
})
