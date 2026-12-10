import { test } from 'node:test'
import assert from 'node:assert/strict'
import { albumRoles, imageItems, isPhotoLabel, isFileLabel } from '../lib/album.ts'

const img = (id: string) => JSON.stringify([{ id, contentType: 'image/jpeg' }])
let nextId = 1
const photo = (at: string, extra: Record<string, unknown> = {}) => ({
  id: nextId++, direction: 'inbound', channel: 'whatsapp', sent_at: at, content: '📷 Afbeelding', media_url: img(`m${nextId}`), ...extra,
})
const text = (at: string, content: string, extra: Record<string, unknown> = {}) => ({
  id: nextId++, direction: 'inbound', channel: 'whatsapp', sent_at: at, content, media_url: null, ...extra,
})

test('the label the app writes for a photo without caption is recognised, a caption is not', () => {
  assert.equal(isPhotoLabel('📷 Afbeelding'), true)
  assert.equal(isPhotoLabel('📷 Afbeelding, 📷 Afbeelding'), true)
  assert.equal(isPhotoLabel(''), true)
  assert.equal(isPhotoLabel('Dit is de verkeerde kabel'), false)
})

test('only media that are all images count as photos', () => {
  assert.equal(imageItems(img('a'))?.length, 1)
  assert.equal(imageItems(JSON.stringify([{ id: 'a', contentType: 'image/png' }, { id: 'b', contentType: 'video/mp4' }])), null)
  assert.equal(imageItems(null), null)
  assert.equal(imageItems('not json'), null)
})

test('photos sent together become one album, led by the first', () => {
  const a = photo('2026-12-04 10:32:01'), b = photo('2026-12-04 10:32:04'), c = photo('2026-12-04 10:32:09')
  const roles = albumRoles([a, b, c])
  assert.deepEqual(roles.get(a.id), { role: 'lead', memberIds: [a.id, b.id, c.id] })
  assert.deepEqual(roles.get(b.id), { role: 'member' })
  assert.deepEqual(roles.get(c.id), { role: 'member' })
})

test('a single photo is no album', () => {
  assert.equal(albumRoles([text('2026-12-04 10:31:00', 'Hoi'), photo('2026-12-04 10:32:00')]).size, 0)
})

test('photos far apart, from the other side, with a caption or in reply stay apart', () => {
  const apart = albumRoles([photo('2026-12-04 10:00:00'), photo('2026-12-04 10:05:00')])
  assert.equal(apart.size, 0)
  const sides = albumRoles([photo('2026-12-04 10:00:00'), photo('2026-12-04 10:00:05', { direction: 'outbound' })])
  assert.equal(sides.size, 0)
  const caption = albumRoles([photo('2026-12-04 10:00:00'), photo('2026-12-04 10:00:05', { content: 'Zie het etiket' })])
  assert.equal(caption.size, 0)
  const reply = albumRoles([photo('2026-12-04 10:00:00'), photo('2026-12-04 10:00:05', { reply_to: 'wamid.X' })])
  assert.equal(reply.size, 0)
})

test('an album is cut where a text comes between', () => {
  const a = photo('2026-12-04 10:00:00'), b = photo('2026-12-04 10:00:02')
  const t = text('2026-12-04 10:00:03', 'En deze')
  const c = photo('2026-12-04 10:00:04'), d = photo('2026-12-04 10:00:05')
  const roles = albumRoles([a, b, t, c, d])
  assert.deepEqual(roles.get(a.id), { role: 'lead', memberIds: [a.id, b.id] })
  assert.deepEqual(roles.get(c.id), { role: 'lead', memberIds: [c.id, d.id] })
  assert.equal(roles.has(t.id), false)
})

test('an outbound photo shows the text sent to the customer, so that must be a label too', () => {
  const a = photo('2026-12-04 10:00:00', { direction: 'outbound', content_customer_lang: '📷 Afbeelding' })
  const b = photo('2026-12-04 10:00:03', { direction: 'outbound', content_customer_lang: 'Here you go' })
  assert.equal(albumRoles([a, b]).size, 0)
})

test('the old "unsupported" notice Meta sent for an album is hidden before the album', () => {
  const n = text('2026-12-04 10:32:00', '⚠️ Niet-ondersteund bericht')
  const a = photo('2026-12-04 10:32:02'), b = photo('2026-12-04 10:32:04')
  assert.deepEqual(albumRoles([n, a, b]).get(n.id), { role: 'hidden' })
})

test('that notice stays when no album follows it', () => {
  const n = text('2026-12-04 10:32:00', '⚠️ Niet-ondersteund bericht')
  assert.equal(albumRoles([n, photo('2026-12-04 10:32:02')]).has(n.id), false)
  const late = text('2026-12-04 10:30:00', '⚠️ Niet-ondersteund bericht')
  assert.equal(albumRoles([late, photo('2026-12-04 10:32:02'), photo('2026-12-04 10:32:03')]).has(late.id), false)
})

test('a file sent without text only carries a placeholder label, which the bubble leaves out', () => {
  const pdf = JSON.stringify([{ id: '1.pdf', contentType: 'application/pdf', name: '55086176_RETURN_DHLDELabel.pdf' }])
  assert.equal(isFileLabel('📎 55086176_RETURN_DHLDELabel.pdf', pdf), true)
  assert.equal(isFileLabel('📎 Bijlage', pdf), true)
  assert.equal(isFileLabel('', pdf), true)
  assert.equal(isFileLabel('Hier is je retourlabel', pdf), false)
  assert.equal(isFileLabel('📎 ander.pdf', pdf), false)
  assert.equal(isFileLabel('📎 Bijlage', null), false)
  const two = JSON.stringify([{ id: '1.pdf', contentType: 'application/pdf' }, { id: '2.mp4', contentType: 'video/mp4' }])
  assert.equal(isFileLabel('📎 Bijlage, 🎥 Video', two), true)
})
