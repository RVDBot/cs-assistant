import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachmentsRule, pdfsToRead } from '../lib/conversation-context.ts'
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

test('with the pdf itself included, the AI is told to read it and use what it says', () => {
  const rule = attachmentsRule(['55086176_RETURN_DHLDELabel.pdf'], 1)
  assert.match(rule, /55086176_RETURN_DHLDELabel\.pdf/)
  assert.match(rule, /included above/i)
  assert.match(rule, /never promise to send it later/i)
  assert.doesNotMatch(attachmentsRule(['foto.jpg'], 0), /included above/i)
})

test('only pdfs are given to the AI to read, at most three', () => {
  const media = [
    { id: '1.pdf', contentType: 'application/pdf', name: 'a.pdf' },
    { id: '2.jpg', contentType: 'image/jpeg', name: 'b.jpg' },
    { id: '3.pdf', contentType: 'application/pdf' },
    { id: '4.pdf', contentType: 'application/pdf' },
    { id: '5.pdf', contentType: 'application/pdf' },
  ]
  assert.deepEqual(pdfsToRead(media).map(m => m.id), ['1.pdf', '3.pdf', '4.pdf'])
  assert.deepEqual(pdfsToRead([]), [])
})
