# Order errors from the fulfilment centre — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fulfilment error mails from the Proton label `Labels/Order Error` become order-error items between the conversations; opening one shows the problem with a proposed fix (editable address with a "fix" button, or in-stock alternative variants) above the customer's chat, and the AI panel can write to the customer about it.

**Architecture:** A pure module (`lib/order-error.ts`) parses mails and holds every rule (dedupe, auto-resolve, alternatives, language, AI context) so it is unit-tested with `node --test`. A server module (`lib/order-errors.ts`) stores items in a new `order_errors` table and links each to a customer conversation that stays hidden from the list until it has a message. A second read-only IMAP pass in the existing poll loop feeds it. The UI reuses `ChatWindow` and `AIPanel` unchanged except for a header slot and extra AI context.

**Tech Stack:** Next.js 15 app router, React 19, better-sqlite3, imapflow + mailparser, WooCommerce REST v3, Anthropic SDK (`lib/claude.ts` patterns), `node --test` on `.ts` files (no `@/` imports in tested modules).

**Spec:** `docs/superpowers/specs/2026-12-05-order-errors-design.md` (approved 2026-12-06, incl. the 9 calls listed to the owner)

## Global Constraints

- Nothing changes in a WooCommerce order except through the "Adres aanpassen" button (owner's rule).
- The order-error mailbox is read-only: `BODY.PEEK` / read-only lock, never set flags, never move.
- First pass on a mailbox only records the UID position (no backlog import), same `uidPlan` behaviour as customer mail.
- Six repeats of one error = one item, one push. Push only on a new item.
- `Labels/Customer service` processing must behave exactly as before.
- No empty conversation may appear in the conversation list because of an order error.
- UI copy is Dutch; titles exactly: `Bestelling {n} heeft een verkeerd adres` / `Bestelling {n} heeft een uitverkocht artikel` / `Bestelling {n} kon niet naar het fulfilmentcentrum` / `Bestelling {n} heeft een fout`.
- Auto-resolve after 16 hours without a new mail (`RESOLVE_AFTER_MS = 16 * 3600 * 1000`), or when the Woo order is `completed`, `cancelled` or `refunded`.
- Ship: `npm test` and `npm run build` pass, then push to `main` (owner's standing instruction).

## Review Focus

1. Mail body arrives HTML-escaped (`&quot;`) or with the JSON cut off → still parsed to order id, kind, message and SKUs; order fetched from Woo instead. (Task 1 test)
2. The same mail is fetched twice (crash before UID save) → counted once (Message-ID dedupe). (Task 2 test via `occurrencePlan` + unique index)
3. One mail lists two SKUs (`SR_A,SR_B`) → both appear, each with its own alternatives. (Task 1 + Task 3 tests)
4. The customer already has a WhatsApp conversation and no email one → item links to the phone conversation; no second conversation is created. (Task 2 test on `matchConversation`)
5. Woo key without write access / Woo down on "Adres aanpassen" → Dutch error shown, item stays `open`, nothing claimed as fixed. (Task 5 verification)

---

### Task 1: Pure rules module

**Files:**
- Create: `lib/order-error.ts`
- Test: `tests/order-error.test.ts`

**Interfaces:**
- Produces (all exported from `lib/order-error.ts`, no imports from `@/`):
  - `type OrderErrorKind = 'address' | 'stock' | 'push' | 'unknown'`
  - `type OrderErrorStatus = 'open' | 'fixed' | 'resolved' | 'dismissed'`
  - `interface ParsedOrderError { wcOrderId: number; orderNumber: string; kind: OrderErrorKind; message: string; skus: string[]; order: Record<string, unknown> | null }`
  - `parseOrderErrorMail(subject: string, text: string): ParsedOrderError | null`
  - `orderErrorTitle(kind: OrderErrorKind, orderNumber: string): string`
  - `occurrencePlan(existing: { status: OrderErrorStatus } | null): 'create' | 'count' | 'reopen'`
  - `RESOLVE_AFTER_MS: number`
  - `shouldResolve(item: { status: OrderErrorStatus; last_seen: string }, now: Date, wooStatus: string | null): boolean`
  - `interface WooVariation { id: number; sku: string; attributes: { name: string; option: string }[]; stock_status: string; stock_quantity: number | null; permalink: string }`
  - `interface Alternative { sku: string; name: string; variant: string; stock: number | null; url: string }`
  - `variantLabel(attributes: { name: string; option: string }[]): string`
  - `pickAlternatives(parentName: string, variations: WooVariation[], missingSku: string): Alternative[]`
  - `addressExamples(orders: { shipping: { address_1: string; address_2: string; country: string }; meta_data?: { key: string; value: unknown }[] }[], country: string, limit?: number): { address_1: string; address_2: string }[]`
  - `orderLanguage(wpmlLanguage: unknown, country: string): string`
  - `interface ShippingFields { address_1: string; address_2: string; postcode: string; city: string; country: string }`
  - `interface StockLine { sku: string; name: string; variant: string; quantity: number; alternatives: Alternative[] }`
  - `type OrderErrorSuggestion = { type: 'address'; address: ShippingFields; explanation: string } | { type: 'stock'; items: StockLine[] }`
  - `orderErrorPromptContext(item: { kind: OrderErrorKind; message: string; orderNumber: string; status: OrderErrorStatus; current: ShippingFields | null; suggestion: OrderErrorSuggestion | null; fixedAddress: ShippingFields | null }): string`

- [ ] **Step 1: Write the failing tests** in `tests/order-error.test.ts` (import from `'../lib/order-error.ts'`):

```ts
const json = '{"id":66536,"number":"COM2613099","status":"processing","shipping":{"address_1":"Schölkestr 5 1 Etage ","country":"DE"}}'
test('address error', () => {
  const p = parseOrderErrorMail('Melding SRS: ERROR SRS', `66536 error: AddressError::001:: Invalid shipping address: Schölkestr 5 1 Etage , 38118, Braunschweig JSON: ${json}`)!
  assert.equal(p.wcOrderId, 66536); assert.equal(p.orderNumber, 'COM2613099'); assert.equal(p.kind, 'address')
  assert.equal(p.message, 'AddressError::001:: Invalid shipping address: Schölkestr 5 1 Etage , 38118, Braunschweig')
  assert.equal((p.order as { id: number }).id, 66536)
})
test('stock error with two SKUs', () => {
  const p = parseOrderErrorMail('Melding SRS: ERROR SRD', `57121 error: SR_RES010100,SR_SR020406 JSON: {"number":"COM2506094"}`)!
  assert.equal(p.kind, 'stock'); assert.deepEqual(p.skus, ['RES010100', 'SR020406'])
})
test('push failure and unknown', () => {
  assert.equal(parseOrderErrorMail('Melding SRS: ERROR SRS', '1 error: ShippingOrderError::001:: Failed to push shipping order to fulfilment center JSON: {}')!.kind, 'push')
  assert.equal(parseOrderErrorMail('Melding SRS: ERROR SRS', '1 error: Something new JSON: {}')!.kind, 'unknown')
})
test('HTML-escaped and cut-off JSON still parses the head', () => {
  const p = parseOrderErrorMail('Melding SRS: ERROR SRS', '66536 error: SR_SR020406 JSON: {&quot;id&quot;:66536,&quot;number&quot;:&quot;COM2613099&quot;,&quot;meta_data&quot;:[{')!
  assert.equal(p.orderNumber, 'COM2613099'); assert.equal(p.order, null); assert.deepEqual(p.skus, ['SR020406'])
})
test('not an error mail', () => {
  assert.equal(parseOrderErrorMail('Re: vraag', '66536 error: x JSON: {}'), null)
  assert.equal(parseOrderErrorMail('Melding SRS: ERROR SRS', 'geen order id'), null)
})
test('titles', () => {
  assert.equal(orderErrorTitle('address', 'COM1'), 'Bestelling COM1 heeft een verkeerd adres')
  assert.equal(orderErrorTitle('stock', 'COM1'), 'Bestelling COM1 heeft een uitverkocht artikel')
  assert.equal(orderErrorTitle('push', 'COM1'), 'Bestelling COM1 kon niet naar het fulfilmentcentrum')
  assert.equal(orderErrorTitle('unknown', 'COM1'), 'Bestelling COM1 heeft een fout')
})
test('occurrencePlan', () => {
  assert.equal(occurrencePlan(null), 'create'); assert.equal(occurrencePlan({ status: 'open' }), 'count')
  assert.equal(occurrencePlan({ status: 'fixed' }), 'reopen')
  assert.equal(occurrencePlan({ status: 'resolved' }), 'create'); assert.equal(occurrencePlan({ status: 'dismissed' }), 'create')
})
test('shouldResolve', () => {
  const now = new Date('2026-12-06T12:00:00Z')
  assert.equal(shouldResolve({ status: 'fixed', last_seen: '2026-12-05T19:59:00Z' }, now, 'processing'), true)
  assert.equal(shouldResolve({ status: 'open', last_seen: '2026-12-05T21:00:00Z' }, now, 'processing'), false)
  assert.equal(shouldResolve({ status: 'open', last_seen: '2026-12-06T11:00:00Z' }, now, 'completed'), true)
  assert.equal(shouldResolve({ status: 'dismissed', last_seen: '2026-12-01T00:00:00Z' }, now, null), false)
})
test('pickAlternatives: in stock, not the missing SKU, most stock first, unknown stock last', () => {
  const v = (sku: string, color: string, status: string, q: number | null) => ({ id: 1, sku, attributes: [{ name: 'Kleur', option: color }], stock_status: status, stock_quantity: q, permalink: `https://x/${sku}` })
  const alts = pickAlternatives('RPM Speed Rope 4.0 Session', [v('SR020406', 'Chili Pepper', 'outofstock', 0), v('SR020401', 'True Black', 'instock', 33), v('SR020402', 'Blue', 'instock', 80), v('SR020403', 'Red', 'instock', null), v('SR020404', 'Pink', 'instock', 0)], 'SR020406')
  assert.deepEqual(alts.map(a => a.sku), ['SR020402', 'SR020401', 'SR020403'])
  assert.deepEqual(alts[0], { sku: 'SR020402', name: 'RPM Speed Rope 4.0 Session', variant: 'Blue', stock: 80, url: 'https://x/SR020402' })
})
test('variantLabel joins options', () => {
  assert.equal(variantLabel([{ name: 'Kleur', option: 'Blue' }, { name: 'Lengte', option: '3m' }]), 'Blue / 3m')
})
test('addressExamples: same country with a second line or house-number addition', () => {
  const o = (a1: string, a2: string, c: string, add = '') => ({ shipping: { address_1: a1, address_2: a2, country: c }, meta_data: add ? [{ key: '_shipping_house_number_addition', value: add }] : [] })
  assert.deepEqual(addressExamples([o('Brunnenstr 29', 'alte Fabrik', 'DE'), o('Obere Sitt 1 a', '', 'DE', 'a'), o('Hauptstr 1', '', 'DE'), o('Rue 1', 'Bat 2', 'FR')], 'DE'),
    [{ address_1: 'Brunnenstr 29', address_2: 'alte Fabrik' }, { address_1: 'Obere Sitt 1 a', address_2: '' }])
})
test('orderLanguage', () => {
  assert.equal(orderLanguage('de', 'NL'), 'de'); assert.equal(orderLanguage('', 'BE'), 'nl')
  assert.equal(orderLanguage(undefined, 'AT'), 'de'); assert.equal(orderLanguage(null, 'US'), 'en')
})
test('prompt context names alternatives and the fixed address', () => {
  const stock = orderErrorPromptContext({ kind: 'stock', message: 'SR_SR020406', orderNumber: 'COM1', status: 'open', current: null, fixedAddress: null,
    suggestion: { type: 'stock', items: [{ sku: 'SR020406', name: 'RPM Session', variant: 'Chili Pepper', quantity: 1, alternatives: [{ sku: 'SR020402', name: 'RPM Session', variant: 'Blue', stock: 80, url: '' }] }] } })
  assert.match(stock, /COM1/); assert.match(stock, /Chili Pepper/); assert.match(stock, /Blue/)
  const fixed: ShippingFields = { address_1: 'Schölkestr 5', address_2: '1 Etage', postcode: '38118', city: 'Braunschweig', country: 'DE' }
  assert.match(orderErrorPromptContext({ kind: 'address', message: 'x', orderNumber: 'COM2', status: 'fixed', current: fixed, suggestion: null, fixedAddress: fixed }), /Schölkestr 5/)
})
```

- [ ] **Step 2: Run** `npm test` — Expected: FAIL (`lib/order-error.ts` missing).

- [ ] **Step 3: Implement `lib/order-error.ts`**
  - `parseOrderErrorMail`: return null unless `subject` contains `ERROR`. Decode `&quot; &amp; &lt; &gt; &#39;` first. Head = text before ` JSON:`, trimmed; must match `^(\d+)\s+error:\s*(.+)$` (s-flag) else null. `kind`: `/AddressError/` → address; `/^SR_/` → stock (skus = comma split, strip `SR_` prefix, trim); `/ShippingOrderError/` → push; else unknown. `order`: `JSON.parse` of the rest, null on failure. `orderNumber`: `order.number`, else regex `"number":"([^"]+)"` on the decoded text, else `''`.
  - `orderLanguage`: a 2-letter string `wpmlLanguage` wins (lower-cased); else country map `NL,BE→nl · DE,AT,CH→de · FR→fr · ES→es · IT→it · PT→pt`; else `en`.
  - `orderErrorPromptContext`: plain English lines for the prompt: order number, problem kind in words, the fulfilment message, current address, proposed or (if `fixed`) applied address with the explanation, and per stock line the sold-out item and alternatives as `name – variant (SKU …)`. No stock counts in the text (the customer must not be told quantities).

