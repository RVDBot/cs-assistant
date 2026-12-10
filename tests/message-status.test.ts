import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextStatus, statusInfo, statusErrorText } from '../lib/message-status.ts'

test('a status only moves forward', () => {
  assert.equal(nextStatus('queued', 'sent'), 'sent')
  assert.equal(nextStatus('sent', 'delivered'), 'delivered')
  assert.equal(nextStatus('delivered', 'read'), 'read')
  assert.equal(nextStatus('read', 'delivered'), null)
  assert.equal(nextStatus('sent', 'sent'), null)
})

test('a failure after "sent" is kept, so an undelivered message never looks sent', () => {
  assert.equal(nextStatus('sent', 'undelivered'), 'undelivered')
  assert.equal(nextStatus('queued', 'failed'), 'failed')
})

test('a failure never overrides a delivered or read message', () => {
  assert.equal(nextStatus('delivered', 'failed'), null)
  assert.equal(nextStatus('read', 'undelivered'), null)
})

test('an unknown status changes nothing', () => {
  assert.equal(nextStatus('sent', 'receiving'), null)
})

test('each status has a Dutch label and a kind for its icon', () => {
  assert.deepEqual(statusInfo('read', 'whatsapp'), { label: 'Gelezen', kind: 'read' })
  assert.deepEqual(statusInfo('delivered', 'whatsapp'), { label: 'Bezorgd', kind: 'delivered' })
  assert.deepEqual(statusInfo('sent', 'whatsapp'), { label: 'Verstuurd', kind: 'sent' })
  for (const s of ['accepted', 'queued', 'sending', 'scheduled']) assert.deepEqual(statusInfo(s, 'whatsapp'), { label: 'Wordt verstuurd', kind: 'pending' })
  assert.deepEqual(statusInfo('failed', 'whatsapp'), { label: 'Niet bezorgd', kind: 'failed' })
  assert.deepEqual(statusInfo('undelivered', 'whatsapp'), { label: 'Niet bezorgd', kind: 'failed' })
  assert.deepEqual(statusInfo('demo', 'whatsapp'), { label: 'Niet verstuurd', kind: 'notSent' })
})

test('mail can only be sent or not sent', () => {
  assert.deepEqual(statusInfo('sent', 'email'), { label: 'Verstuurd', kind: 'sent' })
  assert.deepEqual(statusInfo('demo', 'email'), { label: 'Niet verstuurd', kind: 'notSent' })
})

test('a WhatsApp error code becomes a reason the owner can act on', () => {
  assert.match(statusErrorText('63016'), /24-uursvenster/)
  assert.match(statusErrorText('63003'), /WhatsApp/)
  assert.equal(statusErrorText('99999'), 'foutcode 99999')
  assert.equal(statusErrorText(null), '')
})

test('Meta error codes get a reason too', () => {
  assert.match(statusErrorText('131047'), /24-uursvenster/)
  assert.match(statusErrorText('131026'), /bezorgd/)
  assert.match(statusErrorText('131049'), /marketing/)
  assert.match(statusErrorText('130429'), /te veel/)
})

test('the error code is read from a provider error message', async () => {
  const { errorCodeFrom } = await import('../lib/message-status.ts')
  assert.equal(errorCodeFrom('Meta: Re-engagement message (code 131047)'), '131047')
  assert.equal(errorCodeFrom('Twilio credentials not configured'), null)
  assert.equal(errorCodeFrom('Meta: Application does not have permission (code 10, subcode 2494049): Je account …'), '10')
})

test('a message held for its 20 seconds, then being sent', () => {
  assert.deepEqual(statusInfo('held', 'whatsapp'), { label: 'Nog niet verstuurd', kind: 'held' })
  assert.deepEqual(statusInfo('held', 'email'), { label: 'Nog niet verstuurd', kind: 'held' })
  assert.deepEqual(statusInfo('sending', 'email'), { label: 'Wordt verstuurd', kind: 'pending' })
})
