import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DATA_POINTS, isDataPoint, fillDataPoints, checkButtonText, firstNameFrom } from '../lib/template-fields.ts'

const order = (number: string, dateCreated: string, firstName: string, links: string[] = []) => ({
  number, dateCreated,
  billing: { first_name: firstName },
  shipping: { first_name: '' },
  tracking: links.map((l, i) => ({ tracking_number: `3S${i}`, tracking_link: l })),
})

const vars = [
  { key: '1', source: 'first_name' as const },
  { key: '2', source: 'order_number' as const },
  { key: '3', source: 'tracking_link' as const },
  { key: '4', source: null },
]

test('the data points a variable can mean', () => {
  assert.deepEqual(DATA_POINTS.map(d => d.value), ['first_name', 'order_number', 'tracking_link'])
  assert.equal(isDataPoint('order_number'), true)
  assert.equal(isDataPoint('email'), false)
  assert.equal(isDataPoint(null), false)
})

test('values come from the newest order; a free variable stays empty', () => {
  const orders = [
    order('COM100', '2026-10-01T10:00:00', 'Piet', ['https://old.example/track']),
    order('COM200', '2026-12-01T10:00:00', 'sanne', ['https://jouw.postnl.nl/1', 'https://jouw.postnl.nl/2']),
  ]
  const { values, notes } = fillDataPoints(vars, orders, 'Sanne de Vries')
  assert.deepEqual(values, { '1': 'Sanne', '2': 'COM200', '3': 'https://jouw.postnl.nl/2', '4': '' })
  assert.match(notes['1'], /COM200/)
  assert.match(notes['2'], /COM200/)
  assert.match(notes['3'], /COM200/)
  assert.equal(notes['4'], undefined)
})

test('without a tracking link on the newest order the link stays empty, with a note', () => {
  const orders = [order('COM100', '2026-10-01', 'Piet', ['https://old.example/track']), order('COM200', '2026-12-01', 'Sanne')]
  const { values, notes } = fillDataPoints(vars, orders, null)
  assert.equal(values['3'], '')
  assert.match(notes['3'], /COM200/)
  assert.match(notes['3'], /zelf/)
})

test('without orders the first name comes from the conversation name; the rest stays empty', () => {
  const { values, notes } = fillDataPoints(vars, [], 'jan-willem Jansen')
  assert.deepEqual(values, { '1': 'Jan-Willem', '2': '', '3': '', '4': '' })
  assert.match(notes['1'], /gesprek/)
  assert.match(notes['2'], /Geen bestelling/)
})

test('a phone number as conversation name gives no first name', () => {
  const { values, notes } = fillDataPoints([{ key: '1', source: 'first_name' }], [], '+31 6 12345678')
  assert.equal(values['1'], '')
  assert.match(notes['1'], /zelf/)
})

test('a first name is capitalised only when written all in one case', () => {
  assert.equal(firstNameFrom('sanne'), 'Sanne')
  assert.equal(firstNameFrom('SANNE'), 'Sanne')
  assert.equal(firstNameFrom('  McKenzie '), 'McKenzie')
  assert.equal(firstNameFrom('anne marie'), 'Anne Marie')
  assert.equal(firstNameFrom(''), '')
})

test('a quick-reply button text: at most 25 characters, one line, no variables', () => {
  assert.equal(checkButtonText('Ik heb nog een vraag'), null)
  assert.match(checkButtonText('Ik heb nog een vraag over mijn bestelling') || '', /25/)
  assert.match(checkButtonText('Vraag over {{1}}') || '', /variabele/)
  assert.match(checkButtonText('Ja\nNee') || '', /regel/)
  assert.match(checkButtonText('   ') || '', /leeg/)
})
