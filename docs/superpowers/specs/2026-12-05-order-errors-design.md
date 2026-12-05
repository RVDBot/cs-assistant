# Orderfouten van het fulfilmentcentrum in de CS-app

## Waarom
Het fulfilmentcentrum (peter@pakketpakket.nl) mailt een "Melding SRS: ERROR SRS/SRD" als het een bestelling niet kan verwerken, tot 6× per dag zolang de fout bestaat. Die mails raken verstopt in de mailbox; een bestelling blijft dan dagen liggen. De eigenaar wil de fout zien waar hij klantenservice doet, het adres direct kunnen verbeteren, en de klant vanuit de app kunnen berichten (vooral bij een uitverkocht artikel, met een alternatief).

## Wat er binnenkomt
Body: `<wc order id> error: <melding> JSON: <volledige WooCommerce-order>`. Soorten in 131 unieke meldingen sinds 2024:
- `AddressError::001:: Invalid shipping address: <adres>` (101×) → **adresfout**
- `SR_<SKU>` (soms meerdere, komma-gescheiden; 21×): artikel met die SKU is niet leverbaar → **uitverkocht**. Voorbeeld: `SR_SR020406` = RPM Speed Rope 4.0 Session – Chili Pepper.
- `ShippingOrderError::001:: Failed to push shipping order to fulfilment center` (9×) → **storing** bij hen
- Al het andere → **onbekende fout** (melding letterlijk tonen)

## Doelen
- De meldingen worden opgehaald uit het Proton-label `Labels/Order Error` (eigenaar heeft een filter dat ze daarin zet, gelezen markeert en archiveert).
- Per bestelling + soort fout één **orderfout-item** tussen de gesprekken in de lijst: "⚠ Bestelling COM2613099 heeft een verkeerd adres" / "…heeft een uitverkocht artikel" / "…kon niet naar het fulfilmentcentrum" / "…heeft een fout". Herhaalde meldingen tellen op, geen nieuw item.
- Een tik opent het als een chat: bovenin een kaart met wat er mis is, daaronder de berichten met die klant (als die er zijn), rechts het AI-paneel.
- **Adresfout:** kaart toont het huidige verzendadres en een voorgesteld verbeterd adres in bewerkbare velden, met een knop **"Adres aanpassen"** die het verzendadres in WooCommerce bijwerkt en een ordernotitie toevoegt.
- **Uitverkocht:** kaart toont het artikel dat op is (SKU, productnaam, variant) en de alternatieven: andere varianten van hetzelfde product die op voorraad zijn (SKU, naam, variant, voorraad). Geen knop; het product vervangen doet de eigenaar in WordPress.
- **AI-paneel** kent de fout, het (eventueel aangepaste) adres en de alternatieven, en kan een eerste bericht aan de klant opstellen, ook als de klant nog nooit iets stuurde.
- Pushmelding bij een nieuw orderfout-item.

## Geen doelen
- Niets automatisch aanpassen: een bestelling verandert alleen door de knop "Adres aanpassen" (regel van de eigenaar).
- Geen artikel vervangen vanuit de app (besluit eigenaar: dat vergt vaak overleg met de klant en raakt prijs/voorraad).
- Geen klantgesprek met "Peter": de meldingen worden nooit als bericht opgeslagen.
- Geen import van meldingen van vóór de start (alleen wat na de eerste check in het label komt).

## Anti-doelen
- Zes meldingen per dag mogen nooit zes items of zes pushmeldingen worden.
- Het label `Labels/Customer service` en de bestaande mailverwerking blijven onveranderd werken.
- Geen lege klantgesprekken in de lijst door een orderfout.

## Aanpakken
- **A. Proton-filter naar een eigen label, app leest dat label** (gekozen): app raakt alleen die map aan, hergebruikt de IMAP-code. Filter staat er al.
- **B. App zoekt zelf in de inbox naar mails van Peter:** geen filter nodig, maar toegang tot de hele inbox en de huidige code markeert als gelezen.
- **C. API/webhook bij pakketpakket:** netst, maar onbekend of het bestaat.
- Afgevallen: WooCommerce scannen op orders die lang op "processing" staan; vertelt niet wát er mis is.

