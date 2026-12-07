import { test } from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import {
  firestoreValue, parseReturnItem, RETURNS_SCHEMA, recordReturnLineIn, planRefund, refundTotal, refundRequest,
  refundErrorMessage, returnTitle, returnPromptContext, claimRefundIn, finishRefundIn,
  refundUncertain, overOpen, refundedByLine, refundConflicts, returnFollowUp,
} from '../lib/returns.ts'
import { ORDER_ERRORS_SCHEMA, absorbHiddenOrderErrorConversation } from '../lib/order-error.ts'
import type { WcOrder } from '../lib/woocommerce.ts'

const REASON = "Niet afgehaald bij afhaalpunt / Not collected at pick-up point / Non récupéré au point d'enlèvement"

const doc = (name: string, sku: string, extra: Record<string, unknown> = {}) => ({
  name: `projects/ff-fulfilment/databases/(default)/documents/stock_channel/SR/returnitems/${name}`,
  fields: {
    sku, quantity: 1, comment: '', returnDate: '2026-11-05T14:24:33.917Z', returnReason: REASON, returnReasonId: 65,
    orderType: 'srn_orders', externalOrderNumber: 'SRS65667', type: 'RETOUR', id: 7546018, ...extra,
  },
})

test('Firestore REST values decode to plain values', () => {
  assert.deepEqual(firestoreValue({ mapValue: { fields: { a: { integerValue: '3' }, b: { doubleValue: 1.5 }, c: { nullValue: null } } } }), { a: 3, b: 1.5, c: null })
  assert.deepEqual(firestoreValue({ arrayValue: { values: [{ stringValue: 'x' }, { timestampValue: '2026-11-05T14:24:33.917Z' }] } }), ['x', '2026-11-05T14:24:33.917Z'])
})

test('a return line from Bee gives the order, the SKU without SR_ and the Dutch reason', () => {
  const line = parseReturnItem(doc('15968', 'SR_RES011206'))!
  assert.equal(line.beeDocId, '15968')
  assert.equal(line.beeId, 7546018)
  assert.equal(line.wcOrderId, 65667)
  assert.equal(line.externalOrder, 'SRS65667')
  assert.equal(line.sku, 'RES011206')
  assert.equal(line.quantity, 1)
  assert.equal(line.reason, 'Niet afgehaald bij afhaalpunt')
  assert.equal(line.damaged, false)
  assert.equal(line.returnedAt, '2026-11-05T14:24:33.917Z')
})

test('a damaged return is marked, an event return (SRH) has no web shop order', () => {
  assert.equal(parseReturnItem(doc('1', 'SR_X', { type: 'RETOUR_BESCHADIGD' }))!.damaged, true)
  assert.equal(parseReturnItem(doc('2', 'SR_X', { externalOrderNumber: 'SRH3' }))!.wcOrderId, null)
  assert.equal(parseReturnItem(doc('3', 'SR_X', { externalOrderNumber: 'SRH2026-20' }))!.wcOrderId, null)
  assert.equal(parseReturnItem({ name: 'x/4', fields: { sku: 'SR_X' } }), null)
})

