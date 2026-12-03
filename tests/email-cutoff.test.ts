import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectNewUids, uidPlan, pickNewUids, mergeUids } from '../lib/email-cutoff.ts'

const msg = (uid: number, iso: string | null) => ({ uid, internalDate: iso ? new Date(iso) : undefined })

test('skips unread mail that arrived before the account started polling', () => {
  const since = '2026-11-07 20:30:00' // SQLite UTC timestamp
  const uids = selectNewUids([
    msg(1, '2026-10-10T09:00:00Z'), // old backlog
    msg(2, '2026-11-07T20:29:59Z'), // just before
    msg(3, '2026-11-07T20:30:00Z'), // exactly at cutoff
    msg(4, '2026-11-07T21:00:00Z'), // new
  ], since)
  assert.deepEqual(uids, [3, 4])
})

test('without a cutoff every unread message is taken', () => {
  assert.deepEqual(selectNewUids([msg(1, '2020-01-01T00:00:00Z'), msg(2, null)], null), [1, 2])
})

test('a message without an arrival date is kept rather than silently dropped', () => {
  assert.deepEqual(selectNewUids([msg(5, null)], '2026-11-07 20:30:00'), [5])
})

// Mail dragged into the polled label is often already read: new UIDs are taken, read or not
test('the first poll only notes where the mailbox is, so its history is not imported', () => {
  assert.deepEqual(uidPlan({ lastUid: null, uidValidity: null }, { uidValidity: '7', uidNext: 120 }), { fetchAfter: null, lastUid: 119 })
})

test('mail added to the mailbox since the last poll is fetched', () => {
  assert.deepEqual(uidPlan({ lastUid: 100, uidValidity: '7' }, { uidValidity: '7', uidNext: 104 }), { fetchAfter: 100, lastUid: 103 })
})

test('nothing new: nothing fetched, position kept', () => {
  assert.deepEqual(uidPlan({ lastUid: 103, uidValidity: '7' }, { uidValidity: '7', uidNext: 104 }), { fetchAfter: null, lastUid: 103 })
})

test('a rebuilt mailbox (other UIDVALIDITY) starts counting again instead of importing all', () => {
  assert.deepEqual(uidPlan({ lastUid: 100, uidValidity: '7' }, { uidValidity: '8', uidNext: 5000 }), { fetchAfter: null, lastUid: 4999 })
})

test('without a usable UIDNEXT nothing is fetched or stored', () => {
  assert.deepEqual(uidPlan({ lastUid: 100, uidValidity: '7' }, { uidValidity: '7', uidNext: Number.NaN }), { fetchAfter: null, lastUid: null })
  assert.deepEqual(uidPlan({ lastUid: null, uidValidity: null }, { uidValidity: '7', uidNext: 0 }), { fetchAfter: null, lastUid: null })
})

test('the "n:*" range also returns the newest message: only UIDs after n are kept', () => {
  assert.deepEqual(pickNewUids([100, 101, 103], 100), [101, 103])
  assert.deepEqual(pickNewUids([99], 100), [])
})

test('new and unread UIDs are merged without duplicates, in order', () => {
  assert.deepEqual(mergeUids([104, 101], [101, 98]), [98, 101, 104])
})
