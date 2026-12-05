import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMailboxes, referencedIds, formCustomerName } from '../lib/mailboxes.ts'

test('several folders, split by comma or new line, without blanks or doubles', () => {
  assert.deepEqual(parseMailboxes('Labels/Customer service, Labels/Return Request'), ['Labels/Customer service', 'Labels/Return Request'])
  assert.deepEqual(parseMailboxes('Labels/Customer service\nLabels/Return Request\n\n'), ['Labels/Customer service', 'Labels/Return Request'])
  assert.deepEqual(parseMailboxes(' INBOX , INBOX '), ['INBOX'])
})

test('no folder means the inbox', () => {
  assert.deepEqual(parseMailboxes(''), ['INBOX'])
  assert.deepEqual(parseMailboxes(null), ['INBOX'])
})

test('a reply points at earlier mail through In-Reply-To and References', () => {
  assert.deepEqual(
    referencedIds('<b@shop.com>', 'References: <a@shop.com>\r\n <b@shop.com>\r\n'),
    ['<b@shop.com>', '<a@shop.com>'],
  )
  assert.deepEqual(referencedIds('', ''), [])
  assert.deepEqual(referencedIds(undefined, undefined), [])
})

test('the customer name comes from the website form text when the mail has none', () => {
  assert.equal(formCustomerName('New message from Leopold Ortler', ''), 'Leopold Ortler')
  assert.equal(formCustomerName('Help request from Chris Teeslink', ''), 'Chris Teeslink')
  assert.equal(formCustomerName('Website', 'Return request received from Leopold Ortler\n\nOrder number: COM2613044'), 'Leopold Ortler')
  assert.equal(formCustomerName('Re: Invoice COM2613042', 'Hi Ruben, thanks!'), '')
})