function returnsDb() {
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

test('storage: the lines of one order become one return; a known line is skipped', () => {
  const db = returnsDb()
  const a = recordReturnLineIn(db, parseReturnItem(doc('05967', 'SR_SR080402', { returnDate: '2026-11-05T14:24:34.000Z' }))!)!
  const b = recordReturnLineIn(db, parseReturnItem(doc('15967', 'SR_SR080502'))!)!
  const c = recordReturnLineIn(db, parseReturnItem(doc('15968', 'SR_RES011206'))!)!
  assert.equal(a.created, true)
  assert.deepEqual([b.returnId, b.created, c.returnId, c.created], [a.returnId, false, a.returnId, false])
  assert.equal(recordReturnLineIn(db, parseReturnItem(doc('15968', 'SR_RES011206'))!), null)
  const row = db.prepare('SELECT wc_order_id, external_order, status, returned_at, reason FROM returns WHERE id = ?').get(a.returnId)
  assert.deepEqual(row, { wc_order_id: 65667, external_order: 'SRS65667', status: 'open', returned_at: '2026-11-05T14:24:33.917Z', reason: 'Niet afgehaald bij afhaalpunt' })
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM return_items WHERE return_id = ?').get(a.returnId) as { n: number }).n, 3)
})

test('storage: an event return is not stored; a line after the refund starts a new return', () => {
  const db = returnsDb()
  assert.equal(recordReturnLineIn(db, parseReturnItem(doc('1', 'SR_X', { externalOrderNumber: 'SRH3' }))!), null)
  const first = recordReturnLineIn(db, parseReturnItem(doc('2', 'SR_SR080402'))!)!
  db.prepare("UPDATE returns SET status = 'refunded' WHERE id = ?").run(first.returnId)
  const next = recordReturnLineIn(db, parseReturnItem(doc('3', 'SR_SR080502'))!)!
  assert.equal(next.created, true)
  assert.notEqual(next.returnId, first.returnId)
})

test('storage: a damaged line marks the whole return damaged', () => {
  const db = returnsDb()
  const a = recordReturnLineIn(db, parseReturnItem(doc('1', 'SR_SR080402'))!)!
  recordReturnLineIn(db, parseReturnItem(doc('2', 'SR_SR080502', { type: 'RETOUR_BESCHADIGD' }))!)
  assert.equal((db.prepare('SELECT damaged FROM returns WHERE id = ?').get(a.returnId) as { damaged: number }).damaged, 1)
})

// COM2612696: an RX Evo set (price on the main line, parts at €0) shipped to Italy
const setOrder = (): WcOrder => ({
  id: 65667, number: 'COM2612696', status: 'completed', total: '137.00', refunds: [],
  line_items: [
    { id: 54234, name: 'RX Evo FRE', sku: '', quantity: 1, total: '106.56', total_tax: '23.44', taxes: [{ id: 8, total: '23.44' }], bundled_by: '', bundled_items: [54235, 54236, 54237] },
    { id: 54235, name: 'RX Evo FRE handles', sku: 'SR080402', quantity: 1, total: '0.00', total_tax: '0.00', taxes: [{ id: 8, total: '0' }], bundled_by: 54234, bundled_items: [] },
    { id: 54236, name: 'RX Cable', sku: 'RES011206', quantity: 1, total: '0.00', total_tax: '0.00', taxes: [{ id: 8, total: '0' }], bundled_by: 54234, bundled_items: [] },
    { id: 54237, name: 'RX Rope Case', sku: 'SR080502', quantity: 1, total: '0.00', total_tax: '0.00', taxes: [{ id: 8, total: '0' }], bundled_by: 54234, bundled_items: [] },
  ],
  shipping_lines: [{ id: 54238, method_title: 'via Poste Italiane', total: '5.74', total_tax: '1.26', taxes: [{ id: 8, total: '1.26' }] }],
} as unknown as WcOrder)

const all = (p: ReturnType<typeof planRefund>) => ({ lineIds: p.lines.filter(l => l.checked).map(l => l.lineId), shipping: !!p.shipping?.checked })

test('refund plan: all parts of a set back is the whole set, the whole order and its shipping', () => {
  const plan = planRefund(setOrder(), [{ sku: 'SR080402', quantity: 1 }, { sku: 'SR080502', quantity: 1 }, { sku: 'RES011206', quantity: 1 }])
  const main = plan.lines.find(l => l.lineId === 54234)!
  assert.equal(main.checked, true)
  assert.equal(main.amount, 130)
  assert.equal(plan.fullOrder, true)
  assert.equal(plan.shipping!.checked, true)
  assert.equal(plan.shipping!.amount, 7)
  assert.equal(plan.maxRefundable, 137)
  assert.equal(refundTotal(plan, all(plan)), 137)
  const part = plan.lines.find(l => l.lineId === 54236)!
  assert.deepEqual([part.partOfSet, part.checked, part.amount], [true, false, 0])
})

test('refund plan: one part of a set back has no price of its own and checks nothing', () => {
  const plan = planRefund(setOrder(), [{ sku: 'SR080502', quantity: 1 }])
  assert.equal(plan.lines.find(l => l.lineId === 54234)!.checked, false)
  const part = plan.lines.find(l => l.lineId === 54237)!
  assert.equal(part.partOfSet, true)
  assert.ok(part.note)
  assert.equal(plan.fullOrder, false)
  assert.equal(plan.shipping!.checked, false)
  assert.equal(refundTotal(plan, all(plan)), 0)
  // Parts not returned are not listed
  assert.equal(plan.lines.some(l => l.lineId === 54235), false)
})

const twoLines = (): WcOrder => ({
  id: 1, number: 'COM1', status: 'completed', total: '55.00', refunds: [],
  line_items: [
    { id: 10, name: 'Jump Rope Mat', sku: 'ACC010301', quantity: 1, total: '33.06', total_tax: '6.94', taxes: [{ id: 3, total: '6.94' }] },
    { id: 11, name: 'Speed Rope', sku: 'SR020406', quantity: 2, total: '8.26', total_tax: '1.74', taxes: [{ id: 3, total: '1.74' }] },
  ],
  shipping_lines: [{ id: 12, method_title: 'via DHL', total: '4.13', total_tax: '0.87', taxes: [{ id: 3, total: '0.87' }] }],
} as unknown as WcOrder)

test('refund plan: one line of two back checks only that line, no shipping', () => {
  const plan = planRefund(twoLines(), [{ sku: 'ACC010301', quantity: 1 }])
  assert.deepEqual(plan.lines.map(l => [l.lineId, l.checked]), [[10, true], [11, false]])
  assert.equal(plan.fullOrder, false)
  assert.equal(plan.shipping!.checked, false)
  assert.equal(refundTotal(plan, all(plan)), 40)
})

test('refund plan: part of a quantity back refunds that part', () => {
  const plan = planRefund(twoLines(), [{ sku: 'SR020406', quantity: 1 }])
  const line = plan.lines.find(l => l.lineId === 11)!
  assert.deepEqual([line.qty, line.amount, line.checked], [1, 5, true])
})

test('refund plan: never more than is still open; after an earlier refund nothing is pre-checked', () => {
  const order = { ...twoLines(), refunds: [{ id: 99, total: '-20.00' }] } as unknown as WcOrder
  const plan = planRefund(order, [{ sku: 'ACC010301', quantity: 1 }, { sku: 'SR020406', quantity: 2 }])
  assert.equal(plan.refunded, 20)
  assert.equal(plan.maxRefundable, 35)
  assert.equal(plan.lines.some(l => l.checked), false)
  assert.equal(plan.shipping!.checked, false)
  // More than is still open is not capped silently: the refund is refused
  assert.equal(refundTotal(plan, { lineIds: [10, 11], shipping: true }), 55)
  assert.equal(overOpen(plan, { lineIds: [10, 11], shipping: true }), true)
  assert.equal(overOpen(plan, { lineIds: [11], shipping: true }), false)
})

// WooCommerce GET orders/{id}/refunds: refund lines point at the order line in _refunded_item_id
const earlierRefunds = [
  { id: 99, amount: '40.00', line_items: [{ id: 501, quantity: -1, meta_data: [{ key: '_refunded_item_id', value: '10' }] }], shipping_lines: [] },
  { id: 98, amount: '5.00', line_items: [{ id: 502, quantity: -1, meta_data: [{ key: '_refunded_item_id', value: 11 }] }],
    shipping_lines: [{ id: 503, total: '-4.13', meta_data: [{ key: '_refunded_item_id', value: '12' }] }] },
]

test('already refunded quantities per order line, shipping included', () => {
  const m = refundedByLine(earlierRefunds)
  assert.equal(m.get(10), 1)
  assert.equal(m.get(11), 1)
  assert.equal(m.get(12), 1)
  assert.equal(m.get(13), undefined)
})

test('a line refunded earlier (in WordPress, or by a refund whose answer never came) cannot be refunded again', () => {
  const plan = planRefund(twoLines(), [{ sku: 'ACC010301', quantity: 1 }, { sku: 'SR020406', quantity: 1 }])
  const refunded = refundedByLine(earlierRefunds)
  assert.deepEqual(refundConflicts(plan, { lineIds: [10], shipping: false }, refunded), ['Jump Rope Mat'])
  // One of two speed ropes refunded; the one that came back is still open
  assert.deepEqual(refundConflicts(plan, { lineIds: [11], shipping: false }, refunded), [])
  assert.deepEqual(refundConflicts(plan, { lineIds: [], shipping: true }, refunded), ['Verzendkosten'])
  assert.deepEqual(refundConflicts(plan, { lineIds: [11], shipping: false }, new Map()), [])
})

test('a recent return pushes once and brings a conversation with messages back once, until both are done', () => {
  const base = { recent: true, pushed: false, bumped: false, linked: true, hasMessages: true }
  assert.deepEqual(returnFollowUp(base), { bump: true, push: true })
  // A run that stopped after linking (restart, error) leaves them undone: the next run does them
  assert.deepEqual(returnFollowUp({ ...base, pushed: true }), { bump: true, push: false })
  assert.deepEqual(returnFollowUp({ ...base, bumped: true }), { bump: false, push: true })
  assert.deepEqual(returnFollowUp({ ...base, pushed: true, bumped: true }), { bump: false, push: false })
  // Not linked yet, or only to a hidden conversation without messages: a push, the list row shows it
  assert.deepEqual(returnFollowUp({ ...base, linked: false, hasMessages: false }), { bump: false, push: true })
  assert.deepEqual(returnFollowUp({ ...base, hasMessages: false }), { bump: false, push: true })
  // Old returns (the first run's backlog) never bump old conversations to the top or push
  assert.deepEqual(returnFollowUp({ ...base, recent: false }), { bump: false, push: false })
})

test('the refund request pays back through the provider, without restocking, shipping as a line', () => {
  const plan = planRefund(setOrder(), [{ sku: 'SR080402', quantity: 1 }, { sku: 'SR080502', quantity: 1 }, { sku: 'RES011206', quantity: 1 }])
  const body = refundRequest(plan, all(plan), 'Retour ontvangen bij Bee (Niet afgehaald bij afhaalpunt)') as Record<string, unknown>
  assert.equal(body.amount, '137.00')
  assert.equal(body.api_refund, true)
  assert.equal(body.api_restock, false)
  assert.equal(body.reason, 'Retour ontvangen bij Bee (Niet afgehaald bij afhaalpunt)')
  assert.deepEqual(body.line_items, [
    { id: 54234, quantity: 1, refund_total: '106.56', refund_tax: [{ id: 8, refund_total: '23.44' }] },
    { id: 54238, refund_total: '5.74', refund_tax: [{ id: 8, refund_total: '1.26' }] },
  ])
})

test('refund errors in Dutch: no answer, an API error, our own message', () => {
  assert.match(refundErrorMessage('The operation was aborted due to timeout'), /reageerde niet.*kan toch zijn gedaan/)
  assert.equal(refundErrorMessage('WooCommerce API error: 500 (Refund failed)'), 'WooCommerce gaf een fout (500: Refund failed). Er is niets terugbetaald.')
  assert.equal(refundErrorMessage('De WooCommerce-sleutel mag geen terugbetalingen doen.'), 'De WooCommerce-sleutel mag geen terugbetalingen doen.')
})

test('an answer from a proxy (5xx without a WooCommerce message) is uncertain, like a timeout', () => {
  assert.equal(refundUncertain('The operation was aborted due to timeout'), true)
  assert.equal(refundUncertain('WooCommerce API error: 504'), true)
  assert.equal(refundUncertain('WooCommerce API error: 502'), true)
  assert.match(refundErrorMessage('WooCommerce API error: 504'), /kan toch zijn gedaan/)
  // WooCommerce itself said the provider refused: nothing happened
  assert.equal(refundUncertain('WooCommerce API error: 500 (Refund failed)'), false)
  assert.equal(refundUncertain('WooCommerce API error: 400 (Invalid refund amount)'), false)
})

test('title and AI context', () => {
  assert.equal(returnTitle('COM2612696'), 'Retour ontvangen voor COM2612696')
  const ctx = returnPromptContext({ orderNumber: 'COM2612696', items: [{ name: 'RX Cable', quantity: 1 }], reason: 'Niet afgehaald bij afhaalpunt', damaged: false, status: 'open', refundAmount: null })
  assert.match(ctx, /COM2612696/)
  assert.match(ctx, /1× RX Cable/)
  assert.match(ctx, /not refunded yet/i)
  assert.match(returnPromptContext({ orderNumber: 'X', items: [], reason: 'Kapot', damaged: true, status: 'refunded', refundAmount: 137 }), /€137\.00/)
})

test('a hidden conversation made for a return hands its return over', () => {
  const db = returnsDb()
  const hidden = Number(db.prepare("INSERT INTO conversations (customer_email) VALUES ('k@x.it')").run().lastInsertRowid)
  const real = Number(db.prepare("INSERT INTO conversations (customer_phone) VALUES ('+39333')").run().lastInsertRowid)
  db.prepare('INSERT INTO messages (conversation_id) VALUES (?)').run(real)
  const r = recordReturnLineIn(db, parseReturnItem(doc('1', 'SR_SR080402'))!)!
  db.prepare('UPDATE returns SET conversation_id = ? WHERE id = ?').run(hidden, r.returnId)
  assert.equal(absorbHiddenOrderErrorConversation(db, 'k@x.it', real), true)
  assert.equal((db.prepare('SELECT conversation_id FROM returns WHERE id = ?').get(r.returnId) as { conversation_id: number }).conversation_id, real)
  assert.equal(db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(hidden), undefined)
})

test('refund lock: a second click or tab gets no lock while the first runs; a stuck lock frees after 10 minutes', () => {
  const db = returnsDb()
  const r = recordReturnLineIn(db, parseReturnItem(doc('1', 'SR_SR080402'))!)!
  assert.equal(claimRefundIn(db, r.returnId, '2026-12-06T10:00:00.000Z'), true)
  assert.equal(claimRefundIn(db, r.returnId, '2026-12-06T10:00:01.000Z'), false)
  assert.equal(claimRefundIn(db, r.returnId, '2026-12-06T10:09:59.000Z'), false)
  assert.equal(claimRefundIn(db, r.returnId, '2026-12-06T10:10:01.000Z'), true)
})

test('refund lock: done marks it refunded and no lock is given again; a failure frees the lock', () => {
  const db = returnsDb()
  const r = recordReturnLineIn(db, parseReturnItem(doc('1', 'SR_SR080402'))!)!
  assert.equal(claimRefundIn(db, r.returnId, '2026-12-06T10:00:00.000Z'), true)
  finishRefundIn(db, r.returnId, null)
  assert.equal(claimRefundIn(db, r.returnId, '2026-12-06T10:00:01.000Z'), true)
  finishRefundIn(db, r.returnId, { id: 777, amount: 137, at: '2026-12-06T10:00:05.000Z' })
  assert.deepEqual(db.prepare('SELECT status, refund_id, refund_amount, refunded_at, refunding_since FROM returns WHERE id = ?').get(r.returnId),
    { status: 'refunded', refund_id: 777, refund_amount: 137, refunded_at: '2026-12-06T10:00:05.000Z', refunding_since: null })
  assert.equal(claimRefundIn(db, r.returnId, '2026-12-06T11:00:00.000Z'), false)
})