- [ ] **Step 4: Run** `npm test` — Expected: all pass.

- [ ] **Step 5: Commit** `git add lib/order-error.ts tests/order-error.test.ts && git commit -m "Order errors: parse fulfilment mails and the rules around them"`

---

### Task 2: Storage, conversation link, hidden empty conversations

**Files:**
- Modify: `lib/db.ts` (new table + columns, next to `email_accounts` migrations; `EmailAccount` type)
- Create: `lib/order-errors.ts`
- Modify: `app/api/conversations/route.ts`
- Modify: `lib/order-error.ts` + `tests/order-error.test.ts` (one pure helper)

**Interfaces:**
- Consumes: Task 1 types.
- Produces:
  - Table `order_errors(id INTEGER PK, wc_order_id INTEGER NOT NULL, order_number TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, message TEXT NOT NULL, skus TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'open', occurrences INTEGER NOT NULL DEFAULT 1, first_seen DATETIME NOT NULL, last_seen DATETIME NOT NULL, conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL, customer_name TEXT, country TEXT, order_data TEXT, suggestion TEXT, fixed_address TEXT, fixed_at DATETIME, resolved_at DATETIME, seen INTEGER NOT NULL DEFAULT 0, reopened INTEGER NOT NULL DEFAULT 0)` with index on `(status, last_seen)`.
  - Table `order_error_mails(message_id TEXT PRIMARY KEY, order_error_id INTEGER)`.
  - `email_accounts` columns: `order_error_mailbox TEXT NOT NULL DEFAULT ''`, `order_error_last_uid INTEGER`, `order_error_uid_validity TEXT`; `EmailAccount` type gains them.
  - Pure (in `lib/order-error.ts`): `matchConversation(order: { email: string; phone: string }, convs: { id: number; customer_email: string | null; customer_phone: string | null }[]): number | null` — email match (case-insensitive) first, then phone match on the last 9 digits.
  - `lib/order-errors.ts`:
    - `interface OrderErrorRow` = table columns, JSON columns parsed (`skus: string[]`, `order_data: WcOrder | null`, `suggestion: OrderErrorSuggestion | null`, `fixed_address: ShippingFields | null`).
    - `recordOrderErrorMail(p: ParsedOrderError, messageId: string, receivedAt: string): { id: number; created: boolean } | null` — null when `messageId` already in `order_error_mails`; uses `occurrencePlan` on the newest row for `(wc_order_id, kind)`; `count` → occurrences+1, last_seen; `reopen` → status `open`, `reopened = 1`, occurrences+1; `create` → insert. One transaction.
    - `getOrderError(id: number): OrderErrorRow | undefined`, `listActiveOrderErrors(): OrderErrorRow[]` (status open/fixed, newest `last_seen` first), `activeOrderErrorForConversation(conversationId: number): OrderErrorRow | undefined`
    - `updateOrderError(id: number, fields: Partial<Pick<OrderErrorRow, 'status' | 'seen' | 'conversation_id' | 'customer_name' | 'country' | 'order_number' | 'order_data' | 'suggestion' | 'fixed_address' | 'fixed_at' | 'resolved_at'>>): void` (JSON-stringifies the JSON fields)
    - `ensureConversationForOrder(order: WcOrder): number` — `matchConversation` over all conversations; else `INSERT INTO conversations (customer_email, customer_name, detected_language, unread_count) VALUES (?, ?, ?, 0)` with `orderLanguage(meta wpml_language, billing.country)`; then `INSERT OR IGNORE INTO customer_orders (conversation_id, wc_order_id, order_number, order_data, match_sources) VALUES (?, ?, ?, ?, '["order-error"]')` with `JSON.stringify(toOrderDetails(order))`.

