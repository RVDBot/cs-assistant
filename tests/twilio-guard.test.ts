import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTwilioMediaUrl, webhookUrls, alertDue } from '../lib/twilio-guard.ts'

test('a media URL on api.twilio.com over https is accepted', () => {
  assert.equal(isTwilioMediaUrl('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1'), true)
})

test('anything that is not https on exactly api.twilio.com is refused, so Twilio credentials never go elsewhere', () => {
  assert.equal(isTwilioMediaUrl('http://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1'), false)
  assert.equal(isTwilioMediaUrl('https://api.twilio.com.evil.com/x'), false)
  assert.equal(isTwilioMediaUrl('https://evil.com/?api.twilio.com'), false)
  assert.equal(isTwilioMediaUrl('https://user@evil.com'), false)
  assert.equal(isTwilioMediaUrl('https://api.twilio.com:8443/x'), false)
  assert.equal(isTwilioMediaUrl('not a url'), false)
})

test('without a base URL there is no webhook URL to check the signature against', () => {
  assert.deepEqual(webhookUrls(['', '   '], '/api/twilio/webhook'), [])
})

test('the webhook URL is the base without trailing slash plus the path', () => {
  assert.deepEqual(webhookUrls(['https://a.nl/'], '/api/twilio/webhook'), ['https://a.nl/api/twilio/webhook'])
  assert.deepEqual(webhookUrls(['https://a.nl'], '/api/twilio/status'), ['https://a.nl/api/twilio/status'])
})

test('both the App URL setting and BASE_URL are candidates, so a small difference between them does not refuse WhatsApp', () => {
  assert.deepEqual(
    webhookUrls(['https://www.a.nl', 'https://a.nl'], '/api/twilio/webhook'),
    ['https://www.a.nl/api/twilio/webhook', 'https://a.nl/api/twilio/webhook'],
  )
  assert.deepEqual(webhookUrls(['https://a.nl/', 'https://a.nl'], '/x'), ['https://a.nl/x'])
  assert.deepEqual(webhookUrls(['', 'https://a.nl'], '/x'), ['https://a.nl/x'])
})

test('a refused-webhook alert goes out at most once an hour', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  assert.equal(alertDue(null, now), true)
  assert.equal(alertDue(now - 59 * 60 * 1000, now), false)
  assert.equal(alertDue(now - 60 * 60 * 1000, now), true)
})
