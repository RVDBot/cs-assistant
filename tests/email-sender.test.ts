import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCustomer, isOwnMail } from '../lib/email-sender.ts'

const ours = new Set(['ruben@speedropeshop.com'])

test('a website form mail is attributed to the Reply-To address, not the site sender', () => {
  assert.deepEqual(
    resolveCustomer({
      from: [{ address: 'WordPress@SpeedRopeShop.com', name: 'Speed Rope Shop' }],
      replyTo: [{ address: 'ElaineAsker@yahoo.co.uk', name: 'Elaine Asker' }],
    }, ours),
    { address: 'elaineasker@yahoo.co.uk', name: 'Elaine Asker' },
  )
})

test('a normal mail without Reply-To uses From', () => {
  assert.deepEqual(
    resolveCustomer({ from: [{ address: 'judith@gmail.com', name: 'Judith' }] }, ours),
    { address: 'judith@gmail.com', name: 'Judith' },
  )
})

test('Reply-To equal to From changes nothing', () => {
  assert.deepEqual(
    resolveCustomer({
      from: [{ address: 'a@x.com', name: 'A' }],
      replyTo: [{ address: 'a@x.com', name: '' }],
    }, ours),
    { address: 'a@x.com', name: 'A' },
  )
})

test('a Reply-To pointing at one of our own addresses is ignored', () => {
  assert.deepEqual(
    resolveCustomer({
      from: [{ address: 'klant@x.com', name: 'Klant' }],
      replyTo: [{ address: 'ruben@speedropeshop.com', name: 'Ruben' }],
    }, ours),
    { address: 'klant@x.com', name: 'Klant' },
  )
})

test('mail sent by us is ours, but a form mail from our address with the customer in Reply-To is the customer\'s', () => {
  const ours = new Set(['ruben@speedropeshop.com', 'help@speedropeshop.com'])
  assert.equal(isOwnMail({ from: [{ address: 'ruben@speedropeshop.com' }] }, ours), true)
  assert.equal(isOwnMail({ from: [{ address: 'ruben@speedropeshop.com' }], replyTo: [{ address: 'help@speedropeshop.com' }] }, ours), true)
  assert.equal(isOwnMail({ from: [{ address: 'ruben@speedropeshop.com', name: 'Speed Rope Shop' }], replyTo: [{ address: 'l.ortler@gmx.de' }] }, ours), false)
  assert.equal(isOwnMail({ from: [{ address: 'stholz@gmx.de' }] }, ours), false)
})

test('shop mail from another address on our own domain is ours (an AutomateWoo test mail is no customer)', () => {
  const ours = new Set(['ruben@speedropeshop.com'])
  assert.equal(isOwnMail({ from: [{ address: 'contact@speedropeshop.com', name: 'Speed Rope Shop' }], replyTo: [{ address: 'ruben@speedropeshop.com' }] }, ours), true)
  assert.equal(isOwnMail({ from: [{ address: 'Contact@SpeedRopeShop.com' }] }, ours), true)
  // A website form still belongs to the customer in Reply-To
  assert.equal(isOwnMail({ from: [{ address: 'contact@speedropeshop.com' }], replyTo: [{ address: 'klant@gmail.com' }] }, ours), false)
})
