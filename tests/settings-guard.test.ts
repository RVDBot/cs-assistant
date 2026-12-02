import { test } from 'node:test'
import assert from 'node:assert/strict'
import { needsStepUp, isValidBaseUrl } from '../lib/settings-guard.ts'

const current = { base_url: 'https://cs.example.nl', wc_store_url: 'https://shop.example.nl', claude_model: 'auto' }

test('changing where the store secret or the passkey domain points needs a fresh confirmation', () => {
  assert.equal(needsStepUp(current, { wc_store_url: 'https://evil.example' }), true)
  assert.equal(needsStepUp(current, { base_url: 'https://other.example' }), true)
})

test('saving the same values, other settings or masked placeholders needs no confirmation', () => {
  assert.equal(needsStepUp(current, { ...current, claude_model: 'opus' }), false)
  assert.equal(needsStepUp(current, { wc_store_url: '••••••••' }), false)
  assert.equal(needsStepUp({}, { claude_model: 'opus' }), false)
})

test('setting the store URL for the first time also needs confirmation', () => {
  assert.equal(needsStepUp({}, { wc_store_url: 'https://shop.example.nl' }), true)
  assert.equal(needsStepUp({}, { wc_store_url: '' }), false)
})

test('a base URL must be an absolute http(s) address; empty clears it', () => {
  assert.equal(isValidBaseUrl('https://cs.example.nl'), true)
  assert.equal(isValidBaseUrl('https://cs.example.nl/'), true)
  assert.equal(isValidBaseUrl(''), true)
  assert.equal(isValidBaseUrl('cs.example.nl'), false)
  assert.equal(isValidBaseUrl('ftp://cs.example.nl'), false)
  assert.equal(isValidBaseUrl('javascript:alert(1)'), false)
})

test('switching the WhatsApp provider or changing the Meta credentials needs a fresh confirmation', () => {
  for (const key of ['whatsapp_provider', 'meta_access_token', 'meta_app_secret', 'meta_phone_number_id', 'meta_waba_id']) {
    assert.equal(needsStepUp({ [key]: 'oud' }, { [key]: 'nieuw' }), true, key)
    assert.equal(needsStepUp({ [key]: 'oud' }, { [key]: '••••••••' }), false, key)
  }
})