## Besluiten van de eigenaar
- Item tussen de gesprekken, opent als chat met de fout bovenin; AI-paneel rechts voor berichten aan de klant.
- Adresvoorstel bewerkbaar, en direct door te voeren met een knop.
- Uitverkocht: alternatieven tonen (SKU, productnaam, variant), communicatie via de AI; geen vervangknop.
- Bron: label `Labels/Order Error`.

## Ontwerp

### Ophalen
- Nieuwe kolom `email_accounts.order_error_mailbox` (TEXT, leeg = uit), in te stellen bij het e-mailaccount in Instellingen (veld "Map met orderfouten"). Voor het Speed Rope Shop-account: `Labels/Order Error`.
- In dezelfde pollronde als de klantmail, per account met die map: een tweede pass over die map met eigen `order_error_last_uid` / `order_error_uid_validity` (zelfde `uidPlan`-logica als nu). Eerste keer: alleen de positie noteren (geen backlog).
- Alleen lezen: `BODY.PEEK`, geen vlaggen zetten, niets verplaatsen.
- Alleen mails waarvan het onderwerp `ERROR` bevat worden verwerkt; de rest in die map wordt genegeerd (gelogd).

### Ontleden (pure functie, `lib/order-error.ts`, getest met `node --test`)
- `parseOrderErrorMail(subject, text)` → `{ wcOrderId, orderNumber, kind: 'address'|'stock'|'push'|'unknown', message, skus: string[], order: <JSON-object of null> }`.
- `kind` volgens de lijst onder "Wat er binnenkomt". Bij `stock` de SKU's uit `SR_<SKU>`.
- Het JSON-deel kan door de mailclient ingekort of HTML-escaped zijn; ontleden mag mislukken, dan `order: null` en wordt de order via de WooCommerce-API opgehaald.

### Opslag
Nieuwe tabel `order_errors`:
- `id`, `wc_order_id`, `order_number`, `kind`, `message` (laatste letterlijke melding), `skus` (JSON), `status` (`open` | `fixed` | `resolved` | `dismissed`), `occurrences`, `first_seen`, `last_seen`, `conversation_id` (klantgesprek, mag NULL), `suggestion` (JSON: voorgesteld adres + uitleg, of alternatieven), `fixed_address` (JSON, na "Adres aanpassen"), `fixed_at`, `resolved_at`, `seen` (gelezen in de app, voor vet/ongelezen).
- Uniek op (`wc_order_id`, `kind`) zolang status niet `resolved`/`dismissed` is: een nieuwe melding verhoogt `occurrences` en `last_seen`. Komt dezelfde fout terug na `fixed`, dan weer `open` met de melding "komt terug na aanpassing". Komt hij terug na `resolved`, dan een nieuw item.
- Dedupe op Message-ID van de mail (aparte kolom of tabel), zodat een herhaalde poll niet dubbel telt.

### Klantgesprek koppelen
- Bij aanmaken: zoek een bestaand gesprek op het e-mailadres van de bestelling (billing email), anders op telefoonnummer (zelfde normalisatie als nu). Gevonden → `conversation_id`.
- Niet gevonden: nog géén gesprek aanmaken. Pas bij het versturen van het eerste bericht vanuit het item wordt een gesprek aangemaakt (e-mail, naam en taal uit de bestelling) en gekoppeld. Zo verschijnen er geen lege gesprekken.
- De bestelling wordt via `customer_orders` aan dat gesprek gekoppeld (bron `order-error`).

### Voorstel maken (bij aanmaken, op de achtergrond)
- **Adres:** Claude krijgt de melding, het verzend- en factuuradres, `_shipping_house_number(_addition)`, het land, en enkele recente bestellingen uit hetzelfde land met een toevoeging die wél doorgingen (vorm: straat+nummer in regel 1, verdieping/appartement in regel 2). Antwoord als JSON: `address_1, address_2, postcode, city, country, explanation` (Nederlands, één zin). Niet verzinnen: als het adres niet te verbeteren is, `explanation` zegt dat en de velden blijven het huidige adres.
- **Uitverkocht:** per SKU via de WooCommerce-API: het product/variatie met die SKU, zijn ouderproduct, alle variaties van de ouder met `stock_status = instock` en voorraad > 0, gesorteerd op voorraad (hoog → laag). Opslaan: SKU, naam, variant (attributen), voorraad, link naar het product. Geen variaties of geen alternatief → kaart zegt "geen alternatief op voorraad".
- **Storing/onbekend:** geen voorstel; kaart toont de melding.

