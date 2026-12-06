import { test } from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import {
  parseOrderErrorMail, orderErrorTitle, occurrencePlan, shouldResolve, pickAlternatives, variantLabel,
  addressExamples, orderLanguage, orderErrorPromptContext, matchConversation, followUp, orderMessageMode,
  fixAddressErrorMessage, orderErrorAccountId, ORDER_ERRORS_SCHEMA, recordOrderErrorMailIn, absorbHiddenOrderErrorConversation,
  type ShippingFields, type ParsedOrderError,
} from '../lib/order-error.ts'
import { RETURNS_SCHEMA } from '../lib/returns.ts'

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
  ], ['SR020406'])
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

test('orderMessageMode: first message, a reminder after our own unanswered message, or a reply', () => {
  const firstSeen = '2026-12-04T11:47:00Z'
  assert.equal(orderMessageMode({ inbound: [], outbound: [], firstSeen }), 'first')
  assert.equal(orderMessageMode({ inbound: ['2026-11-01 10:00:00'], outbound: ['2026-11-01 11:00:00'], firstSeen }), 'first')
  assert.equal(orderMessageMode({ inbound: [], outbound: ['2026-12-04 13:00:00'], firstSeen }), 'reminder')
  assert.equal(orderMessageMode({ inbound: ['2026-12-04 14:00:00'], outbound: ['2026-12-04 13:00:00'], firstSeen }), 'reply')
})

test('alternatives leave out every SKU the fulfilment centre flagged', () => {
  const v = (sku: string, q: number) => ({ id: 1, sku, attributes: [{ name: 'Kleur', option: sku }], stock_status: 'instock', stock_quantity: q, permalink: '' })
  assert.deepEqual(pickAlternatives('Rope', [v('A', 5), v('B', 9), v('C', 2)], ['A', 'B']).map(a => a.sku), ['C'])
})

test('a line break before JSON: still splits the message from the order', () => {
  const p = parseOrderErrorMail('Melding SRS: ERROR SRS', '66417 error: SR_SR020406\nJSON: {"number":"COM2613001"}')!
  assert.deepEqual(p.skus, ['SR020406'])
  assert.equal(p.message, 'SR_SR020406')
  assert.equal(p.orderNumber, 'COM2613001')
})

test('numeric HTML entities are decoded', () => {
  const p = parseOrderErrorMail('Melding SRS: ERROR SRS', '1 error: SR_X JSON: {&#34;number&#34;:&#x22;COM7&#x22;}')!
  assert.equal(p.orderNumber, 'COM7')
})

test('fix-address errors are Dutch; a timeout says the change may have gone through', () => {
  assert.match(fixAddressErrorMessage('The operation was aborted due to timeout'), /Controleer de bestelling/)
  assert.match(fixAddressErrorMessage('fetch failed'), /Controleer de bestelling/)
  assert.equal(fixAddressErrorMessage('WooCommerce API error: 500'), 'WooCommerce gaf een fout (500). Het adres is niet aangepast.')
  assert.equal(fixAddressErrorMessage('WooCommerce API error: 400 (Ongeldig land)'), 'WooCommerce gaf een fout (400: Ongeldig land). Het adres is niet aangepast.')
  const dutch = 'De WooCommerce-sleutel mag geen bestellingen aanpassen. Zet hem in WordPress op Lezen/Schrijven.'
  assert.equal(fixAddressErrorMessage(dutch), dutch)
})

test('the first mail about an order error goes from the account that reads the order errors', () => {
  const accounts = [
    { id: 1, enabled: 1, order_error_mailbox: '' },
    { id: 2, enabled: 0, order_error_mailbox: 'Labels/Order Error' },
    { id: 3, enabled: 1, order_error_mailbox: 'Labels/Order Error' },
  ]
  assert.equal(orderErrorAccountId(accounts), 3)
  assert.equal(orderErrorAccountId([{ id: 1, enabled: 1, order_error_mailbox: '' }]), null)
})

