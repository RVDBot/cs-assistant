import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseStreet, toRecipient, addressProblem, addressFromOrder, newestOrderAddress,
  isShippingTitle, isShipTodo, findNameInTitle, labelPositions, shipmentIds, cleanShipAddress,
  type ShipAddress,
} from '../lib/shipping.ts'

const nl: ShipAddress = { name: 'Daphne Stinis', address_1: 'Kerkstraat 12', postcode: '1234 ab', city: 'Utrecht', country: 'NL' }

test('a Dutch street line splits into street, number and suffix', () => {
  assert.deepEqual(parseStreet('Kerkstraat 12'), { street: 'Kerkstraat', number: '12', number_suffix: '' })
  assert.deepEqual(parseStreet('Kerkstraat 12 A'), { street: 'Kerkstraat', number: '12', number_suffix: 'A' })
  assert.deepEqual(parseStreet('Kerkstraat 12-hs'), { street: 'Kerkstraat', number: '12', number_suffix: 'hs' })
  assert.deepEqual(parseStreet('1e Helmersstraat 5'), { street: '1e Helmersstraat', number: '5', number_suffix: '' })
})

test('a line without a house number stays whole', () => {
  assert.deepEqual(parseStreet('Kerkstraat'), { street: 'Kerkstraat', number: '', number_suffix: '' })
})

test('a Dutch recipient gets a split street and a postcode without spaces', () => {
  assert.deepEqual(toRecipient(nl), {
    cc: 'NL', person: 'Daphne Stinis', city: 'Utrecht', postal_code: '1234AB', street: 'Kerkstraat', number: '12',
  })
  assert.equal(toRecipient({ ...nl, address_1: 'Kerkstraat 12 A' }).number_suffix, 'A')
})

test('a Belgian recipient puts the box in box_number', () => {
  const r = toRecipient({ name: 'Jan', address_1: 'Rue Haute 5 B2', postcode: '1000', city: 'Brussel', country: 'BE' })
  assert.equal(r.street, 'Rue Haute')
  assert.equal(r.number, '5')
  assert.equal(r.box_number, 'B2')
  assert.equal(r.number_suffix, undefined)
})

test('other countries keep the whole street line', () => {
  const r = toRecipient({ name: 'Jan', address_1: 'Hauptstraße 7', postcode: '10115', city: 'Berlin', country: 'DE' })
  assert.equal(r.street, 'Hauptstraße 7')
  assert.equal(r.number, undefined)
  assert.equal(r.postal_code, '10115')
})

test('the recipient name is cut to 40 characters', () => {
  assert.equal(toRecipient({ ...nl, name: 'x'.repeat(60) }).person.length, 40)
})

test('an address with a missing part says which part', () => {
  assert.equal(addressProblem(null), 'Geen adres')
  assert.equal(addressProblem({ ...nl, name: ' ' }), 'Naam ontbreekt')
  assert.equal(addressProblem({ ...nl, address_1: '' }), 'Adres ontbreekt')
  assert.equal(addressProblem({ ...nl, address_1: 'Kerkstraat' }), 'Huisnummer ontbreekt')
  assert.equal(addressProblem({ ...nl, postcode: '' }), 'Postcode ontbreekt')
  assert.equal(addressProblem({ ...nl, postcode: '12345' }), 'Postcode klopt niet')
  assert.equal(addressProblem({ ...nl, city: '' }), 'Plaats ontbreekt')
  assert.equal(addressProblem({ ...nl, country: '' }), 'Land ontbreekt')
})

test('a complete address has no problem', () => {
  assert.equal(addressProblem(nl), null)
  assert.equal(addressProblem({ name: 'Jan', address_1: 'Hauptstraße', postcode: '10115', city: 'Berlin', country: 'DE' }), null)
  assert.equal(addressProblem({ name: 'Sean', address_1: 'Main Street 1', postcode: '', city: 'Dublin', country: 'IE' }), null)
})

test('an order address with the house number in address_2 is joined', () => {
  assert.deepEqual(
    addressFromOrder({ first_name: 'Lisa', last_name: 'de Vries', address_1: 'Kerkstraat', address_2: '12a', postcode: '1234AB', city: 'Utrecht', country: 'NL' }),
    { name: 'Lisa de Vries', address_1: 'Kerkstraat 12a', postcode: '1234AB', city: 'Utrecht', country: 'NL' },
  )
})

test('an order address that already has a number ignores extra lines in address_2', () => {
  assert.equal(addressFromOrder({ address_1: 'Kerkstraat 12', address_2: 'achterom' }).address_1, 'Kerkstraat 12')
})

test('the newest order gives the address, billing when shipping is empty', () => {
  const ship = { first_name: 'A', address_1: 'Oud 1', postcode: '1111AA', city: 'X', country: 'NL' }
  const newer = { first_name: 'B', address_1: 'Nieuw 2', postcode: '2222BB', city: 'Y', country: 'NL' }
  assert.deepEqual(newestOrderAddress([
    { number: '100', dateCreated: '2026-10-01T10:00:00', shipping: ship },
    { number: '200', dateCreated: '2026-11-01T10:00:00', shipping: newer },
  ]), { address: addressFromOrder(newer), orderNumber: '200' })
  assert.equal(newestOrderAddress([
    { number: '300', dateCreated: '2026-11-01T10:00:00', shipping: { address_1: '' }, billing: ship },
  ])?.address.address_1, 'Oud 1')
  assert.equal(newestOrderAddress([]), null)
})

