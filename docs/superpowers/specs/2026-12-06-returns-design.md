# Retouren uit het Bee-portal in de CS-app

## Waarom
Als het fulfilmentcentrum (Bee) een retour verwerkt, ziet de eigenaar dat alleen in het portal Bee Hive of in losse mails "Retour verwerkt …: 1x SR_<SKU>". Dan moet hij zelf de bestelling opzoeken, uitrekenen wat er terug moet en de klant berichten. Hij wil de retour zien waar hij klantenservice doet, met de artikelen, een knop naar de bestelling en een knop die het juiste bedrag terugbetaalt.

## Wat er binnenkomt
Bee Hive is een Firebase-app (project `ff-fulfilment`). Retourregels staan in Firestore `stock_channel/SR/returnitems`, één document per artikelregel:
- `id` (Bee-retour-ID, bv. 7546016), `returnDate` (timestamp), `externalOrderNumber` (bv. `SRS65667`), `sku` (`SR_<Woo-SKU>`), `quantity`, `returnReason` (meertalig, bv. "Niet afgehaald bij afhaalpunt / Not collected at pick-up point / …"), `type` (`RETOUR` | `RETOUR_BESCHADIGD`), `comment`, `orderType`, `notification_id`.
- `SRS<n>` = WooCommerce-order met REST-id `<n>` (geverifieerd: SRS65529 → COM2612574, SRS65667 → COM2612696).
- Volume: 507 regels sinds 2022, ~90–115 per jaar. Prefixen: SRS 257, SRH 162, SRD 36, SRH#-# 29, SRN 23. Meest voorkomende reden: "Reden onbekend"; daarna "Niet afgehaald", "Kapot", "Verkeerd product verstuurd".
- Bundels (WooCommerce Product Bundles): de prijs staat op de hoofdregel (`bundled_items: [ids]`), de onderdelen staan op €0 met eigen SKU en `bundled_by: <hoofdregel-id>`. Bee noemt alleen de onderdelen.

Toegang: inloggen met e-mail/wachtwoord via Firebase Auth (`identitytoolkit … accounts:signInWithPassword`, publieke web-key van het portal), dan Firestore REST `runQuery`. Werkend voorbeeld: `~/Developer/Belasting/scripts/bee_opslag.py`. Collecties opvragen mag niet; `returnitems` op `returnDate` filteren wel.

## Doelen
- De app haalt elke 15 minuten nieuwe retourregels uit Bee Hive (alleen lezen).
- Regels van dezelfde bestelling worden één **retour**.
- **Heeft de klant een gesprek met berichten:** in dat gesprek verschijnt op het moment van de retour een **retourblok** in de chat, en het gesprek komt bovenaan als ongelezen. Geen aparte regel in de lijst.
- **Anders:** een **retourregel** tussen de gesprekken ("Retour ontvangen voor COM2612696"). Een tik opent het als een chat met het retourblok bovenin (zoals een orderfout), "Nog geen contact met deze klant" eronder, AI-paneel rechts.
- Het retourblok toont: datum, reden, beoordeling (beschadigd of niet), de artikelen (naam, variant, SKU, aantal, prijs), de bestelstatus en wat er al is terugbetaald, een knop **"Bestelling openen"** (WooCommerce-admin) en **"Terugbetalen € X"**.
- **Terugbetalen** stort het geld echt terug via de betaalprovider van de bestelling (WooCommerce refund met `api_refund: true`; Mollie en PayPal ondersteunen dit). Pas na een bevestiging met het bedrag.
  - Standaard: de geretourneerde artikelen. Is de **hele bestelling** retour, dan ook de verzendkosten.
  - Per regel een vinkje (vooraf ingevuld), plus een vinkje "Verzendkosten"; het bedrag rekent mee.
- Het AI-paneel kent de retour (artikelen, reden, of en hoeveel er is terugbetaald) en kan de klant een bericht opstellen, ook als die nooit iets stuurde.
- Pushmelding bij een nieuwe retour.

## Geen doelen
- Niets automatisch terugbetalen of aanpassen. Alleen de knop, na bevestiging.
- Geen voorraad terugboeken in WooCommerce (`api_restock: false`); de voorraad komt van Bee.
- Geen schrijven in Bee Hive.
- Geen opnieuw verzenden of omruilen vanuit de app.

## Anti-doelen
- Nooit dubbel terugbetalen: niet door een dubbele klik, niet door een herhaalde poll, niet als er in WooCommerce al is terugbetaald.
- Nooit meer terugbetalen dan nog openstaat op de bestelling.
- Een storing bij Bee (wachtwoord gewijzigd, portal veranderd) mag de mail- en WhatsApp-verwerking niet hinderen.
- Het Bee-wachtwoord verschijnt nooit in logs of in de browser.

