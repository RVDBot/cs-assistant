import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recentOrders, needsLiveStatus, shippedDate, ordersPromptContext, type PromptOrder } from '../lib/order-context.ts'

const address = { first_name: 'Jan', last_name: 'Jansen', address_1: 'Dorpsstraat 1', address_2: '', postcode: '1234 AB', city: 'Utrecht', country: 'NL' }

function order(number: string, dateCreated: string, extra: Partial<PromptOrder> = {}): PromptOrder {
  return {
    number,
    status: 'completed',
    statusLabel: 'Afgehandeld',
    dateCreated,
    billing: { ...address, email: 'jan@gmail.com' },
    shipping: { ...address },
    items: [{ name: 'Speed Rope Pro - L', quantity: 1 }],
    tracking: [],
    ...extra,
  }
}

const now = new Date('2026-12-07T12:00:00Z')

test('recent orders come newest first, at most five', () => {
  const orders = ['01', '02', '03', '04', '05', '06'].map(d => order(`COM${d}`, `2026-12-${d}T10:00:00`))
  assert.deepEqual(recentOrders(orders, now).map(o => o.number), ['COM06', 'COM05', 'COM04', 'COM03', 'COM02'])
})

test('orders older than 120 days are left out', () => {
  const orders = [order('COM1', '2026-12-01T10:00:00'), order('COM2', '2026-06-01T10:00:00')]
  assert.deepEqual(recentOrders(orders, now).map(o => o.number), ['COM1'])
})

test('with only old orders the newest one is still shown', () => {
  const orders = [order('COM1', '2026-03-01T10:00:00'), order('COM2', '2026-05-01T10:00:00')]
  assert.deepEqual(recentOrders(orders, now).map(o => o.number), ['COM2'])
})

test('the live status is checked for a parcel from the last 60 days only', () => {
  const tracking = [{ tracking_provider: 'PostNL', tracking_number: '3SABC123456', tracking_link: '', date_shipped: '' }]
  assert.equal(needsLiveStatus(order('COM1', '2026-12-01T10:00:00', { tracking }), now), true)
  assert.equal(needsLiveStatus(order('COM1', '2026-09-01T10:00:00', { tracking }), now), false)
  assert.equal(needsLiveStatus(order('COM1', '2026-12-01T10:00:00'), now), false)
})

test('the ship date is read from unix seconds or a date', () => {
  assert.equal(shippedDate('1796900000'), '2026-12-10')
  assert.equal(shippedDate('2026-12-03'), '2026-12-03')
  assert.equal(shippedDate(''), null)
  assert.equal(shippedDate('soon'), null)
})

test('no orders: the AI is told none were found', () => {
  const text = ordersPromptContext([], {}, null)
  assert.match(text, /No orders found/)
})

test('an order shows number, date, status, products and address', () => {
  const text = ordersPromptContext([order('COM2613099', '2026-12-02T10:00:00')], {}, null)
  assert.match(text, /COM2613099/)
  assert.match(text, /2026-12-02/)
  assert.match(text, /Afgehandeld \(completed\)/)
  assert.match(text, /1× Speed Rope Pro - L/)
  assert.match(text, /Dorpsstraat 1, 1234 AB Utrecht, NL/)
  assert.match(text, /No tracking code yet/)
})

test('a parcel shows carrier, code, ship date and link', () => {
  const tracking = [{ tracking_provider: 'PostNL', tracking_number: '3SABC123456', tracking_link: 'https://postnl.nl/tracktrace/?B=3SABC123456', date_shipped: '2026-12-03' }]
  const text = ordersPromptContext([order('COM1', '2026-12-02T10:00:00', { tracking })], {}, null)
  assert.match(text, /PostNL 3SABC123456, shipped 2026-12-03, link https:\/\/postnl\.nl\/tracktrace\/\?B=3SABC123456/)
})

