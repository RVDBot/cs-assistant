import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitName, newOrderBody, orderNote } from '../lib/new-order.ts'

const ship = { name: 'Daphne Stinis', address_1: 'Kerkstraat 12', postcode: '1234AB', city: 'Utrecht', country: 'NL' }

test('the first word is the first name, the rest the last name', () => {
  assert.deepEqual(splitName('Jan van der Berg'), { first_name: 'Jan', last_name: 'van der Berg' })
  assert.deepEqual(splitName('  Daphne   Stinis '), { first_name: 'Daphne', last_name: 'Stinis' })
  assert.deepEqual(splitName('Cher'), { first_name: 'Cher', last_name: '' })
})

test('a new order is pending and ships to the to-do address', () => {
  const body = newOrderBody({ shipping: ship, billing: null, email: '', phone: '', customerId: 0 })
  assert.equal(body.status, 'pending')
  assert.deepEqual(body.shipping, {
    first_name: 'Daphne', last_name: 'Stinis', address_1: 'Kerkstraat 12', address_2: '',
    postcode: '1234AB', city: 'Utrecht', country: 'NL',
  })
})

test('without an earlier order the billing is the shipping address plus the contact details', () => {
  const body = newOrderBody({ shipping: ship, billing: null, email: 'd@example.com', phone: '+31612345678', customerId: 0 })
  assert.deepEqual(body.billing, { ...body.shipping, email: 'd@example.com', phone: '+31612345678' })
  assert.equal('customer_id' in body, false)
})

test('an empty email is left out, WooCommerce refuses it', () => {
  const body = newOrderBody({ shipping: ship, billing: null, email: '', phone: '', customerId: 0 })
  assert.equal('email' in body.billing, false)
  assert.equal('phone' in body.billing, false)
})

test('with an earlier order its billing and customer account are used, gaps filled from the conversation', () => {
  const billing = { first_name: 'D', last_name: 'Stinis', company: 'Stinis BV', address_1: 'Oud 1', address_2: '', postcode: '9999ZZ', city: 'Zwolle', state: '', country: 'NL', email: '', phone: '0612' }
  const body = newOrderBody({ shipping: ship, billing, email: 'd@example.com', phone: '+31612345678', customerId: 42 })
  assert.deepEqual(body.billing, { ...billing, email: 'd@example.com', phone: '0612' })
  assert.equal(body.customer_id, 42)
})

test('the note says where the order came from and what goes in it', () => {
  assert.equal(orderNote('Uncoated kabel'), 'Aangemaakt vanuit de CS-app. Mee te sturen: Uncoated kabel.')
  assert.equal(orderNote('  '), 'Aangemaakt vanuit de CS-app.')
})
