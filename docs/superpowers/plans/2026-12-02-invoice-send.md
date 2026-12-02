# Factuur versturen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Factuur toevoegen" button in the order details puts the order's Germanized Pro invoice PDF plus a prefilled line in the reply box, sent via the customer's channel.

**Architecture:** The server fetches the invoice from the store's `sab/v1` REST API with the existing WooCommerce key, stores the PDF in the media store and returns a media item plus a line in the customer's language. The reply box keeps already-stored attachments next to uploaded files; `/api/messages` sends media as WhatsApp media (named signed link) or as email attachments.

**Tech Stack:** Next.js 15 App Router, better-sqlite3, nodemailer, Twilio, `node --test`.

**Spec:** docs/superpowers/specs/2026-12-02-invoice-send-design.md

## Global Constraints

- The app never creates invoices; no invoice → `Nog geen factuur voor deze bestelling. Maak hem aan in WooCommerce.`
- PDF upload through the reply box stays impossible (`UPLOAD_TYPES` unchanged); PDFs come only from the store, server-side.
- Line languages: nl, en, de, fr, es, it; anything else gets English.
- Test files import only built-ins or import-free relative `.ts` files.
- Push every commit straight to main after tests + build (user instruction).

## Review Focus

- The WooCommerce key is refused by `sab/v1` (401/403) → the owner reads that Germanized refuses the key, not a vague error (test in Task 1: `invoiceFetchError`).
- An order whose only invoice is cancelled or a draft → treated as "no invoice yet" (test in Task 1: `pickInvoice`).
- An invoice number with slashes or spaces (`RE-2026/0012`) → a safe filename `Factuur-RE-2026-0012.pdf` (test in Task 1).
- A media id from the client with `..` or `/` → never read from disk, now that email attaches files (test in Task 1: `isSafeMediaId`).
- A conversation language like `auto` or empty → the English line (test in Task 1).

---

### Task 1: Pure helpers

**Files:**
- Create: `lib/invoice-format.ts` (import-free)
- Modify: `lib/file-types.ts`, `lib/media-signature.ts`
- Test: `tests/invoice-format.test.ts`, `tests/file-types.test.ts`, `tests/media-signature.test.ts`

