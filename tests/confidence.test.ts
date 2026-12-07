import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampConfidence, confidenceTone, sentOutcome, calibration } from '../lib/confidence.ts'

test('a confidence is rounded and kept between 0 and 100', () => {
  assert.equal(clampConfidence(87), 87)
  assert.equal(clampConfidence(87.6), 88)
  assert.equal(clampConfidence(140), 100)
  assert.equal(clampConfidence(-5), 0)
  assert.equal(clampConfidence(0), 0)
})

test('anything that is not a number gives no confidence', () => {
  assert.equal(clampConfidence(undefined), null)
  assert.equal(clampConfidence(null), null)
  assert.equal(clampConfidence('90'), null)
  assert.equal(clampConfidence(Number.NaN), null)
  assert.equal(clampConfidence(Number.POSITIVE_INFINITY), null)
})

test('green from 85, orange from 60, red below', () => {
  assert.equal(confidenceTone(100), 'high')
  assert.equal(confidenceTone(85), 'high')
  assert.equal(confidenceTone(84), 'mid')
  assert.equal(confidenceTone(60), 'mid')
  assert.equal(confidenceTone(59), 'low')
  assert.equal(confidenceTone(0), 'low')
})

test('a draft sent without corrections is sent unchanged', () => {
  assert.equal(sentOutcome([], 'Hoi, je pakket komt morgen.', 'Hoi, je pakket komt morgen.'), 'sent')
})

test('whitespace differences do not count as a change', () => {
  assert.equal(sentOutcome([], 'Hoi,\n\nje pakket komt morgen. ', 'Hoi,\nje pakket  komt morgen.'), 'sent')
})

test('a draft corrected with an instruction or with different text was improved', () => {
  assert.equal(sentOutcome(['korter'], 'Hoi, je pakket komt morgen.', 'Hoi, je pakket komt morgen.'), 'improved')
  assert.equal(sentOutcome([], 'Hoi, je pakket komt morgen.', 'Je pakket komt overmorgen.'), 'improved')
})

test('the overview has five bands from high to low', () => {
  const { bands, open } = calibration([])
  assert.deepEqual(bands.map(b => [b.min, b.max]), [[90, 100], [80, 89], [70, 79], [60, 69], [0, 59]])
  assert.ok(bands.every(b => b.drafts === 0 && b.unchanged === 0 && b.rate === null))
  assert.equal(open, 0)
})

test('each band counts its drafts and how many went out unchanged', () => {
  const { bands } = calibration([
    { confidence: 100, outcome: 'sent' },
    { confidence: 90, outcome: 'sent' },
    { confidence: 95, outcome: 'improved' },
    { confidence: 89, outcome: 'manual' },
    { confidence: 60, outcome: 'regenerated' },
    { confidence: 59, outcome: 'sent' },
    { confidence: 0, outcome: 'manual' },
  ])
  const [b90, b80, b70, b60, b0] = bands
  assert.deepEqual([b90.drafts, b90.unchanged], [3, 2])
  assert.ok(Math.abs((b90.rate ?? 0) - 2 / 3) < 1e-9)
  assert.deepEqual([b80.drafts, b80.unchanged, b80.rate], [1, 0, 0])
  assert.deepEqual([b70.drafts, b70.rate], [0, null])
  assert.deepEqual([b60.drafts, b60.unchanged], [1, 0])
  assert.deepEqual([b0.drafts, b0.unchanged, b0.rate], [2, 1, 0.5])
})

test('drafts nobody has acted on yet are counted apart, not in the bands', () => {
  const { bands, open } = calibration([
    { confidence: 92, outcome: null },
    { confidence: 92, outcome: 'sent' },
  ])
  assert.equal(open, 1)
  assert.deepEqual([bands[0].drafts, bands[0].unchanged, bands[0].rate], [1, 1, 1])
})
