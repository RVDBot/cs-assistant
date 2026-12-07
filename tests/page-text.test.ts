import { test } from 'node:test'
import assert from 'node:assert/strict'
import { htmlToText, looksEmpty } from '../lib/page-text.ts'

test('scripts, styles and tags are dropped, spaces collapsed', () => {
  const html = '<html><head><style>p{color:red}</style><script>var a = 1</script></head><body><h1>Status</h1>\n<p>Bezorgd   op 5 december</p></body></html>'
  assert.equal(htmlToText(html), 'Status Bezorgd op 5 december')
})

test('common entities are read as characters', () => {
  assert.equal(htmlToText('<title>PostNL Track&amp;Trace</title>'), 'PostNL Track&Trace')
})

test('the text is cut to the maximum length', () => {
  assert.equal(htmlToText(`<p>${'a'.repeat(100)}</p>`, 10), 'aaaaaaaaaa')
})

test('a page that is built in the browser counts as empty', () => {
  assert.equal(looksEmpty('PostNL Track&Trace'), true)
  assert.equal(looksEmpty('DHL Portal Home You need to enable JavaScript to run this app'), true)
  assert.equal(looksEmpty(''), true)
})

test('a long page that also asks for JavaScript is not empty', () => {
  const text = 'Please enable JavaScript for the best experience. ' + 'Uw zending is bezorgd op 5 december om 14:12 bij de buren op nummer 3. '.repeat(20)
  assert.equal(looksEmpty(text), false)
})

test('a page with real text does not count as empty', () => {
  const text = 'Uw zending 3SABC123 is bezorgd op 5 december om 14:12. ' + 'Meer informatie over uw zending en de bezorging vindt u hieronder. '.repeat(4)
  assert.equal(looksEmpty(text), false)
})
