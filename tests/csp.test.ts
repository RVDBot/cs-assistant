import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCsp, setsPageCsp } from '../lib/csp.ts'

test('production policy only runs scripts carrying this request\'s nonce', () => {
  const csp = buildCsp('abc', false)
  assert.match(csp, /script-src 'self' 'nonce-abc' 'strict-dynamic'(;|$)/)
  assert.doesNotMatch(csp, /unsafe-eval/)
})

test('the app cannot be framed, embed plugins, or have its base or form targets changed', () => {
  const csp = buildCsp('abc', false)
  for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "default-src 'self'"]) {
    assert.ok(csp.includes(d), d)
  }
})

test('the Google font the app uses is allowed', () => {
  const csp = buildCsp('abc', false)
  assert.match(csp, /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com/)
  assert.match(csp, /font-src 'self' https:\/\/fonts\.gstatic\.com/)
})

test('development allows eval for hot reloading', () => {
  assert.match(buildCsp('abc', true), /'unsafe-eval'/)
})

test('the page policy is only set on pages, so file routes keep their own sandbox policy', () => {
  assert.equal(setsPageCsp('/'), true)
  assert.equal(setsPageCsp('/login'), true)
  assert.equal(setsPageCsp('/api/media/1-a.jpg'), false)
  assert.equal(setsPageCsp('/api/attachments/1-a'), false)
})
