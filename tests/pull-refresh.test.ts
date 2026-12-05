import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pullOffset, wheelStep, WHEEL_IDLE, PULL_TRIGGER } from '../lib/pull-refresh.ts'

test('pushing up is no pull', () => {
  assert.equal(pullOffset(-40), 0)
  assert.equal(pullOffset(0), 0)
})

test('the list follows the finger closely at first, then gets heavier, like iOS', () => {
  assert.ok(pullOffset(20) > 9 && pullOffset(20) < 12)
  assert.ok(pullOffset(200) / 200 < pullOffset(20) / 20)
})

test('it never stops dead: pulling further still moves it a little', () => {
  assert.ok(pullOffset(1000) > pullOffset(500))
})

test('it refreshes once the finger has come down about 130 px', () => {
  assert.ok(pullOffset(120) < PULL_TRIGGER)
  assert.ok(pullOffset(150) >= PULL_TRIGGER)
})

// Desktop: scrolling up (trackpad or mouse wheel) while the list is already at the top
const at = (now: number, deltaY: number, atTop = true, deltaMode = 0) => ({ now, deltaY, atTop, deltaMode })
const run = (events: ReturnType<typeof at>[]) => events.reduce(wheelStep, WHEEL_IDLE)

test('scrolling up at the top pulls the list down', () => {
  assert.equal(run([at(1000, -20), at(1016, -20)]).offset, pullOffset(40))
})

test('scrolling up far enough reaches the point where it refreshes', () => {
  const s = run([at(1000, -60), at(1016, -60), at(1032, -60)])
  assert.ok(s.offset >= PULL_TRIGGER)
})

test('a scroll that started lower in the list and runs on into the top does not pull', () => {
  assert.equal(run([at(1000, -80, false), at(1016, -80, false), at(1032, -80), at(1048, -80)]).offset, 0)
})

test('after a pause, a new scroll up at the top does pull', () => {
  assert.equal(run([at(1000, -80, false), at(1032, -80), at(1600, -40)]).offset, pullOffset(40))
})

test('scrolling back down undoes the pull', () => {
  assert.equal(run([at(1000, -60), at(1016, 40)]).offset, pullOffset(20))
  assert.equal(run([at(1000, -60), at(1016, 100)]).offset, 0)
})

test('a mouse wheel that counts in lines counts as pixels too', () => {
  assert.equal(run([at(1000, -3, true, 1)]).offset, pullOffset(48))
})
