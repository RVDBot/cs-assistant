# Verzendlabels vanuit de to-do's — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Klantnaam in een to-do linkt naar het gesprek; verzend-to-do's krijgen MyParcel-labels, los of met meerdere tegelijk op één A4, via een tussenvenster met adres en pakkettype.

**Architecture:** Pure helpers in `lib/shipping.ts` (adres splitsen, controleren, verzending herkennen, naam vinden), MyParcel-aanroepen in `lib/myparcel.ts`, een eigen PDF-route. `todos` krijgt verzendvelden; de AI vult ze bij het voorstel; `LabelSheet` print.

**Tech Stack:** Next.js 15 (app router), React 19, better-sqlite3, Anthropic SDK (strict tool), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-02-todo-labels-design.md`

## Global Constraints
- UI-teksten in het Nederlands; bestaande stijlklassen (`bg-surface-2`, `text-accent`, `Sheet`).
- `lib/shipping.ts` zonder imports, zodat `tests/` het direct met `node --test` laadt.
- MyParcel: `carrier: 1`, `format=A4`, posities 1 = linksboven … 4 = rechtsonder, ids gescheiden door `;`.
- Pakkettypen: `ongefrankeerd: 3, brievenbuspakje: 2, klein_pakket: 6, normaal_pakket: 1` (zoals nu).
- Na printen niet automatisch afvinken.

## Review Focus
- WooCommerce-adres met huisnummer in `address_2` (NL-checkout) → huisnummer wordt aan de straat geplakt, niet "Huisnummer ontbreekt". Test in Task 1.
- Belgisch of Duits adres → BE gesplitst met `box_number`, overige landen hele regel in `street`. Test in Task 1.
- Label nog niet klaar direct na aanmaken (MyParcel 404) → PDF-route probeert opnieuw. Task 2.
- Pop-upblokker (iOS Safari na `await`) → venster opent leeg op de klik, anders link "Labels openen". Task 5.
- Klantnaam is leeg, een telefoonnummer of e-mail, of alleen de voornaam staat in de titel → geen kapotte link, voornaam wordt wel gevonden. Test in Task 1.
- Al geprinte to-do opnieuw in het venster → standaard uitgevinkt, met "Label geprint". Task 5.

---

### Task 1: Pure verzendhelpers

**Files:**
- Create: `lib/shipping.ts`
- Test: `tests/shipping.test.ts`

**Interfaces:**
- Produces:
  - `interface ShipAddress { name: string; address_1: string; postcode: string; city: string; country: string }`
  - `PACKAGE_TYPES: Record<string, number>` en `LABEL_TYPES: { id: string; label: string }[]` (Ongefrankeerd, Brievenbuspakje, Klein pakket, Normaal pakket)
  - `parseStreet(line: string): { street: string; number: string; number_suffix: string }`
  - `toRecipient(a: ShipAddress): Record<string, string>`
  - `addressProblem(a: ShipAddress | null): string | null`
  - `cleanShipAddress(input: unknown): ShipAddress | null`
  - `parseShipAddress(raw: string | null): ShipAddress | null`
  - `addressFromOrder(o: WooAddressLike): ShipAddress` met `WooAddressLike = { first_name?: string; last_name?: string; address_1?: string; address_2?: string; postcode?: string; city?: string; country?: string }`
  - `newestOrderAddress(orders: { number: string; dateCreated: string; shipping?: WooAddressLike; billing?: WooAddressLike }[]): { address: ShipAddress; orderNumber: string } | null`
  - `isShippingTitle(title: string): boolean`, `isShipTodo(t: { ship: number | null; title: string }): boolean`
  - `findNameInTitle(title: string, name: string | null): { start: number; end: number } | null`
  - `labelPositions(start: number): string`
  - `shipmentIds(json: unknown): number[]`

- [ ] **Step 1: Write the failing tests** (`tests/shipping.test.ts`)

```ts
parseStreet('Kerkstraat 12') → { street: 'Kerkstraat', number: '12', number_suffix: '' }
parseStreet('Kerkstraat 12 A') / ('Kerkstraat 12-hs') → number '12', suffix 'A' / 'hs'
parseStreet('1e Helmersstraat 5') → street '1e Helmersstraat', number '5'
toRecipient NL '1234 ab' → postal_code '1234AB', street/number gesplitst, cc 'NL', person
toRecipient BE 'Rue Haute 5 B2' → number '5', box_number 'B2', geen number_suffix
toRecipient DE 'Hauptstraße 7' → street 'Hauptstraße 7', geen number
addressProblem: null → 'Geen adres'; lege naam → 'Naam ontbreekt'; NL zonder huisnummer → 'Huisnummer ontbreekt'; NL postcode '12345' → 'Postcode klopt niet'; geldig → null
addressFromOrder({ address_1: 'Kerkstraat', address_2: '12a', ... }) → address_1 'Kerkstraat 12a'
addressFromOrder({ address_1: 'Kerkstraat 12', address_2: 'achterom', ... }) → address_1 'Kerkstraat 12'
newestOrderAddress: nieuwste dateCreated wint; shipping zonder address_1 → billing; leeg → null
isShippingTitle true: 'Verstuur uncoated kabel naar Daphne Stinis', 'Vervangend handvat opsturen naar Lisa', 'Stuur nieuwe rope naar Jan', 'Nasturen ontbrekend handvat', 'Pakket verzenden'
isShippingTitle false: 'Terugbetaling verwerken', 'Voorraad checken', 'Mail doorsturen naar leverancier'
isShipTodo: ship 0 wint van titel; ship 1 wint; null → titel
findNameInTitle('Verstuur kabel naar Daphne Stinis', 'Daphne Stinis') → range van 'Daphne Stinis'
findNameInTitle('Handvat opsturen naar Lisa', 'Lisa de Vries') → range van 'Lisa'
findNameInTitle('Verstuur naar Annelies', 'Anne') → null (heel woord)
findNameInTitle(…, null | '' | '+31612345678' | 'a@b.nl') → null
labelPositions(1) → '1;2;3;4'; (3) → '3;4'; (9) / (0) → '1;2;3;4'
shipmentIds({ data: { ids: [{ id: 5 }, { id: 6 }] } }) → [5, 6]; ({ data: { ids: [7] } }) → [7]; ({}) → []
cleanShipAddress({ name: ' Jan ', country: 'nl', … }) → getrimd, country 'NL'; alles leeg of geen object → null
```

- [ ] **Step 2:** `npm test` → FAIL (module ontbreekt)
- [ ] **Step 3: Implement `lib/shipping.ts`.** Straat-regex: `^(.*?)\s+(\d+)\s*[-/ ]?\s*([A-Za-z0-9]{0,6})$`. Naam: hele-woordgrens met `\p{L}\p{N}` (vlag `iu`), eerst volledige naam, dan eerste woord (≥ 2 letters). Verzend-regex: `\b(?:ver|op|na|toe)?stu(?:ur|urt|ren)\b|\bverzend(?:en)?\b` (i). Postcode verplicht behalve IE; NL-patroon `^\d{4}\s?[A-Za-z]{2}$`. `person` max 40 tekens.
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5: Commit** `Shipping helpers: split, check and recognise addresses for labels`

### Task 2: MyParcel-client, PDF-route, bestaande knop gerepareerd

**Files:**
- Create: `lib/myparcel.ts`, `app/api/myparcel/labels/route.ts`
- Modify: `app/api/myparcel/route.ts`

**Interfaces:**
- Consumes: `toRecipient`, `PACKAGE_TYPES`, `shipmentIds`, `labelPositions` (Task 1)
- Produces:
  - `createShipments(items: { address: ShipAddress; packageType: string; description?: string }[]): Promise<number[]>` — gooit `Error` met NL-melding (sleutel ontbreekt, MyParcel-fout met status en tekst, geen ids)
  - `fetchLabelPdf(ids: number[], start: number): Promise<ArrayBuffer>` — `Accept: application/pdf`, tot 5 pogingen met 1,5 s pauze bij 404
  - `labelPdfPath(ids: number[], start?: number): string` → `/api/myparcel/labels?ids=1;2&start=1`
  - `GET /api/myparcel/labels?ids=…&start=…` → PDF `inline; filename="labels.pdf"`, `Cache-Control: no-store`; ids alleen cijfers, max 100
  - `POST /api/myparcel` (bestelling) → `{ success, shipment_id, label_url: labelPdfPath([id]) }`

- [ ] **Step 1:** `lib/myparcel.ts` met `getApiKey`/`authHeader` uit de oude route; `label_description` = beschrijving afgekapt op 100.
- [ ] **Step 2:** Oude route: `addressFromOrder(shipping)` → `createShipments`; poll-lus weg.
- [ ] **Step 3:** PDF-route.
- [ ] **Step 4:** `npx tsc --noEmit` → geen fouten
- [ ] **Step 5: Commit** `MyParcel: read shipment ids as objects; labels via own PDF route`

### Task 3: Opslag en to-do-API

**Files:**
- Modify: `lib/db.ts` (na `CREATE TABLE todos`), `app/api/todos/route.ts`, `app/api/todos/[id]/route.ts`
- Create: `app/api/todos/labels/route.ts`

**Interfaces:**
- Consumes: Task 1 en Task 2
- Produces:
  - Kolommen: `ship INTEGER` (NULL), `ship_address TEXT`, `label_shipment_id INTEGER`, `label_printed_at DATETIME`
  - `GET /api/todos` → elke to-do plus `ship: boolean` (via `isShipTodo`), `label_printed_at`
  - `POST /api/todos` en `PATCH /api/todos/:id` accepteren `ship: boolean` en `ship_address` (via `cleanShipAddress`; `null` wist)
  - `GET /api/todos/labels` → `{ todos: { id, title, conversation_id, customer_name, address: ShipAddress | null, source: 'todo' | 'order' | null, order_number: string | null, label_printed_at: string | null }[] }`, alleen open verzend-to-do's; zonder `ship_address` komt het adres uit `newestOrderAddress` over `customer_orders.order_data`
  - `POST /api/todos/labels` body `{ items: { id: number; address: ShipAddress; package_type: string }[], start: number }` → controleert elk adres (`addressProblem`, melding met de to-do-titel), maakt alle zendingen in één keer, slaat per to-do `ship = 1`, `ship_address`, `label_shipment_id`, `label_printed_at` op → `{ pdf_url }`

- [ ] **Step 1:** Migraties (patroon `try { ALTER … } catch {}`).
- [ ] **Step 2:** Routes.
- [ ] **Step 3:** `npx tsc --noEmit` → geen fouten
- [ ] **Step 4: Commit** `To-do's remember shipping address and printed labels`

