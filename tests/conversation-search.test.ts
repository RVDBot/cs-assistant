import { test } from 'node:test'
import assert from 'node:assert/strict'
import { escapeLike, snippetAround, orderNumberQuery, phoneMatches } from '../lib/conversation-search.ts'

test('percent and underscore in a search are plain characters, not wildcards', () => {
  assert.equal(escapeLike('50%_off\\'), '50\\%\\_off\\\\')
  assert.equal(escapeLike('gewoon'), 'gewoon')
})

test('a snippet shows the words around the match', () => {
  const text = 'Hallo, ik heb gisteren een springtouw besteld maar ik heb nog geen track en trace ontvangen, kunnen jullie kijken?'
  const s = snippetAround(text, 'TRACK', 20)
  assert.match(s, /track en trace/)
  assert.ok(s.startsWith('…') && s.endsWith('…'))
  assert.ok(s.length < text.length)
})

test('a short text or a match at the start needs no dots in front', () => {
  assert.equal(snippetAround('Track en trace graag', 'track', 40), 'Track en trace graag')
})

test('line breaks in a snippet become spaces', () => {
  assert.equal(snippetAround('Hoi\n\nwaar is\nmijn pakket', 'pakket', 40), 'Hoi waar is mijn pakket')
})

test('an order number in any shape becomes the shop number', () => {
  assert.equal(orderNumberQuery('COM2613099'), 'COM2613099')
  assert.equal(orderNumberQuery('com-2613099'), 'COM2613099')
  assert.equal(orderNumberQuery(' 2613099 '), 'COM2613099')
  assert.equal(orderNumberQuery('COM 2613099'), 'COM2613099')
})

test('text or a short number is not an order number', () => {
  assert.equal(orderNumberQuery('pakket'), null)
  assert.equal(orderNumberQuery('1234'), null)
  assert.equal(orderNumberQuery('COM12a'), null)
})

test('a phone number is not looked up as an order number', () => {
  assert.equal(orderNumberQuery('0612345678'), null)
  assert.equal(orderNumberQuery('31612345678'), null)
  assert.equal(orderNumberQuery('+31612345678'), null)
})

test('phone numbers in different shapes match on their last nine digits', () => {
  assert.equal(phoneMatches('+31612345678', '06 12345678'), true)
  assert.equal(phoneMatches('31612345678', '0031-6-1234-5678'), true)
  assert.equal(phoneMatches('+31612345678', '+31687654321'), false)
})

test('a short or missing phone number never matches', () => {
  assert.equal(phoneMatches('+31612345678', ''), false)
  assert.equal(phoneMatches(null, '0612345678'), false)
  assert.equal(phoneMatches('12345', '12345'), false)
})