- [ ] **Step 1: Write the failing test** for `matchConversation`:

```ts
test('matchConversation prefers email, then phone by last 9 digits', () => {
  const convs = [{ id: 1, customer_email: null, customer_phone: '+31612345678' }, { id: 2, customer_email: 'chpr@arcor.de', customer_phone: null }]
  assert.equal(matchConversation({ email: 'CHPR@arcor.de', phone: '' }, convs), 2)
  assert.equal(matchConversation({ email: 'x@y.z', phone: '06 12345678' }, convs), 1)
  assert.equal(matchConversation({ email: '', phone: '' }, convs), null)
})
```

- [ ] **Step 2: Run** `npm test` — Expected: FAIL.
- [ ] **Step 3: Implement** `matchConversation`, the migrations, and `lib/order-errors.ts`.
- [ ] **Step 4: Hide empty order-error conversations** in `GET /api/conversations`: `SELECT * FROM conversations c WHERE c.is_archived = ? AND (EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id) OR c.id NOT IN (SELECT conversation_id FROM order_errors WHERE conversation_id IS NOT NULL)) ORDER BY c.updated_at DESC`. A later inbound mail from the customer finds this conversation by `customer_email` (existing poller step 2) and makes it visible.
- [ ] **Step 5: Run** `npm test && npx tsc --noEmit` — Expected: pass, no type errors.
- [ ] **Step 6: Commit** `"Order errors: storage, customer link, no empty conversations in the list"`

