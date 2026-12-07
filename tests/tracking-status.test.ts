import { test } from 'node:test'
import assert from 'node:assert/strict'
import { carrierOf, parsePostnl, parseDhl, postnlUrl, dhlUrl } from '../lib/tracking-status.ts'

test('the carrier comes from the provider name', () => {
  assert.equal(carrierOf('PostNL', 'X'), 'postnl')
  assert.equal(carrierOf('post nl', 'X'), 'postnl')
  assert.equal(carrierOf('DHL Parcel NL', 'X'), 'dhl')
  assert.equal(carrierOf('dhl', 'X'), 'dhl')
})

test('without a known provider the barcode decides', () => {
  assert.equal(carrierOf('', '3SABCD1234567'), 'postnl')
  assert.equal(carrierOf('custom', 'JVGL0612345678901234'), 'dhl')
  assert.equal(carrierOf('', 'JJD000390007770123456'), 'dhl')
  assert.equal(carrierOf('UPS', '1Z999AA10123456784'), null)
})

test('the PostNL address holds barcode, country and postcode', () => {
  assert.equal(postnlUrl('3SABC123', 'nl', '1234 ab'),
    'https://tracking.postnl.nl/track-and-trace/api/trackAndTrace/3SABC123-NL-1234AB?language=nl')
})

test('the DHL address holds barcode and postcode', () => {
  assert.equal(dhlUrl('JVGL123', '1234 ab'), 'https://api-gw.dhlparcel.nl/track-trace?key=JVGL123%2B1234AB')
})

test('a delivered PostNL parcel', () => {
  const json = { colli: { '3SABC': {
    isDelivered: true,
    deliveryDate: '2026-12-05T14:12:00+01:00',
    statusPhase: { index: 4, message: 'Pakket is bezorgd' },
    observations: [
      { observationDate: '2026-12-05T14:12:00+01:00', description: 'Zending is bezorgd' },
      { observationDate: '2026-12-05T08:01:00+01:00', description: 'Zending is onderweg' },
    ],
  } } }
  assert.deepEqual(parsePostnl(json, '3SABC'), {
    delivered: true,
    deliveredAt: '2026-12-05T14:12:00+01:00',
    phase: 'Pakket is bezorgd',
    lastEvent: { at: '2026-12-05T14:12:00+01:00', text: 'Zending is bezorgd' },
    expected: null,
  })
})

test('a PostNL parcel on its way, with the expected window', () => {
  const json = { colli: { '3SABC': {
    isDelivered: false,
    statusPhase: { message: 'Pakket is gesorteerd' },
    observations: [{ observationDate: '2026-12-04T06:00:00+01:00', description: 'Zending is gesorteerd' }],
    eta: { type: 'Specific', start: '2026-12-04T12:00:00+01:00', end: '2026-12-04T14:00:00+01:00' },
  } } }
  const s = parsePostnl(json, '3SABC')
  assert.equal(s?.delivered, false)
  assert.equal(s?.deliveredAt, null)
  assert.deepEqual(s?.expected, { start: '2026-12-04T12:00:00+01:00', end: '2026-12-04T14:00:00+01:00' })
})

test('PostNL under another key than asked: the only collo is used', () => {
  const json = { colli: { '3SABC-NL-1234AB': { isDelivered: false, statusPhase: { message: 'Onderweg' }, observations: [] } } }
  assert.equal(parsePostnl(json, '3SABC')?.phase, 'Onderweg')
  assert.equal(parsePostnl(json, '3SABC')?.lastEvent, null)
})

test('an unknown or broken PostNL answer gives no status', () => {
  assert.equal(parsePostnl({ colli: {} }, '3SABC'), null)
  assert.equal(parsePostnl(null, '3SABC'), null)
  assert.equal(parsePostnl('<html>', '3SABC'), null)
  assert.equal(parsePostnl({ colli: { '3SABC': 'x' } }, '3SABC'), null)
})

test('a delivered DHL parcel: the newest event is the last one', () => {
  const json = [{
    barcode: 'JVGL1',
    deliveredAt: '2026-12-05T13:12:00Z',
    events: [
      { category: 'DATA_RECEIVED', status: 'PRENOTIFICATION_RECEIVED', timestamp: '2026-12-03T10:00:00Z' },
      { category: 'DELIVERED', status: 'DELIVERED', timestamp: '2026-12-05T13:12:00Z' },
    ],
  }]
  assert.deepEqual(parseDhl(json), {
    delivered: true,
    deliveredAt: '2026-12-05T13:12:00Z',
    phase: 'DELIVERED',
    lastEvent: { at: '2026-12-05T13:12:00Z', text: 'DELIVERED' },
    expected: null,
  })
})

test('a DHL parcel on its way: the planned window from the newest event that has one', () => {
  const json = [{
    events: [
      { category: 'UNDERWAY', status: 'PARCEL_SORTED_AT_HUB', timestamp: '2026-12-04T05:00:00Z', plannedDeliveryTimeframe: '2026-12-04T13:00:00Z/2026-12-04T16:00:00Z' },
      { category: 'IN DELIVERY', status: 'OUT_FOR_DELIVERY', timestamp: '2026-12-04T08:00:00Z' },
    ],
  }]
  const s = parseDhl(json)
  assert.equal(s?.delivered, false)
  assert.equal(s?.phase, 'IN DELIVERY')
  assert.deepEqual(s?.lastEvent, { at: '2026-12-04T08:00:00Z', text: 'OUT_FOR_DELIVERY' })
  assert.deepEqual(s?.expected, { start: '2026-12-04T13:00:00Z', end: '2026-12-04T16:00:00Z' })
})

test('an unknown or broken DHL answer gives no status', () => {
  assert.equal(parseDhl([]), null)
  assert.equal(parseDhl('No parcel found for the given key(s)'), null)
  assert.equal(parseDhl([{ barcode: 'X' }]), null)
  assert.equal(parseDhl(null), null)
})