## Aanpakken
- **A. Rechtstreeks uit Bee Hive (Firestore REST)** (gekozen door de eigenaar): gestructureerde gegevens per regel. Nadeel: geen officiële API, kan zonder waarschuwing veranderen; Bee-wachtwoord staat op de server.
- **B. Bee's mails "Retour verwerkt …" via een Proton-label**, zoals de orderfouten: hergebruikt bestaande code, geen nieuw wachtwoord. Nadeel: afhankelijk van de mailopmaak. Niet gekozen.

## Besluiten van de eigenaar
- Bron: Bee Hive rechtstreeks.
- Retour als regel in de lijst, of als blok in het klantgesprek als dat er is; knop naar de bestelling.
- Knop terugbetalen voor de geretourneerde artikelen; hele bestelling retour → hele bestelling plus verzendkosten.
- Terugbetalen = geld echt terug via Mollie/PayPal (optie A), met bevestiging.
- Alleen SRS-retouren; SRH (eventvoorraad terug) negeren.

## Ontwerp

### Instellingen
- In Instellingen een blok "Fulfilment (Bee Hive)": e-mail en wachtwoord, opgeslagen in de bestaande `settings`-tabel (`bee_hive_email`, `bee_hive_password`). Het wachtwoord gaat nooit terug naar de browser (de API geeft alleen "ingesteld: ja/nee"). Leeg = retouren uit.
- Web-key (`AIzaSyBoYJecqK9JgDhpoZUvDLCku5B3PuGtDl0`), project `ff-fulfilment` en kanaal `SR` als constanten in de code.

### Ophalen (`lib/bee.ts`)
- `beeLogin()` → idToken (cache tot vlak voor `expiresIn`); `fetchReturnItems(since: Date)` → `runQuery` op `stock_channel/SR/returnitems` met `returnDate >= since`.
- Elke 15 minuten in de bestaande achtergrondronde (naast de orderfout-sweep, met eigen "loopt al"-vlag en een time-out van 2 minuten).
- Venster: `returnDate >= laatste geziene returnDate − 2 dagen`; dubbelen eruit op het Firestore-document-ID. **Eerste keer: de laatste 30 dagen** (zodat er direct iets te zien is; oude kunnen met "Afgehandeld" weg).
- Fout bij inloggen of ophalen: loggen (zonder wachtwoord), volgende ronde opnieuw. Na 3 mislukte rondes op rij één melding in Instellingen ("Bee Hive: inloggen mislukt").

### Ontleden (pure functies, `lib/returns.ts`, getest met `node --test`, geen runtime-imports)
- `parseReturnItem(doc)` → `{ beeDocId, beeId, returnedAt, externalOrder, wcOrderId: number|null, sku (zonder SR_), quantity, reason (eerste taal, voor de "/"), damaged: boolean, comment }`. `wcOrderId` alleen bij `^SRS(\d+)$`.
- `planRefund(order, returnedLines)` → per orderregel `{ lineId, name, sku, qty, amount, tax, checked, note? }` + `shipping { amount, tax, checked }` + `fullOrder: boolean` + `maxRefundable`:
  - SKU-match op orderregels; aantal = min(geretourneerd, besteld − al terugbetaald).
  - Onderdeel van een bundel (`bundled_by`): telt mee voor de hoofdregel. Zijn alle onderdelen van de hoofdregel retour (in de bestelde aantallen), dan wordt de hoofdregel aangevinkt met zijn volle prijs. Zo niet: onderdeel tonen met €0 en de notitie "onderdeel van set, geen eigen prijs"; de hoofdregel staat dan wel in de lijst maar niet aangevinkt.
  - `fullOrder` = elke betaalde regel van de bestelling is volledig retour (bundels via hun onderdelen). Dan verzendkosten aangevinkt.
  - Bedragen inclusief btw (`total + total_tax`, pro rata per aantal), afgerond op centen.
  - `maxRefundable` = `order.total − som(order.refunds)`; het totaal wordt daarop afgekapt.
- `refundRequest(plan, selection)` → body voor `POST orders/{id}/refunds`: `{ amount, reason, line_items: [{ id, quantity, refund_total, refund_tax: [{ id: <tax rate id>, refund_total }] }], api_refund: true, api_restock: false }`; verzendregel als line_item met zijn id. Reden: "Retour ontvangen bij Bee (<reden>)".
- `returnMessageMode`, `returnPromptContext(item)` naar het voorbeeld van de orderfouten (Engels, voor de AI).