---

### Task 3: WooCommerce additions and the suggestion

**Files:**
- Modify: `lib/woocommerce.ts`
- Modify: `lib/claude.ts`
- Create: `lib/order-error-suggest.ts`

**Interfaces:**
- Consumes: Task 1 (`pickAlternatives`, `addressExamples`, `ShippingFields`, `OrderErrorSuggestion`, `StockLine`), Task 2 (`OrderErrorRow`).
- Produces:
  - `WcLineItem` gains `product_id: number; variation_id: number`.
  - `updateOrderShipping(orderId: number, fields: ShippingFields): Promise<WcOrder>` — `wcPost(\`orders/${orderId}\`, { shipping: fields })` (Woo accepts POST for updates). Give `wcPost` an optional third parameter for the 401/403 message; here: `'De WooCommerce-sleutel mag geen bestellingen aanpassen. Zet hem in WordPress op Lezen/Schrijven.'`
  - `getProduct(id: number): Promise<{ id: number; name: string; permalink: string } | null>`, `getVariations(productId: number): Promise<WooVariation[]>` (`per_page: '100'`), `recentCompletedOrders(): Promise<WcOrder[]>` (`status: 'completed', per_page: '100'`).
  - In `lib/claude.ts`: `suggestAddressFix(params: { message: string; shipping: ShippingFields; houseNumber: string; addition: string; examples: { address_1: string; address_2: string }[] }): Promise<ShippingFields & { explanation: string }>` — same tool-use loop as `suggestTodo`, tool `propose_address` with the five fields + `explanation` (one Dutch sentence), call type `order_error_address`, effort `low`. Prompt rules: change only the layout (which part goes in which line) and obvious typos; never invent a street, number, postcode or city; if it cannot be improved, return the current fields and say so in `explanation`.
  - `lib/order-error-suggest.ts`: `buildSuggestion(item: OrderErrorRow, order: WcOrder): Promise<OrderErrorSuggestion | null>` — address → `suggestAddressFix` with `addressExamples(await recentCompletedOrders(), order.shipping.country)`; stock → per SKU: find the line item with that `sku`, `getProduct(line.product_id)`, `getVariations(line.product_id)` when `variation_id > 0` (else `alternatives: []`), `pickAlternatives(product.name, variations, sku)`; push/unknown → null.

