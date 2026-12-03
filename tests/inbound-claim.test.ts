import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claimMessage, releaseMessage } from '../lib/inbound-claim.ts'

test('a message being processed cannot be claimed a second time', () => {
  assert.equal(claimMessage('wamid.A'), true)
  assert.equal(claimMessage('wamid.A'), false)
  releaseMessage('wamid.A')
})

test('after release the id can be claimed again (the stored row then guards it)', () => {
  assert.equal(claimMessage('wamid.B'), true)
  releaseMessage('wamid.B')
  assert.equal(claimMessage('wamid.B'), true)
  releaseMessage('wamid.B')
})

test('different messages do not block each other', () => {
  assert.equal(claimMessage('wamid.C'), true)
  assert.equal(claimMessage('wamid.D'), true)
  releaseMessage('wamid.C')
  releaseMessage('wamid.D')
})

test('a message without an id is never blocked', () => {
  assert.equal(claimMessage(''), true)
  assert.equal(claimMessage(''), true)
})
