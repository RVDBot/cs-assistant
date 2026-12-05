import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderScale, MAX_CANVAS_PIXELS } from '../lib/pdf-view.ts'

const A4 = { pageWidth: 595, pageHeight: 842 }
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`)

test('a page fills the width of the screen', () => {
  assert.equal(renderScale({ ...A4, boxWidth: 595, pixelRatio: 1 }), 1)
  near(renderScale({ ...A4, boxWidth: 357, pixelRatio: 1 }), 0.6)
})

test('on a sharp phone screen it is drawn with more pixels, up to three times', () => {
  near(renderScale({ ...A4, boxWidth: 357, pixelRatio: 3 }), 1.8)
  near(renderScale({ ...A4, boxWidth: 357, pixelRatio: 4 }), 1.8)
  near(renderScale({ ...A4, boxWidth: 357, pixelRatio: 0 }), 0.6)
})

test('a huge page stays within what an iPhone can draw', () => {
  const s = renderScale({ pageWidth: 5000, pageHeight: 7000, boxWidth: 5000, pixelRatio: 3 })
  assert.ok(5000 * s * 7000 * s <= MAX_CANVAS_PIXELS)
})