- [ ] **Step 1: Implement** the four Woo functions, `suggestAddressFix`, and `buildSuggestion`.
- [ ] **Step 2: Verify against the live shop read-only** with a throwaway script in the scratchpad (not committed) that calls `getVariations(32044)` through the app's credentials, or the equivalent `wp eval` via SSH: expected variations of "RPM Speed Rope 4.0 Session" with SR020406 out of stock and SR020401 in stock. No writes.
- [ ] **Step 3: Run** `npm test && npx tsc --noEmit` — Expected: pass.
- [ ] **Step 4: Commit** `"Order errors: address proposal by Claude and in-stock alternatives from WooCommerce"`

---

### Task 4: Fetching the mails, processing, push, auto-resolve, setting

**Files:**
- Create: `lib/order-error-poll.ts`
- Modify: `lib/email.ts` (`pollEmails` only)
- Modify: `app/api/email/accounts/route.ts`, `components/Settings.tsx`

**Interfaces:**
- Consumes: Tasks 1–3; `uidPlan`, `pickNewUids` from `lib/email-cutoff`; `htmlToPlainText` from `lib/email-quote`; `getOrderById`; `sendPushToAllDevices`.
- Produces:
  - `fetchOrderErrors(account: EmailAccount): Promise<void>` — ImapFlow like `fetchNewEmails`; `getMailboxLock(account.order_error_mailbox, { readOnly: true })`; `uidPlan` with `order_error_last_uid` / `order_error_uid_validity`; fetch `source` + `envelope` of new UIDs with `BODY.PEEK` semantics (imapflow `fetchOne(uid, { source: true, envelope: true }, { uid: true })` does not set `\Seen` on a read-only lock); close; then per mail: `simpleParser`, text = `htmlToPlainText(html)` or `text`, `parseOrderErrorMail`, `recordOrderErrorMail(p, messageId, date)`; when `created` → `processNewOrderError(id)`; save UID position last.
  - `processNewOrderError(id: number): Promise<void>` — `getOrderById`; store `order_data`, `order_number`, `customer_name`, `country`, `conversation_id = ensureConversationForOrder(order)`; `buildSuggestion` (failure logged, item kept); push `{ title: \`Orderfout ${order_number}\`, body: kind === 'address' ? 'Verkeerd adres' : kind === 'stock' ? \`Uitverkocht: ${first stock line name – variant}\` : orderErrorTitle(...), url: \`/?orderError=${id}\`, tag: \`order-error-${id}\` }`. Order not found → keep item without conversation, log warning.
  - `sweepOrderErrors(now?: Date): Promise<void>` — for each active item: Woo status via `getOrderById` (null on error), `shouldResolve` → `status 'resolved', resolved_at`.
