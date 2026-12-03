import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachmentsRule } from '../lib/conversation-context.ts'
import { validStoredMedia } from '../lib/file-types.ts'

test('without attachments the AI gets no attachment rule', () => {
  assert.equal(attachmentsRule([]), '')
})

test('the AI is told which files go along with its answer', () => {
  const rule = attachmentsRule(['Factuur-RE-1001.pdf'])
  assert.match(rule, /Factuur-RE-1001\.pdf/)
  assert.match(rule, /attached/i)
  assert.match(rule, /never say you cannot/i)
})

test('file names in the rule stay on one line and short, at most five', () => {
  const rule = attachmentsRule(['a\nb.pdf', 'x'.repeat(300), '3', '4', '5', '6'])
  assert.ok(!rule.includes('a\nb'))
  assert.ok(!rule.includes('x'.repeat(101)))
  assert.ok(!rule.includes('"6"'))
})

test('stored media from a request is kept when every id is safe', () => {
  const media = [{ id: 'abc123.pdf', contentType: 'application/pdf', name: 'Factuur-RE-1001.pdf' }]
  assert.deepEqual(validStoredMedia(media), media)
  assert.deepEqual(validStoredMedia(undefined), [])
  assert.deepEqual(validStoredMedia([]), [])
})

test('media with an unsafe id or the wrong shape is refused', () => {
  assert.equal(validStoredMedia([{ id: '../db.sqlite', contentType: 'application/pdf' }]), null)
  assert.equal(validStoredMedia([{ contentType: 'application/pdf' }]), null)
  assert.equal(validStoredMedia('abc.pdf'), null)
})
