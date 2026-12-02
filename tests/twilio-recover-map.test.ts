import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webhookParamsFrom, mediaUrlFromUri, sqliteTimestamp, isRecoverable, RECOVER_WINDOW_MS } from '../lib/twilio-recover-map.ts'
import { isTwilioMediaUrl } from '../lib/twilio-guard.ts'

const message = {
  sid: 'SM123', from: 'whatsapp:+31600000001', to: 'whatsapp:+31850000000',
  body: 'Waar blijft mijn bestelling?', numMedia: '1', direction: 'inbound',
  dateSent: new Date('2026-12-02T11:49:20Z'),
}
const media = [{ contentType: 'image/jpeg', uri: '/2010-04-01/Accounts/AC1/Messages/SM123/Media/ME1.json' }]

test('a message from the Twilio API becomes the same fields the webhook receives', () => {
  assert.deepEqual(webhookParamsFrom(message, media), {
    From: 'whatsapp:+31600000001',
    To: 'whatsapp:+31850000000',
    Body: 'Waar blijft mijn bestelling?',
    MessageSid: 'SM123',
    NumMedia: '1',
    MediaUrl0: 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/SM123/Media/ME1',
    MediaContentType0: 'image/jpeg',
  })
})

test('a media item points at api.twilio.com, so the download guard lets it through', () => {
  assert.equal(isTwilioMediaUrl(mediaUrlFromUri(media[0].uri)), true)
})

test('a message without text has an empty body, like the webhook', () => {
  assert.equal(webhookParamsFrom({ ...message, body: null, numMedia: '0' }, []).Body, '')
})

test('times are stored the way SQLite CURRENT_TIMESTAMP writes them, in UTC', () => {
  assert.equal(sqliteTimestamp(new Date('2026-12-02T11:49:20.512Z')), '2026-12-02 11:49:20')
})

test('only inbound messages inside the window are recovered', () => {
  const now = Date.parse('2026-12-02T15:00:00Z')
  assert.equal(isRecoverable(message, now), true)
  assert.equal(isRecoverable({ ...message, direction: 'outbound-api' }, now), false)
  assert.equal(isRecoverable({ ...message, dateSent: new Date(now - RECOVER_WINDOW_MS - 1000) }, now), false)
  assert.equal(isRecoverable({ ...message, dateSent: null }, now), false)
})
