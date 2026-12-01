import { test } from 'node:test'
import assert from 'node:assert/strict'
import { safeServeType, UPLOAD_TYPES, FILE_RESPONSE_CSP, fileResponseCsp } from '../lib/file-types.ts'

test('types a browser could run as a page are served as plain downloads', () => {
  assert.equal(safeServeType('text/html'), 'application/octet-stream')
  assert.equal(safeServeType('image/svg+xml'), 'application/octet-stream')
  assert.equal(safeServeType('application/xhtml+xml'), 'application/octet-stream')
  assert.equal(safeServeType(null), 'application/octet-stream')
})

test('photos, video, audio and pdf keep their type so they show inline', () => {
  for (const t of ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/3gpp', 'audio/ogg', 'audio/mpeg', 'audio/amr', 'application/pdf']) {
    assert.equal(safeServeType(t), t)
  }
})

test('uploads are limited to photos and video, no svg', () => {
  assert.equal(UPLOAD_TYPES.has('image/png'), true)
  assert.equal(UPLOAD_TYPES.has('video/mp4'), true)
  assert.equal(UPLOAD_TYPES.has('image/svg+xml'), false)
})

test('file responses are sandboxed', () => {
  assert.equal(FILE_RESPONSE_CSP, "sandbox; default-src 'none'")
})

test('pdfs are not sandboxed, so the browser can still show them; everything else is', () => {
  assert.equal(fileResponseCsp('application/pdf'), null)
  assert.equal(fileResponseCsp('image/jpeg'), FILE_RESPONSE_CSP)
  assert.equal(fileResponseCsp('application/octet-stream'), FILE_RESPONSE_CSP)
})
