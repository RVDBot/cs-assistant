import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateRecoveryCodes, normalizeRecoveryCode, hashRecoveryCode } from '../lib/recovery-codes.ts'

const FORMAT = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{2}$/

test('ten unique codes in the XXXX-XXXX-XX format without look-alike letters', () => {
  const codes = generateRecoveryCodes()
  assert.equal(codes.length, 10)
  assert.equal(new Set(codes).size, 10)
  for (const c of codes) assert.match(c, FORMAT)
})

test('typing a code in lower case, with spaces or without dashes still matches', () => {
  assert.equal(hashRecoveryCode('abcd-efgh-jk'), hashRecoveryCode('ABCDEFGHJK'))
  assert.equal(hashRecoveryCode(' ABCD EFGH JK '), hashRecoveryCode('ABCD-EFGH-JK'))
  assert.notEqual(hashRecoveryCode('ABCD-EFGH-JK'), hashRecoveryCode('ABCD-EFGH-JM'))
})

test('letters that look like digits are read as those digits', () => {
  assert.equal(normalizeRecoveryCode(' o1il '), '0111')
})

test('the stored hash is not the code itself', () => {
  const h = hashRecoveryCode('ABCD-EFGH-JK')
  assert.match(h, /^[0-9a-f]{64}$/)
})
