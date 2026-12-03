# Bestelling vanuit to-do: implementatieplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Een knop bij verzend-to-do's die een WooCommerce-bestelling (pending) met adres en klantgegevens aanmaakt en in WordPress opent.

**Architecture:** Pure helpers in `lib/new-order.ts` (zonder imports, getest met `node --test`). `lib/woocommerce.ts` krijgt POST-aanroepen. Route `POST /api/todos/[id]/order` maakt of hergebruikt de bestelling. `TodoList` krijgt de knop.

**Tech Stack:** Next.js 15, better-sqlite3, WooCommerce REST v3.

**Spec:** docs/superpowers/specs/2026-12-03-todo-woo-order-design.md

## Global Constraints
- Status `pending`. Lege e-mail niet meesturen. `customer_id` alleen als > 0.
- Teksten in het Nederlands. Push naar main na tests en build.

## Review Focus
- Twee tikken tegelijk: precies één bestelling.
- Sleutel zonder schrijfrecht (401/403): melding noemt Lezen/Schrijven.
- To-do zonder gesprek of zonder bestelling: factuur = verzendadres, geen e-mail-veld.
- Notitie mislukt na aanmaken: bestelling blijft bewaard op de to-do.
- Pop-up geblokkeerd: link om de bestelling alsnog te openen.

### Task 1: `lib/new-order.ts`
- `splitName(name: string): { first_name: string; last_name: string }`
- `newOrderBody({ shipping: ShipAddress, billing: WooBilling | null, email: string, phone: string, customerId: number })`, met `status: 'pending'`, de shipping uit de to-do en de billing zoals in de spec.
- `orderNote(product: string): string`, met tekst "Aangemaakt vanuit de CS-app." plus " Mee te sturen: <product>." als het product er is.
- Tests in `tests/new-order.test.ts`: eerst rood, dan groen.

### Task 2: WooCommerce POST, route, opslag
- `createOrder(body)` geeft `WcOrder` terug, en `addOrderNote(id, note)`. Beide gebruiken `wcSend(method, endpoint, body)`. Bij 401/403 komt deze melding: "De WooCommerce-sleutel mag geen bestellingen aanmaken. Zet hem in WordPress op Lezen/Schrijven."
- `orderAdminUrl(id)`.
- Nieuwe kolommen in de tabel `todos`: `wc_order_id INTEGER` en `wc_order_number TEXT`.
- `POST /api/todos/[id]/order` geeft `{ admin_url, number, existing }` terug. De route claimt de to-do in het geheugen, zodat er maar één aanmaak tegelijk loopt.
- `GET /api/todos` levert ook `wc_order_number` en `order_url` mee.

### Task 3: UI
- In `TodoList` worden Label en Bestelling pictogramknoppen. Er komt een regel "Bestelling #…" bij, en een foutregel per to-do.
- `OrdersModal`: het badge `todo` wordt "Aangemaakt vanuit to-do".
- Controle: `npm test`, `npx tsc --noEmit` en `npm run build`. Daarna commit en push.
