import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseOrderErrorMail, orderErrorTitle, occurrencePlan, shouldResolve, pickAlternatives, variantLabel,
  addressExamples, orderLanguage, orderErrorPromptContext, matchConversation, followUp, isFirstMessage, type ShippingFields,
} from '../lib/order-error.ts'

const json = '{"id":66536,"number":"COM2613099","status":"processing","shipping":{"address_1":"Schölkestr 5 1 Etage ","country":"DE"}}'

test('an address error gives the order, the kind and the literal message', () => {
  const p = parseOrderErrorMail('Melding SRS: ERROR SRS', `66536 error: AddressError::001:: Invalid shipping address: Schölkestr 5 1 Etage , 38118, Braunschweig JSON: ${json}`)!
  assert.equal(p.wcOrderId, 66536)
  assert.equal(p.orderNumber, 'COM2613099')
  assert.equal(p.kind, 'address')
  assert.equal(p.message, 'AddressError::001:: Invalid shipping address: Schölkestr 5 1 Etage , 38118, Braunschweig')
  assert.equal((p.order as { id: number }).id, 66536)
})

test('a stock error lists every SKU without the SR_ prefix', () => {
  const p = parseOrderErrorMail('Melding SRS: ERROR SRD', '57121 error: SR_RES010100,SR_SR020406 JSON: {"number":"COM2506094"}')!
  assert.equal(p.kind, 'stock')
  assert.deepEqual(p.skus, ['RES010100', 'SR020406'])
})

test('a push failure and an unknown error are told apart', () => {
  assert.equal(parseOrderErrorMail('Melding SRS: ERROR SRS', '1 error: ShippingOrderError::001:: Failed to push shipping order to fulfilment center JSON: {}')!.kind, 'push')
  assert.equal(parseOrderErrorMail('Melding SRS: ERROR SRS', '1 error: Something new JSON: {}')!.kind, 'unknown')
})

test('HTML-escaped and cut-off JSON still gives the head and the order number', () => {
  const p = parseOrderErrorMail('Melding SRS: ERROR SRS', '66536 error: SR_SR020406 JSON: {&quot;id&quot;:66536,&quot;number&quot;:&quot;COM2613099&quot;,&quot;meta_data&quot;:[{')!
  assert.equal(p.orderNumber, 'COM2613099')
  assert.equal(p.order, null)
  assert.deepEqual(p.skus, ['SR020406'])
})

test('a mail that is not an error mail gives null', () => {
  assert.equal(parseOrderErrorMail('Re: vraag', '66536 error: x JSON: {}'), null)
  assert.equal(parseOrderErrorMail('Melding SRS: ERROR SRS', 'geen order id'), null)
})

test('titles per kind', () => {
  assert.equal(orderErrorTitle('address', 'COM1'), 'Bestelling COM1 heeft een verkeerd adres')
  assert.equal(orderErrorTitle('stock', 'COM1'), 'Bestelling COM1 heeft een uitverkocht artikel')
  assert.equal(orderErrorTitle('push', 'COM1'), 'Bestelling COM1 kon niet naar het fulfilmentcentrum')
  assert.equal(orderErrorTitle('unknown', 'COM1'), 'Bestelling COM1 heeft een fout')
})

test('a repeat counts, a repeat after a fix reopens, after the end a new item starts', () => {
  assert.equal(occurrencePlan(null), 'create')
  assert.equal(occurrencePlan({ status: 'open' }), 'count')
  assert.equal(occurrencePlan({ status: 'fixed' }), 'reopen')
  assert.equal(occurrencePlan({ status: 'resolved' }), 'create')
  assert.equal(occurrencePlan({ status: 'dismissed' }), 'create')
})

test('resolved after 16 hours without a mail, or when the order is done', () => {
  const now = new Date('2026-12-06T12:00:00Z')
  assert.equal(shouldResolve({ status: 'fixed', last_seen: '2026-12-05T19:59:00Z' }, now, 'processing'), true)
  assert.equal(shouldResolve({ status: 'open', last_seen: '2026-12-05T21:00:00Z' }, now, 'processing'), false)
  assert.equal(shouldResolve({ status: 'open', last_seen: '2026-12-06T11:00:00Z' }, now, 'completed'), true)
  assert.equal(shouldResolve({ status: 'dismissed', last_seen: '2026-12-01T00:00:00Z' }, now, null), false)
})