- `pollEmails`: after `fetchNewEmails(account)` succeeds or fails, in its own try/catch with the same 2-minute timeout: `if (account.order_error_mailbox) await fetchOrderErrors(account)`. After the account loop: run `sweepOrderErrors()` at most every 30 minutes (module-level timestamp).
- Accounts API: `order_error_mailbox` in the POST insert and the PATCH `allowed` list (trimmed, empty allowed = off); changing it resets `order_error_last_uid`/`order_error_uid_validity` to NULL (mirror the `imap_mailbox` change handling).
- Settings: a `Field label="Map met orderfouten"` under Mailbox, placeholder `Labels/Order Error`, empty = uit.

- [ ] **Step 1: Implement** the module, the poll hook, the API field and the Settings field.
- [ ] **Step 2: Verify the read-only IMAP part locally** against the Mac's Bridge with a throwaway script in the scratchpad (not committed) that runs the same imapflow calls on `Labels/Order Error` with the credentials from `~/Developer/Belasting/.env` (never printed): expected 7+ messages parsed, kinds printed, and afterwards the messages' flags unchanged.
- [ ] **Step 3: Run** `npm test && npx tsc --noEmit` — Expected: pass.
- [ ] **Step 4: Commit** `"Order errors: read the Order Error label, process new errors, push, auto-resolve"`

