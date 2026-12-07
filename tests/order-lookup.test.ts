import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lookupEmails } from '../lib/order-lookup.ts'

test("a conversation that started by mail is searched by the customer's own address", () => {
  assert.deepEqual(lookupEmails('klant@example.com', []), ['klant@example.com'])
})

test('the customer\'s own address comes first, then addresses mentioned in the messages', () => {
  assert.deepEqual(lookupEmails('klant@example.com', ['ander@example.nl']), ['klant@example.com', 'ander@example.nl'])
})

test('the same address is tried once, whatever its capitals or spaces', () => {
  assert.deepEqual(lookupEmails(' Klant@Example.com ', ['klant@example.com']), ['klant@example.com'])
})

test('without an address on the conversation only the mentioned ones are tried', () => {
  assert.deepEqual(lookupEmails(null, ['ander@example.nl']), ['ander@example.nl'])
  assert.deepEqual(lookupEmails('', []), [])
})

test('something that is not an email address is not searched', () => {
  assert.deepEqual(lookupEmails('geen-adres', ['ander@example.nl']), ['ander@example.nl'])
})
