import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTwilioMediaUrl, webhookUrl } from '../lib/twilio-guard.ts'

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
  assert.equal(webhookUrl('', '/api/twilio/webhook'), null)
  assert.equal(webhookUrl('   ', '/api/twilio/webhook'), null)
})

test('the webhook URL is the base without trailing slash plus the path', () => {
  assert.equal(webhookUrl('https://a.nl/', '/api/twilio/webhook'), 'https://a.nl/api/twilio/webhook')
  assert.equal(webhookUrl('https://a.nl', '/api/twilio/status'), 'https://a.nl/api/twilio/status')
})