### Lijst
- Open items (`open`, `fixed`) staan tussen de gesprekken, gesorteerd op `last_seen` samen met de gesprekken op `updated_at`.
- Eigen stijl: waarschuwingsicoon, oranje/rood accent, titel "Bestelling COMxxxx heeft …", tweede regel: klantnaam · land · "3× gemeld" of "aangepast, wacht op fulfilment". Ongelezen (`seen = 0`) vet.
- `resolved`/`dismissed` items verdwijnen uit de lijst (niet in het gespreksarchief; geen archiefweergave in deze versie).

### Openen (de "chat")
- Rechts van de lijst dezelfde opbouw als een gesprek. Bovenin de **foutkaart**:
  - kop: soort fout, ordernummer (link naar WooCommerce-admin), klant, aantal meldingen, eerste/laatste melding, de letterlijke melding (inklapbaar).
  - adresfout: huidig adres; voorgesteld adres in `AddressFields`-velden (aanpasbaar) + uitleg; knop "Adres aanpassen".
  - uitverkocht: het artikel dat op is (SKU, naam, variant, aantal in de bestelling) en de lijst alternatieven.
  - knoppen "Afgehandeld" (→ `dismissed`).
- Daaronder: de berichten van het gekoppelde gesprek en het gewone antwoordvak; zonder gesprek een lege staat ("Nog geen contact met deze klant").
- Openen zet `seen = 1`.

### Adres aanpassen
- `PUT /orders/{id}` met de shipping-velden `address_1, address_2, postcode, city, country` (WooCommerce-sleutel heeft lezen/schrijven al). Daarna ordernotitie: "Verzendadres aangepast vanuit de CS-app i.v.m. fulfilment-fout: <oud> → <nieuw>." Daarna de order opnieuw ophalen en tonen wat er nu staat.
- Status → `fixed`, `fixed_address`, `fixed_at`.
- Bij 401/403 of fout: duidelijke melding, status blijft `open`.

### Afronden
- `fixed` en 16 uur geen nieuwe melding (de nachtpauze van het fulfilmentcentrum is ±13 uur) → `resolved`.
- Elke status: wordt de WooCommerce-order `completed`, `cancelled` of `refunded` → `resolved`. Gecontroleerd bij de pollronde voor open items (hooguit één API-call per open item per ronde).
- `open` zonder fix en 16 uur geen melding → ook `resolved` (fout kennelijk elders opgelost, zoals bij COM2613001).

### AI-paneel
- Als het geopende item (of het gesprek dat aan een open item hangt) een orderfout heeft, krijgt `generateAnswer` extra context: soort fout, de melding, het huidige adres en het voorgestelde of al aangepaste adres, of het uitverkochte artikel met de alternatieven (SKU, naam, variant).
- `generate` werkt nu alleen als er een klantbericht is. Nieuw: zonder klantbericht schrijft de AI een **eerste bericht** aan de klant over de bestelling (begroeting, uitleg, vraag om bevestiging/keuze), in de taal van de bestelling (WPML-taal of land), via e-mail naar het adres van de bestelling.
- Versturen zonder gekoppeld gesprek maakt eerst het gesprek aan (zie "Klantgesprek koppelen") en stuurt dan als e-mail via het account dat de orderfouten ophaalt.

### Melding
- Pushmelding bij een nieuw item (niet bij een herhaling): titel "Orderfout COMxxxx", tekst "Verkeerd adres" / "Uitverkocht: <productnaam>". Tik opent het item.

## Aan de bouwer
- Exacte componentindeling (eigen `OrderErrorView` naast `ChatWindow`, of `ChatWindow` met een optionele kop) en hoe de lijst items mengt.
- Hoe de taal van de bestelling wordt bepaald (WPML-meta, anders land → taal).
- Model en prompt voor het adresvoorstel (volg `lib/claude.ts`, log tokens).
- Tests voor: ontleden (alle vier soorten, ingekorte JSON), dedupe/herhaling/terugkeer na fix, afrondregels, alternatieven-selectie (uit vaste testdata).

## Na livegang
- De tijdelijke uurlijkse check in de Claude Code-sessie stoppen.
