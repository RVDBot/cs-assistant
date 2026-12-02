# Factuur versturen vanuit de bestelgegevens

## Waarom
Klanten vragen om de factuur van hun bestelling. Nu moet de eigenaar die in WordPress opzoeken, downloaden en zelf meesturen. Vanuit de bestelgegevens in de app moet dat met één knop klaarstaan, en dan gaat hij via het kanaal waarop de klant contact heeft (WhatsApp of mail).

## Doelen
- Bij elke bestelling in het bestellingenvenster een knop "Factuur toevoegen".
- De knop haalt de factuur-pdf uit Germanized Pro en zet hem als bijlage in het antwoordvak, met een voorgevulde regel. De eigenaar ziet wat er gaat, kan de tekst aanpassen en drukt zelf op versturen.
- Versturen gaat via het kanaal van het laatste bericht van de klant: WhatsApp als pdf-document, mail als bijlage in hetzelfde mailgesprek.

## Geen doelen
- De app maakt geen facturen aan. Bestaat er nog geen factuur, dan zegt de knop "Nog geen factuur voor deze bestelling. Maak hem aan in WooCommerce." De nummering blijft zo in Germanized.
- Geen creditnota's, pakbonnen of andere documenten.
- Pdf's uploaden via het antwoordvak blijft niet mogelijk (beveiligingsronde): de pdf komt alleen server-side uit de eigen winkel.

## Aanpakken
- **A. Klaarzetten in het antwoordvak** (gekozen door de eigenaar): de pdf als bijlage plus een voorgevulde regel; de eigenaar verstuurt. Eén tik extra, maar de eigenaar ziet altijd wat de klant krijgt.
- **B. Direct versturen met een vaste tekst:** sneller, maar een verkeerde tik gaat meteen naar de klant.

## Besluiten
- **Bron:** Germanized Pro (StoreaBill), REST-namespace `sab/v1` op de winkel. Facturen van een bestelling: `GET /sab/v1/invoices?reference_id=<order-id>`. Pdf: `GET /sab/v1/invoices/<id>/pdf`. Authenticatie met de WooCommerce-sleutel die de app al heeft, zoals `lib/woocommerce.ts` dat doet. Bij meerdere facturen de nieuwste. (Keuze van Claude.)
- **Opslag:** de server slaat de pdf op in de bestaande media-opslag en geeft een media-id, een bestandsnaam (`Factuur-<factuurnummer>.pdf`) en de voorgevulde regel terug. Het antwoordvak houdt naast geüploade bestanden een lijst van al opgeslagen bijlagen bij; versturen stuurt beide als `media` mee.
- **Voorgevulde regel** in de taal van het gesprek (`detected_language`), vaste zinnen voor nl, en, de, fr, es, it; andere talen krijgen Engels. Voorbeeld nl: "Hierbij de factuur van bestelling #1234." (Keuze van Claude.)
- **WhatsApp:** de pdf gaat mee als media via de bestaande ondertekende medialink. De klant moet een leesbare bestandsnaam zien, niet het interne media-id. Buiten het 24-uursvenster weigert WhatsApp vrije berichten; dan verschijnt de foutmelding.
- **Mail:** `sendEmail` krijgt bijlagen. De pdf gaat mee met de bestandsnaam, als antwoord in hetzelfde mailgesprek.
- **Weergave:** het verstuurde bericht toont de pdf in de chatbubbel als link met de bestandsnaam.

## Onzeker tot de eerste echte factuur
- Of de WooCommerce-sleutel toegang geeft tot `sab/v1` (zonder sleutel geeft de route 401).
- Of `/pdf` een ruwe pdf of JSON met base64 teruggeeft. De code accepteert beide.

## Aan de bouwer
Waar de knop precies in het bestellingenvenster staat, de laad- en foutstatus, en hoe de leesbare bestandsnaam op WhatsApp terechtkomt.
