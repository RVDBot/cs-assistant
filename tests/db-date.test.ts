import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDbDate } from '../lib/utils.ts'

test('a SQLite timestamp (UTC, no zone) is read as UTC, not as local time', () => {
  assert.equal(parseDbDate('2026-12-02 16:13:00').getTime(), Date.UTC(2026, 11, 2, 16, 13, 0))
})

test('a timestamp that carries its zone is left as is', () => {
  assert.equal(parseDbDate('2026-12-02T16:13:00Z').getTime(), Date.UTC(2026, 11, 2, 16, 13, 0))
  assert.equal(parseDbDate('2026-12-02T16:13:00+01:00').getTime(), Date.UTC(2026, 11, 2, 15, 13, 0))
  assert.equal(parseDbDate('2026-12-02T16:13:00.000Z').getTime(), Date.UTC(2026, 11, 2, 16, 13, 0))
})

test('rubbish stays an invalid date', () => {
  assert.ok(Number.isNaN(parseDbDate('nonsense').getTime()))
})