---

### Task 5: API routes

**Files:**
- Create: `app/api/order-errors/route.ts`, `app/api/order-errors/[id]/route.ts`, `app/api/order-errors/[id]/fix-address/route.ts`

**Interfaces:**
- Consumes: Task 2 store, Task 3 `updateOrderShipping`, `addOrderNote`, `getOrderById`, `orderAdminUrl`.
- Produces:
  - `GET /api/order-errors` → `{ id, title, kind, status, order_number, customer_name, country, occurrences, last_seen, seen, reopened, conversation_id }[]` (active items).
  - `GET /api/order-errors/[id]` → the row + `title`, `admin_url`, `current: ShippingFields | null` (from `order_data.shipping`), `stock_lines` from the suggestion.
  - `PATCH /api/order-errors/[id]` body `{ seen?: true; status?: 'dismissed' }` → `{ ok: true }`; any other status → 400.
  - `POST /api/order-errors/[id]/fix-address` body `ShippingFields` → 400 unless `address_1`, `postcode`, `city` non-empty and `country` matches `/^[A-Z]{2}$/`; 409 unless item kind `address` and status `open`; then `updateOrderShipping`, `addOrderNote(id, \`Verzendadres aangepast vanuit de CS-app i.v.m. fulfilment-fout: ${oud} → ${nieuw}.\`)`, refetch with `getOrderById`, store `order_data`, `status 'fixed'`, `fixed_address`, `fixed_at`; return the GET shape. Woo error → 502 with the Dutch message from `wcPost`, item unchanged.
  - All routes behind the existing auth middleware (no change needed if `middleware.ts` covers `/api/*`; check and confirm).

- [ ] **Step 1: Implement** the routes.
- [ ] **Step 2: Run** `npx tsc --noEmit && npm run build` — Expected: build succeeds, routes listed.
- [ ] **Step 3: Verify Review Focus 5 by reading the code path:** a thrown `wcPost` error returns 502 before any `updateOrderError` call.
- [ ] **Step 4: Commit** `"Order errors: API for the list, the item and fixing the address"`

---

### Task 6: List item, error card above the chat, deep link

**Files:**
- Modify: `components/ConversationList.tsx`, `app/page.tsx`, `components/ChatWindow.tsx`
- Create: `components/OrderErrorCard.tsx`