function storeDb() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE conversations (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_email TEXT, customer_phone TEXT);
    CREATE UNIQUE INDEX idx_conversations_email ON conversations(customer_email) WHERE customer_email IS NOT NULL;
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id INTEGER NOT NULL);
    CREATE TABLE customer_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id INTEGER NOT NULL, wc_order_id INTEGER NOT NULL,
      order_number TEXT NOT NULL, UNIQUE(conversation_id, wc_order_id));
  `)
  db.exec(ORDER_ERRORS_SCHEMA)
  db.exec(RETURNS_SCHEMA)
  return db
}

const mail = (message = 'SR_SR020406', skus = ['SR020406']): ParsedOrderError =>
  ({ wcOrderId: 66417, orderNumber: 'COM2613001', kind: 'stock', message, skus, order: null })

test('storage: the same mail twice counts once, a repeat counts on the same item', () => {
  const db = storeDb()
  const first = recordOrderErrorMailIn(db, mail(), '<a@x>', '2026-12-04T08:47:00Z')!
  assert.deepEqual(first, { id: first.id, created: true, process: true, push: true })
  assert.equal(recordOrderErrorMailIn(db, mail(), '<a@x>', '2026-12-04T08:47:00Z'), null)
  const again = recordOrderErrorMailIn(db, mail(), '<b@x>', '2026-12-04T11:47:00Z')!
  assert.equal(again.id, first.id)
  assert.equal(again.created, false)
  assert.equal(again.push, false)
  const row = db.prepare('SELECT occurrences, last_seen FROM order_errors WHERE id = ?').get(first.id) as { occurrences: number; last_seen: string }
  assert.deepEqual(row, { occurrences: 2, last_seen: '2026-12-04T11:47:00Z' })
})

test('storage: back after a fix reopens, after the end a new item starts', () => {
  const db = storeDb()
  const first = recordOrderErrorMailIn(db, mail(), '<a@x>', '2026-12-04T08:47:00Z')!
  db.prepare("UPDATE order_errors SET status = 'fixed', seen = 1, order_data = '{}' WHERE id = ?").run(first.id)
  const back = recordOrderErrorMailIn(db, mail(), '<b@x>', '2026-12-04T11:47:00Z')!
  assert.deepEqual({ id: back.id, process: back.process, push: back.push }, { id: first.id, process: true, push: false })
  assert.deepEqual(db.prepare('SELECT status, reopened, seen FROM order_errors WHERE id = ?').get(first.id), { status: 'open', reopened: 1, seen: 0 })
  db.prepare("UPDATE order_errors SET status = 'resolved' WHERE id = ?").run(first.id)
  const fresh = recordOrderErrorMailIn(db, mail(), '<c@x>', '2026-12-05T08:47:00Z')!
  assert.notEqual(fresh.id, first.id)
  assert.equal(fresh.push, true)
})

test('storage: a repeat with another SKU is processed again without a push', () => {
  const db = storeDb()
  const first = recordOrderErrorMailIn(db, mail(), '<a@x>', '2026-12-04T08:47:00Z')!
  db.prepare("UPDATE order_errors SET order_data = '{}' WHERE id = ?").run(first.id)
  const other = recordOrderErrorMailIn(db, mail('SR_SR020405', ['SR020405']), '<b@x>', '2026-12-04T11:47:00Z')!
  assert.deepEqual({ process: other.process, push: other.push }, { process: true, push: false })
  assert.equal((db.prepare('SELECT skus FROM order_errors WHERE id = ?').get(first.id) as { skus: string }).skus, '["SR020405"]')
})

test('a hidden order-error conversation gives its email and order errors to the conversation that takes the order', () => {
  const db = storeDb()
  const hidden = Number(db.prepare("INSERT INTO conversations (customer_email) VALUES ('chpr@arcor.de')").run().lastInsertRowid)
  const whatsapp = Number(db.prepare("INSERT INTO conversations (customer_phone) VALUES ('+4915112345678')").run().lastInsertRowid)
  db.prepare("INSERT INTO messages (conversation_id) VALUES (?)").run(whatsapp)
  db.prepare("INSERT INTO customer_orders (conversation_id, wc_order_id, order_number) VALUES (?, 66536, 'COM2613099')").run(hidden)
  db.prepare("INSERT INTO customer_orders (conversation_id, wc_order_id, order_number) VALUES (?, 66536, 'COM2613099')").run(whatsapp)
  const item = recordOrderErrorMailIn(db, { ...mail(), wcOrderId: 66536 }, '<a@x>', '2026-12-04T08:47:00Z')!
  db.prepare('UPDATE order_errors SET conversation_id = ? WHERE id = ?').run(hidden, item.id)

  assert.equal(absorbHiddenOrderErrorConversation(db, 'chpr@arcor.de', whatsapp), true)
  assert.equal(db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(hidden), undefined)
  assert.equal((db.prepare('SELECT conversation_id FROM order_errors WHERE id = ?').get(item.id) as { conversation_id: number }).conversation_id, whatsapp)
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM customer_orders').get() as { n: number }).n, 1)
})

test('a conversation with messages is never absorbed', () => {
  const db = storeDb()
  const real = Number(db.prepare("INSERT INTO conversations (customer_email) VALUES ('a@b.c')").run().lastInsertRowid)
  db.prepare("INSERT INTO messages (conversation_id) VALUES (?)").run(real)
  const item = recordOrderErrorMailIn(db, mail(), '<a@x>', '2026-12-04T08:47:00Z')!
  db.prepare('UPDATE order_errors SET conversation_id = ? WHERE id = ?').run(real, item.id)
  const other = Number(db.prepare("INSERT INTO conversations (customer_phone) VALUES ('+311')").run().lastInsertRowid)
  assert.equal(absorbHiddenOrderErrorConversation(db, 'a@b.c', other), false)
  assert.ok(db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(real))
})
