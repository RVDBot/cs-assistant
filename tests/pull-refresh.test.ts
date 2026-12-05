import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pullOffset, PULL_TRIGGER, PULL_MAX } from '../lib/pull-refresh.ts'

test('pushing up is no pull', () => {
  assert.equal(pullOffset(-40), 0)
  assert.equal(pullOffset(0), 0)
})

test('the list follows the finger at half the distance, so it feels heavy', () => {
  assert.equal(pullOffset(40), 20)
})

test('it refreshes once the finger has come down far enough, and does not go further than the max', () => {
  assert.ok(pullOffset(2 * PULL_TRIGGER - 2) < PULL_TRIGGER)
  assert.ok(pullOffset(2 * PULL_TRIGGER) >= PULL_TRIGGER)
  assert.equal(pullOffset(1000), PULL_MAX)
})