**Interfaces:**
- Consumes: Task 5 routes.
- Produces:
  - `ChatWindow` prop `header?: React.ReactNode`, rendered above the message list (inside the scroll area's top, below the existing chat header). With `conversationId === null` and a `header`, render the header plus the empty text `Nog geen contact met deze klant`.
  - `ConversationList` props `selectedErrorId: number | null`, `onSelectError: (id: number, conversationId: number | null) => void`. Loads `/api/order-errors` in the same 5 s `load`; merges with conversations sorted by `last_seen` vs `updated_at` (newest first); hidden in the archive view; included in search when title, order number or customer name matches. Row: `AlertTriangle` in an orange circle where the avatar sits, title, second line `${customer_name} · ${country} · ${occurrences}× gemeld`, or `Aangepast, wacht op fulfilment` when fixed, or `Komt terug na aanpassing` when `reopened` and open; bold when `!seen`.
  - `page.tsx`: state `selectedErrorId`; `handleSelectError(id, convId)` sets both `selectedErrorId` and `selectedConvId = convId`, `mobileView 'chat'`; `handleSelect` clears `selectedErrorId`; passes `header={selectedErrorId ? <OrderErrorCard id={selectedErrorId} onChanged={handleMessageSent} onClosed={() => setSelectedErrorId(null)} /> : undefined}`; on mount reads `?orderError=<id>` (fetch the item for its `conversation_id`, then select; strip the param like the `settings` param).
  - `OrderErrorCard({ id, onChanged, onClosed })`: loads `GET /api/order-errors/[id]`, sends `PATCH { seen: true }` once. Shows: title, order number linking to `admin_url` (new tab), customer, occurrences, first/last mail time, the literal message collapsed by default. Address kind: current address, five inputs prefilled from `suggestion.address` (or `fixed_address` when fixed) in the `AddressFields` input style, the `explanation`, button `Adres aanpassen` (spinner, then shows the stored address and `Aangepast — wacht op fulfilment`; error text in red on failure). Stock kind: per line `name – variant (SKU)` × quantity, and its alternatives with SKU, variant and stock, or `Geen alternatief op voorraad`. Push/unknown: the message only. Button `Afgehandeld` → `PATCH { status: 'dismissed' }` then `onClosed()`.

- [ ] **Step 1: Implement** the four changes.
- [ ] **Step 2: Run** `npm run build` — Expected: success.
- [ ] **Step 3: Run the app locally** (`npm run dev` with an empty test database, `DATABASE_PATH` pointing into the scratchpad), insert one `address` and one `stock` row with sample `order_data`/`suggestion` via `sqlite3`, and check: both items appear in the list, open with the card above an empty chat, the address inputs are editable, `Afgehandeld` removes the item. (`Adres aanpassen` is not clicked locally: it would write to the live shop.)
- [ ] **Step 4: Commit** `"Order errors: item between the conversations and the error card above the chat"`

---

### Task 7: AI panel knows the order problem and can write first

**Files:**
- Modify: `lib/claude.ts` (`generateAnswer`), `app/api/ai/generate/route.ts`, `app/api/ai/send/route.ts`

**Interfaces:**
- Consumes: Task 1 `orderErrorPromptContext`, Task 2 `activeOrderErrorForConversation`.
- Produces:
  - `generateAnswer` params gain `orderContext?: string` and `firstMessage?: boolean`. With `orderContext`, the prompt gets a section `## Order problem` with it, after the conversation. With `firstMessage`, the instruction "Reply to the customer's most recent message(s)…" is replaced by: `The customer has not written to us about this. Write the first message to the customer about the problem with their order described under "Order problem": explain it briefly and ask them to confirm the corrected address or to choose one of the alternatives (name and variant). Never mention stock numbers.`
  - Generate route: `item = activeOrderErrorForConversation(conversation_id)`; context from `orderErrorPromptContext` (current = `order_data.shipping`). No inbound message: with `item` → `firstMessage: true`, transcript as is (may be empty); without → the existing 400.
  - Send route: when there is no earlier email in the conversation and an active item exists, subject `Speed Rope Shop – ${order_number}` instead of `Reactie van SpeedRope Shop`.

- [ ] **Step 1: Implement** the three changes.
- [ ] **Step 2: Run** `npm test && npm run build` — Expected: pass.
- [ ] **Step 3: Check the prompt text** by logging it once from a scratch call to `generateAnswer`'s prompt builder (or reading the code): the `## Order problem` block contains the alternatives without stock counts.
- [ ] **Step 4: Commit** `"Order errors: AI panel knows the order problem and can write the first message"`

---

### Task 8: Ship

- [ ] **Step 1:** `npm test && npm run build` — both pass.
- [ ] **Step 2:** `git push origin HEAD:main` (branch is based on main; owner pushes straight to main). Confirm the "Build & Push Docker Image" and then "Deploy to Hostinger" runs complete via `https://api.github.com/repos/RVDBot/cs-assistant/actions/runs`, and the app's version label shows the commit.
- [ ] **Step 3:** Tell the owner to set "Map met orderfouten" = `Labels/Order Error` on the Speed Rope Shop account in Settings (the first poll only records the position; the next fulfilment mail becomes the first item).
- [ ] **Step 4:** After the first real item appears in the app, stop the temporary hourly check in the Claude Code session (CronDelete).