**Interfaces:**
- Produces:
  - `pickInvoice(list: Array<{ id: number; status: string; formatted_number?: string; date_created?: string }>): { id: number; number: string } | null`: newest by `date_created`, skipping `cancelled` and `draft` and those without `formatted_number`.
  - `pdfFromResponse(contentType: string, body: Uint8Array): Uint8Array | null`: raw bytes when they start with `%PDF`; for JSON, the first string value (searched recursively) that base64-decodes to bytes starting with `%PDF`; else null.
  - `invoiceLine(language: string, orderNumber: string): string`, `invoiceFilename(language: string, invoiceNumber: string): string`.
  - `invoiceFetchError(status: number): string`.
  - `isSafeMediaId(id: string): boolean` in `lib/file-types.ts`.
  - `mediaIdFromPath(pathname: string): string | null` and `mediaPath(id: string, name?: string): string` in `lib/media-signature.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
// tests/invoice-format.test.ts
assert.deepEqual(pickInvoice([
  { id: 1, status: 'closed', formatted_number: 'RE-1', date_created: '2026-11-01T10:00:00' },
  { id: 2, status: 'closed', formatted_number: 'RE-2', date_created: '2026-11-05T10:00:00' },
  { id: 3, status: 'cancelled', formatted_number: 'RE-3', date_created: '2026-11-09T10:00:00' },
]), { id: 2, number: 'RE-2' })
assert.equal(pickInvoice([{ id: 3, status: 'cancelled', formatted_number: 'RE-3' }, { id: 4, status: 'draft' }]), null)
// pdfFromResponse: raw '%PDF-1.7…' bytes back; JSON {"pdf":"<base64 of %PDF…>"} and {"data":{"file":"<base64>"}} decoded; '{"x":"abc"}' → null; '<html>' → null
assert.equal(invoiceLine('nl', '1234'), 'Hierbij de factuur van bestelling #1234.')
assert.equal(invoiceLine('en', '1234'), 'Please find attached the invoice for order #1234.')
assert.equal(invoiceLine('de', '1234'), 'Anbei die Rechnung zu Bestellung #1234.')
assert.equal(invoiceLine('fr', '1234'), 'Veuillez trouver ci-joint la facture de la commande #1234.')
assert.equal(invoiceLine('es', '1234'), 'Adjunto la factura del pedido #1234.')
assert.equal(invoiceLine('it', '1234'), "In allegato la fattura dell'ordine #1234.")
assert.equal(invoiceLine('auto', '1234'), invoiceLine('en', '1234'))
assert.equal(invoiceLine('', '1234'), invoiceLine('en', '1234'))
assert.equal(invoiceFilename('nl', 'RE-2026/0012'), 'Factuur-RE-2026-0012.pdf')
assert.equal(invoiceFilename('en', 'RE 7'), 'Invoice-RE-7.pdf')   // de Rechnung, fr Facture, es Factura, it Fattura
assert.match(invoiceFetchError(401), /Germanized/)
assert.match(invoiceFetchError(403), /Germanized/)
assert.match(invoiceFetchError(500), /500/)
// tests/file-types.test.ts
for (const bad of ['../cs-assistant.db', 'a/b', 'a\\b', '', '.', '..']) assert.equal(isSafeMediaId(bad), false)
assert.equal(isSafeMediaId('1764700000000-ab12cd34.pdf'), true)
// tests/media-signature.test.ts
assert.equal(mediaIdFromPath('/api/media/abc.pdf'), 'abc.pdf')
assert.equal(mediaIdFromPath('/api/media/abc.pdf/Factuur-1.pdf'), 'abc.pdf')
assert.equal(mediaIdFromPath('/api/media/'), null)
assert.equal(mediaPath('abc.pdf'), '/api/media/abc.pdf')
assert.equal(mediaPath('abc.pdf', 'Factuur 1.pdf'), '/api/media/abc.pdf/Factuur%201.pdf')
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL (missing exports).
- [ ] **Step 3: Implement the functions above.** Filename: `<prefix>-<number with every run of characters outside [A-Za-z0-9-] replaced by "-", trimmed of "-">.pdf`. `invoiceFetchError(401|403)` = `Germanized geeft geen toegang met de WooCommerce-sleutel van de app (fout <status>).`; other statuses = `Factuur ophalen bij de winkel mislukt (fout <status>).`
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 2: Server: fetch, store, serve and send

**Files:**
- Create: `lib/invoices.ts`, `app/api/orders/[orderId]/invoice/route.ts`, `app/api/media/[id]/[name]/route.ts`
- Modify: `lib/woocommerce.ts`, `lib/media.ts`, `app/api/media/[id]/route.ts`, `middleware.ts`, `lib/email.ts`, `app/api/messages/route.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `storeMedia(buffer: Buffer, contentType: string): string` in `lib/media.ts` (used by `downloadAndStoreMedia`); `readMediaFile` returns null when `!isSafeMediaId(id)`.
  - `storeFetch(path: string, params?: Record<string,string>): Promise<Response>` in `lib/woocommerce.ts`: same credentials and query-string auth as `wcFetch`, any `wp-json` path, 15 s timeout, returns the raw Response.
  - `getInvoicePdf(orderId: number): Promise<{ number: string; pdf: Buffer } | null>` in `lib/invoices.ts`: `sab/v1/invoices?reference_id=<orderId>&per_page=20`, `pickInvoice`, then `sab/v1/invoices/<id>/pdf`, `pdfFromResponse`. Non-OK → throws `invoiceFetchError(status)`; no PDF in the answer → throws `De winkel gaf geen pdf terug voor factuur <number>.`
  - `POST /api/orders/<orderId>/invoice` with body `{ conversation_id }` → 200 `{ media: { id, contentType: 'application/pdf', name }, text }`, 404 `{ error: 'Nog geen factuur voor deze bestelling. Maak hem aan in WooCommerce.' }`, 502 `{ error }`. Session required. Language = the conversation's `detected_language`; order number from `getOrderById(orderId).number`.
  - Media items gain an optional `name`. `GET /api/media/<id>/<name>` serves like `/api/media/<id>` plus `Content-Disposition: inline; filename="<name sanitized>"`. Both routes reject `!isSafeMediaId(id)` with 400. Middleware verifies signed links with `mediaIdFromPath`.
  - `sendEmail(…, attachments?: Array<{ filename: string; content: Buffer; contentType: string }>)`.
  - `/api/messages`: WhatsApp media URLs use `mediaPath(id, name)` before `?type=…&<signature>`; the email branch attaches every media item read with `readMediaFile` (filename = `name` or id; unreadable → 400 `Bijlage niet gevonden`). `displayContent` for media without text: `📎 <name>` when a name exists.

- [ ] **Step 1:** Implement the interfaces above in the listed files.
- [ ] **Step 2: Run** `npx tsc --noEmit` and `npm test`. Expected: clean, all PASS.
- [ ] **Step 3: Check on a dev server with a temp DB** (store URL pointing at the real store with a dummy key): the invoice route → 502 with the Germanized message; no session → 307; a stored PDF served at `/api/media/<id>/Factuur-1.pdf` with a signed link → 200 `application/pdf` with the filename; `/api/media/..%2Fcs-assistant.db` → 400 or 404, never the file.
- [ ] **Step 4: Commit.**

### Task 3: Reply box and order details

**Files:**
- Modify: `components/OrdersModal.tsx`, `components/ChatWindow.tsx`

**Interfaces:**
- Consumes: Task 2's route and media item shape.
- Produces: `OrdersModal` prop `onAttachInvoice?: (invoice: { media: { id: string; contentType: string; name: string }; text: string }) => void`.

- [ ] **Step 1: OrdersModal:** in the selected order's details, a button "Factuur toevoegen" (FileText icon, same look as the label button); a spinner while loading; the error text below it in `text-danger`. On success: call `onAttachInvoice` (ChatWindow closes the modal).
- [ ] **Step 2: ChatWindow:** state `attachedMedia`; the preview row shows a PDF chip (`📎 name ✕`); `sendManual` sends `[...uploaded, ...attachedMedia]` and clears both; the invoice handler adds the media item, sets the text only when the box is empty, switches `sendChannel` to the channel of the customer's last inbound message (when that channel is available), closes the modal and focuses the box. Media bubbles show `📎 {name || 'Bijlage'}` for non-image/video/audio items.
- [ ] **Step 3: Run** `npx tsc --noEmit`, `npm test`, `npm run build`. Expected: clean, PASS, exit 0.
- [ ] **Step 4: Browser check** (Playwright on the dev server, invoice route stubbed by inserting a media item through the handler): the chip and line appear, the channel switches, and sending stores an outbound message whose bubble shows the PDF name.
- [ ] **Step 5: Commit and push main; watch the deploy.**
