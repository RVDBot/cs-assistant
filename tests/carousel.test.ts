import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dragAxis, dragOffset, settleIndex } from '../lib/carousel.ts'

const W = 400 // screen width in px

test('a short, slow drag springs back to the same photo', () => {
  assert.equal(settleIndex({ index: 1, count: 3, dx: -40, width: W, ms: 600 }), 1)
  assert.equal(settleIndex({ index: 1, count: 3, dx: 40, width: W, ms: 600 }), 1)
})

test('dragging a quarter of the screen goes to the next or previous photo', () => {
  assert.equal(settleIndex({ index: 1, count: 3, dx: -120, width: W, ms: 600 }), 2)
  assert.equal(settleIndex({ index: 1, count: 3, dx: 120, width: W, ms: 600 }), 0)
})

test('a quick flick is enough, even when short', () => {
  assert.equal(settleIndex({ index: 0, count: 3, dx: -40, width: W, ms: 80 }), 1)
  assert.equal(settleIndex({ index: 2, count: 3, dx: 40, width: W, ms: 80 }), 1)
})

test('a tiny twitch is no flick', () => {
  assert.equal(settleIndex({ index: 0, count: 3, dx: -8, width: W, ms: 20 }), 0)
})

test('there is nothing before the first or after the last photo', () => {
  assert.equal(settleIndex({ index: 0, count: 3, dx: 200, width: W, ms: 100 }), 0)
  assert.equal(settleIndex({ index: 2, count: 3, dx: -200, width: W, ms: 100 }), 2)
})

test('the photo follows the finger, but resists past the first and last', () => {
  assert.equal(dragOffset({ index: 1, count: 3, dx: -100 }), -100)
  assert.equal(dragOffset({ index: 1, count: 3, dx: 100 }), 100)
  assert.ok(Math.abs(dragOffset({ index: 0, count: 3, dx: 100 })) < 50)
  assert.ok(Math.abs(dragOffset({ index: 2, count: 3, dx: -100 })) < 50)
  assert.ok(Math.abs(dragOffset({ index: 0, count: 1, dx: -100 })) < 50)
})

test('the direction is only decided after the finger has really moved', () => {
  assert.equal(dragAxis(3, 2), null)
  assert.equal(dragAxis(-20, 4), 'x')
  assert.equal(dragAxis(5, -25), 'y')
})
