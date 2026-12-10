import { test } from 'node:test'
import assert from 'node:assert/strict'
import { safeServeType, UPLOAD_TYPES, FILE_RESPONSE_CSP, fileResponseCsp, fileDisposition, isSafeMediaId } from '../lib/file-types.ts'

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

test('uploads are limited to photos, video and pdf, no svg', () => {
  assert.equal(UPLOAD_TYPES.has('image/png'), true)
  assert.equal(UPLOAD_TYPES.has('video/mp4'), true)
  assert.equal(UPLOAD_TYPES.has('application/pdf'), true)
  assert.equal(UPLOAD_TYPES.has('image/svg+xml'), false)
  assert.equal(UPLOAD_TYPES.has('text/html'), false)
})

test('an uploaded file is stored with the extension of its type', async () => {
  const { uploadExtension } = await import('../lib/file-types.ts')
  assert.equal(uploadExtension('application/pdf'), '.pdf')
  assert.equal(uploadExtension('image/jpeg'), '.jpg')
  assert.equal(uploadExtension('video/3gpp'), '.3gp')
  assert.equal(uploadExtension('application/zip'), '')
})

test('the file picker offers exactly the types that can be uploaded', async () => {
  const { UPLOAD_ACCEPT } = await import('../lib/file-types.ts')
  assert.deepEqual(new Set(UPLOAD_ACCEPT.split(',')), UPLOAD_TYPES)
})

test('file responses are sandboxed, but a sandboxed file may still be downloaded', () => {
  assert.equal(FILE_RESPONSE_CSP, "sandbox allow-downloads; default-src 'none'")
})

test('photos, pdfs, video and audio open in the browser; anything else is a download', () => {
  assert.match(fileDisposition('image/jpeg', 'foto.jpg'), /^inline; filename="foto.jpg"/)
  assert.match(fileDisposition('application/pdf', 'factuur.pdf'), /^inline;/)
  assert.match(fileDisposition('application/octet-stream', 'offerte.docx'), /^attachment; filename="offerte.docx"/)
})

test('the file name survives accents and quotes, without breaking the header', () => {
  const d = fileDisposition('image/png', 'Größe "1".png')
  assert.match(d, /filename="Gr__e _1_.png"/)
  assert.match(d, /filename\*=UTF-8''Gr%C3%B6%C3%9Fe%20%221%22.png$/)
})

test('pdfs are not sandboxed, so the browser can still show them; everything else is', () => {
  assert.equal(fileResponseCsp('application/pdf'), null)
  assert.equal(fileResponseCsp('image/jpeg'), FILE_RESPONSE_CSP)
  assert.equal(fileResponseCsp('application/octet-stream'), FILE_RESPONSE_CSP)
})

test('a media id that could reach another file is never accepted', () => {
  for (const bad of ['../cs-assistant.db', 'a/b', 'a\\b', '', '.', '..']) assert.equal(isSafeMediaId(bad), false, bad)
  assert.equal(isSafeMediaId('1764700000000-ab12cd34.pdf'), true)
})