### Opslag
- `returns`: `id`, `wc_order_id`, `external_order`, `order_number`, `status` (`open` | `refunded` | `dismissed`), `reason`, `damaged`, `first_seen`, `returned_at` (vroegste regel), `conversation_id` (FK, ON DELETE SET NULL), `customer_name`, `country`, `order_data` (JSON), `refund_id`, `refund_amount`, `refunded_at`, `refunding_since` (slot tegen dubbel), `seen`.
- `return_items`: `bee_doc_id` (PK), `return_id`, `sku`, `quantity`, `bee_id`, `returned_at`, `reason`, `damaged`.
- Nieuwe regel voor een bestelling met een **open** retour → bij die retour. Anders → nieuwe retour.
- Bij een nieuwe retour: order ophalen, gesprek zoeken met `matchConversation` (e-mail, dan telefoon). Zonder gesprek: wel een verborgen gesprek aanmaken zoals bij orderfouten (`ensureConversationForOrder`), zodat het AI-paneel en een eerste mail werken.
- Niet-SRS-ordernummers worden genegeerd (alleen gelogd): SRH zijn producten die na een event teruggaan naar voorraad; SRD en SRN zijn van vóór 2024.
- Bij het samenvoegen van gesprekken (`mergeConversations`) en het opnemen van een verborgen gesprek (`absorbHiddenOrderErrorConversation`, bij handmatig koppelen van een bestelling) verhuizen retouren mee, net als orderfouten.

### Weergave
- `/api/returns` (lijst open retouren), `/api/returns/[id]` (GET; PATCH `{seen}` / `{status:'dismissed'}`), `/api/returns/[id]/refund` (POST met de selectie).
- **Lijst:** retouren waarvan het gesprek berichten heeft → geen eigen regel; het gesprek krijgt `unread` en zijn plek in de lijst schuift naar `returned_at` als dat later is. Overige open retouren → eigen regel met icoon (pakket met pijl terug), "Retour ontvangen voor COMx", tweede regel "naam · land · N artikelen".
- **Chat:** `ChatWindow` krijgt naast de berichten een lijst retouren van het gesprek en voegt een `ReturnCard` in op tijdstip `returned_at`. Een afgehandelde of terugbetaalde retour blijft als compact blok in de geschiedenis staan ("Retour ontvangen · € X terugbetaald op …").
- **ReturnCard:** zie Doelen. "Terugbetalen € X" opent een bevestiging: "€ X terugstorten via <betaalmethode> aan <naam>? Dit kan niet ongedaan worden." Daarna: "€ X terugbetaald" of de foutmelding.

### Terugbetalen (server)
1. Retour moet `open` zijn en `refunding_since` leeg (of ouder dan 10 min); zet `refunding_since` in één UPDATE … WHERE (atomair slot). Anders 409.
2. Order vers ophalen; plan opnieuw berekenen met de vers opgehaalde `refunds`; de gekozen regels moeten nog terug te betalen zijn en het bedrag ≤ `maxRefundable`. Anders 409 met uitleg.
3. `POST orders/{id}/refunds`. WooCommerce maakt de terugbetaling ongedaan als de provider faalt, en geeft dan een fout.
4. Gelukt → status `refunded`, `refund_id`, `refund_amount`, `refunded_at`. WooCommerce stuurt de klant zelf de terugbetaalmail.
5. Fout van WooCommerce → 502 met de melding, slot weg, retour blijft open. Time-out → 502 "WooCommerce reageerde niet. Controleer de bestelling: de terugbetaling kan toch zijn gedaan." en het slot blijft 10 minuten staan; bij de volgende poging laat stap 2 een al bestaande terugbetaling zien.

### AI-paneel
- `/api/ai/generate` kent naast de orderfout ook de open (of zojuist terugbetaalde) retour van het gesprek: artikelen, reden, of er is terugbetaald en hoeveel. Eerste bericht zonder inkomend bericht mag, zoals bij orderfouten.

## Mijn keuzes (te controleren door de eigenaar)
- Eerste keer de laatste 30 dagen ophalen, daarna alleen nieuw.
- Elke 15 minuten kijken.
- Staat de bestelling op geannuleerd of al (deels) terugbetaald, dan toont de kaart dat opvallend ("Bestelling is geannuleerd: controleer of er al buiten WooCommerce is terugbetaald"); de knop blijft beschikbaar, het bedrag is afgekapt op wat nog openstaat.
- Betaalmethode zonder automatische terugbetaling (bv. bankoverschrijving): WooCommerce geeft een fout; die wordt getoond, er verandert niets.
- Het Bee-wachtwoord staat net als de WooCommerce-sleutels onversleuteld in de database van de app.
- Pushmelding met link `/?return=<id>`.

## Aan de bouwer
- Iconen, precieze teksten in de kaart, opmaak volgens de bestaande tokens (warning/success), zoals `OrderErrorCard`.
- Hoe de poll technisch aan de achtergrondronde hangt (naar het voorbeeld van de orderfout-sweep).
