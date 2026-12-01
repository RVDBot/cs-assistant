import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildEmailSrcDoc, hasRemoteImages } from '../lib/email-frame.ts'

const cspOf = (doc: string) => doc.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1] ?? ''

test('the frame document is a full html document with a locked-down policy', () => {
  const doc = buildEmailSrcDoc('<p>Hoi</p>', { loadRemoteImages: false })
  assert.ok(doc.startsWith('<!doctype html>'))
  const csp = cspOf(doc)
  assert.match(csp, /default-src 'none'/)
  assert.match(csp, /img-src data: cid:(;|$)/)
  assert.doesNotMatch(csp, /https:/)
})

test('remote images are only allowed after asking for them', () => {
  const csp = cspOf(buildEmailSrcDoc('<p>Hoi</p>', { loadRemoteImages: true }))
  assert.match(csp, /img-src data: cid: https:/)
})

test('links open in a new tab, and our base comes before anything the email brings', () => {
  const html = '<base target="_self"><a href="https://x.nl">x</a>'
  const doc = buildEmailSrcDoc(html, { loadRemoteImages: false })
  const ours = doc.indexOf('<base target="_blank">')
  assert.ok(ours !== -1)
  assert.ok(ours < doc.indexOf(html))
})

test('the email html is included as is', () => {
  const html = '<table><tr><td style="color:red">Bestelling</td></tr></table></iframe>'
  assert.ok(buildEmailSrcDoc(html, { loadRemoteImages: false }).includes(html))
})

test('remote images are detected in img tags and css backgrounds', () => {
  assert.equal(hasRemoteImages('<img src="https://x/y.png">'), true)
  assert.equal(hasRemoteImages('<td style="background:url(https://x)">'), true)
  assert.equal(hasRemoteImages('<td style="background-image: url(\'https://x\')">'), true)
  assert.equal(hasRemoteImages('<p>hi</p>'), false)
  assert.equal(hasRemoteImages('<a href="https://x.nl">link</a>'), false)
})
