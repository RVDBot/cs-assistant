import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickInvoice, pdfFromResponse, invoiceLine, invoiceFilename, invoiceFetchError, describeAnswer } from '../lib/invoice-format.ts'

const enc = (s: string) => new TextEncoder().encode(s)
const PDF = '%PDF-1.7\n%âãÏÓ\n1 0 obj'
const b64 = Buffer.from(PDF, 'latin1').toString('base64')

test('the newest invoice of an order is picked, cancelled ones skipped', () => {
  assert.deepEqual(pickInvoice([
    { id: 1, status: 'closed', formatted_number: 'RE-1', date_created: '2026-11-01T10:00:00' },
    { id: 2, status: 'closed', formatted_number: 'RE-2', date_created: '2026-11-05T10:00:00' },
    { id: 3, status: 'cancelled', formatted_number: 'RE-3', date_created: '2026-11-09T10:00:00' },
  ]), { id: 2, number: 'RE-2' })
})

test('an order with only a cancelled invoice or a draft has no invoice yet', () => {
  assert.equal(pickInvoice([{ id: 3, status: 'cancelled', formatted_number: 'RE-3' }, { id: 4, status: 'draft' }]), null)
  assert.equal(pickInvoice([]), null)
})

test('a raw pdf answer is used as is', () => {
  const out = pdfFromResponse('application/pdf', Buffer.from(PDF, 'latin1'))
  assert.ok(out && Buffer.from(out).toString('latin1').startsWith('%PDF'))
})

test('a JSON answer with the pdf as base64 is decoded, wherever the field sits', () => {
  for (const body of [JSON.stringify({ pdf: b64 }), JSON.stringify({ data: { file: b64 } }), JSON.stringify([{ name: 'x', content: b64 }])]) {
    const out = pdfFromResponse('application/json; charset=UTF-8', enc(body))
    assert.ok(out && Buffer.from(out).toString('latin1').startsWith('%PDF'), body)
  }
})

test('an answer without a pdf gives null', () => {
  assert.equal(pdfFromResponse('application/json', enc(JSON.stringify({ x: 'abc' }))), null)
  assert.equal(pdfFromResponse('text/html', enc('<html>login</html>')), null)
})

test('the line is in the customer\'s language', () => {
  assert.equal(invoiceLine('nl', '1234'), 'Hierbij de factuur van bestelling #1234.')
  assert.equal(invoiceLine('en', '1234'), 'Please find attached the invoice for order #1234.')
  assert.equal(invoiceLine('de', '1234'), 'Anbei die Rechnung zu Bestellung #1234.')
  assert.equal(invoiceLine('fr', '1234'), 'Veuillez trouver ci-joint la facture de la commande #1234.')
  assert.equal(invoiceLine('es', '1234'), 'Adjunto la factura del pedido #1234.')
  assert.equal(invoiceLine('it', '1234'), "In allegato la fattura dell'ordine #1234.")
})

test('an unknown or empty language gets the English line', () => {
  assert.equal(invoiceLine('auto', '1234'), invoiceLine('en', '1234'))
  assert.equal(invoiceLine('', '1234'), invoiceLine('en', '1234'))
})

test('the file name is safe and in the customer\'s language', () => {
  assert.equal(invoiceFilename('nl', 'RE-2026/0012'), 'Factuur-RE-2026-0012.pdf')
  assert.equal(invoiceFilename('en', 'RE 7'), 'Invoice-RE-7.pdf')
  assert.equal(invoiceFilename('de', '7'), 'Rechnung-7.pdf')
  assert.equal(invoiceFilename('fr', '7'), 'Facture-7.pdf')
  assert.equal(invoiceFilename('es', '7'), 'Factura-7.pdf')
  assert.equal(invoiceFilename('it', '7'), 'Fattura-7.pdf')
})

test('a refused key says Germanized refuses it; other errors show the status', () => {
  assert.match(invoiceFetchError(401), /Germanized/)
  assert.match(invoiceFetchError(403), /Germanized/)
  assert.match(invoiceFetchError(500), /500/)
})

test('a pdf sent as a data URI is decoded too', () => {
  const out = pdfFromResponse('application/json', enc(JSON.stringify({ pdf: `data:application/pdf;base64,${b64}` })))
  assert.ok(out && Buffer.from(out).toString('latin1').startsWith('%PDF'))
})

test('an answer without a pdf is described by its type and fields, to see what came back', () => {
  assert.equal(describeAnswer('application/json; charset=UTF-8', enc(JSON.stringify({ id: 7, download_url: 'x' }))), 'application/json met velden id, download_url')
  assert.equal(describeAnswer('text/html', enc('<html>')), 'text/html')
})