test('alternatives: in stock, not the missing SKU, most stock first, unknown stock last', () => {
  const v = (sku: string, color: string, status: string, q: number | null) => ({
    id: 1, sku, attributes: [{ name: 'Kleur', option: color }], stock_status: status, stock_quantity: q, permalink: `https://x/${sku}`,
  })
  const alts = pickAlternatives('RPM Speed Rope 4.0 Session', [
    v('SR020406', 'Chili Pepper', 'outofstock', 0), v('SR020401', 'True Black', 'instock', 33), v('SR020402', 'Blue', 'instock', 80),
    v('SR020403', 'Red', 'instock', null), v('SR020404', 'Pink', 'instock', 0),
  ], 'SR020406')
  assert.deepEqual(alts.map(a => a.sku), ['SR020402', 'SR020401', 'SR020403'])
  assert.deepEqual(alts[0], { sku: 'SR020402', name: 'RPM Speed Rope 4.0 Session', variant: 'Blue', stock: 80, url: 'https://x/SR020402' })
})

test('variantLabel joins the options', () => {
  assert.equal(variantLabel([{ name: 'Kleur', option: 'Blue' }, { name: 'Lengte', option: '3m' }]), 'Blue / 3m')
})

test('address examples: same country with a second line or a house-number addition', () => {
  const o = (a1: string, a2: string, c: string, add = '') => ({
    shipping: { address_1: a1, address_2: a2, country: c },
    meta_data: add ? [{ key: '_shipping_house_number_addition', value: add }] : [],
  })
  assert.deepEqual(
    addressExamples([o('Brunnenstr 29', 'alte Fabrik', 'DE'), o('Obere Sitt 1 a', '', 'DE', 'a'), o('Hauptstr 1', '', 'DE'), o('Rue 1', 'Bat 2', 'FR')], 'DE'),
    [{ address_1: 'Brunnenstr 29', address_2: 'alte Fabrik' }, { address_1: 'Obere Sitt 1 a', address_2: '' }],
  )
})

test('order language: the shop language first, else the country', () => {
  assert.equal(orderLanguage('de', 'NL'), 'de')
  assert.equal(orderLanguage('', 'BE'), 'nl')
  assert.equal(orderLanguage(undefined, 'AT'), 'de')
  assert.equal(orderLanguage(null, 'US'), 'en')
})

test('the AI context names the alternatives and the applied address', () => {
  const stock = orderErrorPromptContext({
    kind: 'stock', message: 'SR_SR020406', orderNumber: 'COM1', status: 'open', current: null, fixedAddress: null,
    suggestion: { type: 'stock', items: [{ sku: 'SR020406', name: 'RPM Session', variant: 'Chili Pepper', quantity: 1, alternatives: [{ sku: 'SR020402', name: 'RPM Session', variant: 'Blue', stock: 80, url: '' }] }] },
  })
  assert.match(stock, /COM1/)
  assert.match(stock, /Chili Pepper/)
  assert.match(stock, /Blue/)
  assert.doesNotMatch(stock, /80/)
  const fixed: ShippingFields = { address_1: 'Schölkestr 5', address_2: '1 Etage', postcode: '38118', city: 'Braunschweig', country: 'DE' }
  assert.match(orderErrorPromptContext({ kind: 'address', message: 'x', orderNumber: 'COM2', status: 'fixed', current: fixed, suggestion: null, fixedAddress: fixed }), /Schölkestr 5/)
})

test('matchConversation prefers email, then phone by the last 9 digits', () => {
  const convs = [{ id: 1, customer_email: null, customer_phone: '+31612345678' }, { id: 2, customer_email: 'chpr@arcor.de', customer_phone: null }]
  assert.equal(matchConversation({ email: 'CHPR@arcor.de', phone: '' }, convs), 2)
  assert.equal(matchConversation({ email: 'x@y.z', phone: '06 12345678' }, convs), 1)
  assert.equal(matchConversation({ email: '', phone: '' }, convs), null)
})

test('followUp: a new item is processed with a push; a repeat refreshes when needed, never pushes', () => {
  assert.deepEqual(followUp({ plan: 'create', hadOrderData: false, messageChanged: false }), { process: true, push: true })
  assert.deepEqual(followUp({ plan: 'count', hadOrderData: true, messageChanged: false }), { process: false, push: false })
  assert.deepEqual(followUp({ plan: 'count', hadOrderData: false, messageChanged: false }), { process: true, push: false })
  assert.deepEqual(followUp({ plan: 'count', hadOrderData: true, messageChanged: true }), { process: true, push: false })
  assert.deepEqual(followUp({ plan: 'reopen', hadOrderData: true, messageChanged: false }), { process: true, push: false })
})

test('isFirstMessage: no customer message since the order error appeared', () => {
  const firstSeen = '2026-12-04T11:47:00Z'
  assert.equal(isFirstMessage([], firstSeen), true)
  assert.equal(isFirstMessage(['2026-11-01 10:00:00'], firstSeen), true)
  assert.equal(isFirstMessage(['2026-11-01 10:00:00', '2026-12-04 12:00:00'], firstSeen), false)
})