test('the live status: delivered, on its way with a window, or unknown', () => {
  const tracking = [{ tracking_provider: 'PostNL', tracking_number: '3SABC', tracking_link: '', date_shipped: '' }]
  const o = [order('COM1', '2026-12-02T10:00:00', { tracking })]
  assert.match(ordersPromptContext(o, { '3SABC': { delivered: true, deliveredAt: '2026-12-05T14:12:00+01:00', phase: 'Pakket is bezorgd', lastEvent: null, expected: null } }, null),
    /Live status: delivered at 2026-12-05T14:12:00\+01:00/)
  const moving = ordersPromptContext(o, { '3SABC': { delivered: false, deliveredAt: null, phase: 'Pakket is gesorteerd',
    lastEvent: { at: '2026-12-04T06:00:00+01:00', text: 'Zending is gesorteerd' },
    expected: { start: '2026-12-04T12:00:00+01:00', end: '2026-12-04T14:00:00+01:00' } } }, null)
  assert.match(moving, /Live status: not delivered yet — Pakket is gesorteerd; latest scan "Zending is gesorteerd" at 2026-12-04T06:00:00\+01:00; expected between 2026-12-04T12:00:00\+01:00 and 2026-12-04T14:00:00\+01:00/)
  assert.match(ordersPromptContext(o, { '3SABC': null }, null), /Live status: unknown/)
  assert.doesNotMatch(ordersPromptContext(o, {}, null), /Live status/)
})

test('an e-mail address in the order that differs from the one the customer writes from is flagged', () => {
  const o = [order('COM1', '2026-12-02T10:00:00', { billing: { ...address, email: 'jan@gmial.com' } })]
  const text = ordersPromptContext(o, {}, 'jan@gmail.com')
  assert.match(text, /The customer writes from: jan@gmail\.com/)
  assert.match(text, /E-mail address in the order: jan@gmial\.com \(differs from the address the customer writes from\)/)
})

test('the same address in other capitals is not flagged', () => {
  const text = ordersPromptContext([order('COM1', '2026-12-02T10:00:00')], {}, 'Jan@Gmail.com')
  assert.match(text, /E-mail address in the order: jan@gmail\.com/)
  assert.doesNotMatch(text, /differs/)
})

test('a tracking page that could be read is given as text', () => {
  const tracking = [{ tracking_provider: 'Colis Privé', tracking_number: 'CP123', tracking_link: 'https://www.colisprive.com/x?numColis=CP123', date_shipped: '' }]
  const text = ordersPromptContext([order('COM1', '2026-12-02T10:00:00', { tracking })], {}, null, { CP123: 'Votre colis a été livré le 5 décembre' })
  assert.match(text, /Tracking page text \(read just now\): "Votre colis a été livré le 5 décembre"/)
})

test('a tracking page that could not be read gives an unknown status', () => {
  const tracking = [{ tracking_provider: 'Colis Privé', tracking_number: 'CP123', tracking_link: 'https://www.colisprive.com/x?numColis=CP123', date_shipped: '' }]
  const text = ordersPromptContext([order('COM1', '2026-12-02T10:00:00', { tracking })], {}, null, { CP123: null })
  assert.match(text, /Live status: unknown \(the tracking page could not be read\)/)
})

test('without a carrier name the site of the tracking link names the carrier', () => {
  const tracking = [{ tracking_provider: '', tracking_number: 'Q75', tracking_link: 'https://www.colisprive.com/moncolis/pages/detailColis.aspx?numColis=Q75', date_shipped: '' }]
  assert.match(ordersPromptContext([order('COM1', '2026-12-02T10:00:00', { tracking })], {}, null), /Parcel: colisprive\.com Q75/)
})

test('the ship date stored as a number (as the shop does) is read too', () => {
  assert.equal(shippedDate(1796900000 as unknown as string), '2026-12-10')
})

test('tracking details stored as numbers do not break the context', () => {
  const tracking = [{ tracking_provider: 'PostNL', tracking_number: 375123 as unknown as string, tracking_link: '', date_shipped: 1796900000 as unknown as string }]
  const text = ordersPromptContext([order('COM1', '2026-12-02T10:00:00', { tracking })], {}, 'jan@gmail.com')
  assert.match(text, /PostNL 375123, shipped 2026-12-10/)
})