### Task 4: AI herkent verzending en adres; to-do-venster

**Files:**
- Modify: `lib/claude.ts:333-411`, `app/api/todos/suggest/route.ts`, `components/TodoSheet.tsx`
- Create: `components/AddressFields.tsx`

**Interfaces:**
- Consumes: `ShipAddress`, `newestOrderAddress`, `cleanShipAddress`
- Produces:
  - `TODO_TOOL` extra verplicht: `ship: boolean`, `address: { name, address_1, postcode, city, country }` (strings, `additionalProperties: false`); regels: alleen een bezorgadres dat de klant in het gesprek gaf, anders alles leeg; land als ISO-2.
  - `suggestTodo` → `{ found, title, details, ship: boolean, address: ShipAddress | null }`
  - Suggest-route → extra `ship`, `address`, `order_address: ShipAddress | null`, `order_number: string | null`
  - `AddressFields({ value: ShipAddress; onChange: (a: ShipAddress) => void })`: Naam, Straat en huisnummer, Postcode, Plaats, Land
  - TodoSheet: schakelaar "Verzenden"; aan → bronregel ("Adres uit het gesprek" / "Adres uit bestelling #1234" / "Geen adres gevonden") en `AddressFields`; opslaan stuurt `ship` en `ship_address`.

- [ ] **Step 1–3:** Tool, route, venster.
- [ ] **Step 4:** `npx tsc --noEmit` → geen fouten
- [ ] **Step 5: Commit** `To-do proposal recognises shipments and the address from the conversation`

