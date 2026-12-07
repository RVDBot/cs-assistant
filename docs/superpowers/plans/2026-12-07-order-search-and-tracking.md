# Order search and parcel tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search conversations by content and order number; the AI drafts with the customer's orders, live parcel status and the order's e-mail address.

**Architecture:** Import-free helpers (parsing, matching, prompt text) with `node --test` tests; thin I/O modules for carrier calls and order saving; a new search route; the generate route gathers orders + statuses before calling Claude.

**Tech Stack:** Next.js 15 app router, better-sqlite3, React 19, Tailwind, node:test.

**Spec:** docs/superpowers/specs/2026-12-07-order-search-and-tracking-design.md

## Global Constraints

- Search from 3 characters; at most 50 results; archived included.
- Recent orders in the prompt: newest first, max 5, last 120 days. Live status for parcels from the last 60 days.
- Carrier calls: 8 s timeout each, 10 min cache; total tracking wait 10 s; order linking wait 15 s.
- A carrier or shop failure never fails a draft or a search.
- UI copy in Dutch; code comments in English.

## Review Focus

- A carrier answer with missing fields (no observations, empty colli, 404) → status unknown, no throw.
- Phone numbers in different shapes (+31 6…, 06 …, with spaces) match; short or empty numbers never match.
- A search query with `%` or `_` does not act as a wildcard.
- An order number query that WooCommerce returns several orders for only matches the exact number.
- A dismissed order is not linked again by the search.

---

### Task 1: Carrier status parsing (pure)

**Files:** Create `lib/tracking-status.ts`, Test `tests/tracking-status.test.ts`

**Interfaces — Produces:**
- `type Carrier = 'postnl' | 'dhl'`
- `carrierOf(provider: string, barcode: string): Carrier | null`
- `interface ParcelStatus { delivered: boolean; deliveredAt: string | null; phase: string; lastEvent: { at: string; text: string } | null; expected: { start: string; end: string } | null }`
- `parsePostnl(json: unknown, barcode: string): ParcelStatus | null`
- `parseDhl(json: unknown): ParcelStatus | null`
- `postnlUrl(barcode, country, postcode): string`, `dhlUrl(barcode, postcode): string`

Tests: carrier from names (PostNL, "post nl", DHL Parcel NL) and barcodes (3S…, JVGL…), unknown → null; PostNL delivered, in transit with eta, empty colli → null, garbage → null; DHL delivered (deliveredAt), last event is the newest, planned timeframe split on "/", empty array/404 text → null.

### Task 2: Carrier fetch with cache

**Files:** Create `lib/tracking.ts`

**Interfaces — Produces:** `fetchParcelStatus(t: { provider: string; number: string }, address: { postcode: string; country: string }): Promise<ParcelStatus | null>`. Consumes Task 1. 8 s timeout, 10 min Map cache keyed by carrier+barcode, null on any failure.

### Task 3: Orders prompt context (pure)

**Files:** Create `lib/order-context.ts`, Test `tests/order-context.test.ts`

**Interfaces — Produces:**
- `interface PromptOrder { number; status; statusLabel; dateCreated; billing: { email; first_name; last_name; address_1; address_2; postcode; city; country }; shipping: same shape; items: { name; quantity }[]; tracking: { tracking_provider; tracking_number; tracking_link; date_shipped }[] }`
- `recentOrders(orders: PromptOrder[], now: Date, max = 5, days = 120): PromptOrder[]`
- `needsLiveStatus(order: PromptOrder, now: Date, days = 60): boolean`
- `shippedDate(raw: string): string | null` (unix seconds or ISO → `YYYY-MM-DD`)
- `ordersPromptContext(orders: PromptOrder[], statuses: Record<string, ParcelStatus | null>, customerEmail: string | null): string`

Tests: newest first and capped; old orders dropped; no orders → text saying none were found; tracking line with carrier, code, link, ship date; live status delivered / last event / expected window; status unknown text; order e-mail differs from the conversation's → flagged; same address (case) → not flagged.

### Task 4: Generate route + prompt

**Files:** Modify `app/api/ai/generate/route.ts`, `lib/claude.ts`; Create `lib/conversation-orders.ts`

- `gatherCustomerOrders(conversationId: number, customerEmail: string | null): Promise<string>` in `lib/conversation-orders.ts`: run the orders GET (auto-detect, or `refresh=1` when linked) capped at 15 s, read `customer_orders`, `recentOrders`, fetch statuses for `needsLiveStatus` orders in parallel capped at 10 s, return `ordersPromptContext(...)`.
- `generateAnswer` gets `customerOrders?: string` → section `## This customer's orders (web shop)` plus rules (use for order/delivery questions, give link + status in plain words, no internal codes, e-mail check, never claim changes).
- Verify: `npx tsc --noEmit`, `npm test`.

### Task 5: Search API

**Files:** Create `lib/conversation-search.ts`, `tests/conversation-search.test.ts`, `lib/order-store.ts`, `app/api/conversations/search/route.ts`; Modify `app/api/orders/route.ts` (use `saveOrderData` from `lib/order-store.ts`).

**Interfaces — Produces:**
- `escapeLike(q: string): string` (escapes `\ % _`, used with `ESCAPE '\'`)
- `snippetAround(text: string, q: string, radius = 40): string`
- `orderNumberQuery(q: string): string | null` → `COM2613099` for `COM2613099`, `com-2613099`, `2613099`; null for text or fewer than 5 digits
- `phoneMatches(a: string | null, b: string | null): boolean` (last 9 digits, both ≥ 9 digits)
- `saveOrderData(db, convId, order: WcOrder, details: OrderDetails, sources: string[])` moved unchanged
- `GET /api/conversations/search?q=` → `{ results: (Conversation & { match: { kind: 'order' | 'message' | 'contact'; text: string } })[]; orderLookupError?: string }`

Tests for the four helpers incl. `%`/`_` escaping and phone shapes.

### Task 6: Conversation list UI

**Files:** Modify `components/ConversationList.tsx`

- From 3 characters: debounce 300 ms, abortable fetch, merge server results with the local filter (server row wins), show the match text (Package icon for orders) instead of the last message, "Gearchiveerd" chip, "Zoeken in berichten en bestellingen…" while loading.
- Verify: `npx tsc --noEmit`, `npm run build`.