test('to-do titles about sending something are recognised', () => {
  for (const t of ['Verstuur uncoated kabel naar Daphne Stinis', 'Vervangend handvat opsturen naar Lisa', 'Stuur nieuwe rope naar Jan', 'Nasturen ontbrekend handvat', 'Pakket verzenden naar Piet']) {
    assert.equal(isShippingTitle(t), true, t)
  }
})

test('other to-do titles are not shipments', () => {
  for (const t of ['Terugbetaling verwerken', 'Voorraad checken en klant terugbellen', 'Mail doorsturen naar leverancier']) {
    assert.equal(isShippingTitle(t), false, t)
  }
})

test('an explicit ship flag wins over the title', () => {
  assert.equal(isShipTodo({ ship: 0, title: 'Verstuur kabel' }), false)
  assert.equal(isShipTodo({ ship: 1, title: 'Terugbetaling' }), true)
  assert.equal(isShipTodo({ ship: null, title: 'Verstuur kabel' }), true)
})

test('the full customer name is found in the title', () => {
  const title = 'Verstuur uncoated kabel naar Daphne Stinis'
  const r = findNameInTitle(title, 'Daphne Stinis')
  assert.ok(r)
  assert.equal(title.slice(r.start, r.end), 'Daphne Stinis')
})

test('only the first name in the title is found too, case aside', () => {
  const title = 'Vervangend handvat opsturen naar lisa'
  const r = findNameInTitle(title, 'Lisa de Vries')
  assert.ok(r)
  assert.equal(title.slice(r.start, r.end), 'lisa')
})

test('a name inside another word is not a match', () => {
  assert.equal(findNameInTitle('Verstuur naar Annelies', 'Anne'), null)
})

test('no name, a phone number or an email address gives no match', () => {
  for (const n of [null, '', '+31612345678', 'a@b.nl']) {
    assert.equal(findNameInTitle('Verstuur naar a@b.nl +31612345678', n), null, String(n))
  }
})

test('label positions start at the chosen spot on the sheet', () => {
  assert.equal(labelPositions(1), '1;2;3;4')
  assert.equal(labelPositions(3), '3;4')
  assert.equal(labelPositions(9), '1;2;3;4')
  assert.equal(labelPositions(0), '1;2;3;4')
})

test('shipment ids are read from objects and from plain numbers', () => {
  assert.deepEqual(shipmentIds({ data: { ids: [{ id: 5, reference_identifier: null }, { id: 6 }] } }), [5, 6])
  assert.deepEqual(shipmentIds({ data: { ids: [7] } }), [7])
  assert.deepEqual(shipmentIds({}), [])
  assert.deepEqual(shipmentIds(null), [])
})

test('an address from a request is trimmed and the country upper-cased', () => {
  assert.deepEqual(
    cleanShipAddress({ name: ' Jan ', address_1: ' Kerkstraat 1 ', postcode: '1234AB', city: 'Utrecht', country: 'nl', extra: 'x' }),
    { name: 'Jan', address_1: 'Kerkstraat 1', postcode: '1234AB', city: 'Utrecht', country: 'NL' },
  )
})

test('an empty or non-object address from a request is no address', () => {
  assert.equal(cleanShipAddress({ name: '', address_1: ' ', postcode: '', city: '', country: '' }), null)
  assert.equal(cleanShipAddress('Kerkstraat 1'), null)
  assert.equal(cleanShipAddress(null), null)
})

test('the product for the label is read from a shipping title', async () => {
  const { productFromTitle } = await import('../lib/shipping.ts')
  assert.equal(productFromTitle('Verstuur uncoated kabel naar Daphne Stinis'), 'Uncoated kabel')
  assert.equal(productFromTitle('Vervangend handvat opsturen naar Lisa de Vries'), 'Vervangend handvat')
  assert.equal(productFromTitle('Stuur nieuwe rope naar Jan'), 'Nieuwe rope')
  assert.equal(productFromTitle('Nasturen ontbrekend handvat'), 'Ontbrekend handvat')
  assert.equal(productFromTitle('Pakket verzenden'), 'Pakket')
})

test('a title with no product left gives no product', async () => {
  const { productFromTitle } = await import('../lib/shipping.ts')
  assert.equal(productFromTitle('Verstuur naar Jan'), '')
})

test('label text is cut to what fits on the label', async () => {
  const { labelText, LABEL_TEXT_MAX } = await import('../lib/shipping.ts')
  assert.equal(LABEL_TEXT_MAX, 45)
  assert.equal(labelText('  Uncoated kabel  '), 'Uncoated kabel')
  assert.equal(labelText('x'.repeat(80)).length, 45)
})