### Task 5: Labelvenster en to-do-lijst

**Files:**
- Create: `components/LabelSheet.tsx`
- Modify: `components/TodoList.tsx`

**Interfaces:**
- Consumes: `GET/POST /api/todos/labels`, `AddressFields`, `LABEL_TYPES`, `addressProblem`, `findNameInTitle`, `announceTodosChanged`
- Produces:
  - `LabelSheet({ only?: number; onClose })`: `only` gezet → alleen die to-do aangevinkt, anders alle nog niet geprinte. Per regel: vinkje, titel, klantnaam, adres op één regel + "Wijzig" (klapt `AddressFields` open), probleemtekst in rood (vinkje uit zolang er een probleem is), pakkettype. Onderaan "Begin op vak" 1–4 en knop "n labels printen". Klik: `window.open('', '_blank')` vóór de fetch; daarna `location.href = pdf_url` of link "Labels openen"; bij fout venster dicht + melding. Laatst gekozen pakkettype in `localStorage` (`label-package-type`, in try/catch).
  - TodoList: naam in titel als accent-link (zelfde knop opent gesprek), anders naam eronder zoals nu; knop met printer "Label" op verzend-to-do's; "Label geprint" onder de titel; kopknop printer + aantal open verzend-to-do's zonder label.

- [ ] **Step 1–2:** Componenten.
- [ ] **Step 3:** `npm test && npm run build` → tests groen, build zonder fouten
- [ ] **Step 4: Commit** `To-do list: customer name links to the conversation; print labels in one go`
