# Verzendlabels vanuit de to-do's

## Waarom
Veel to-do's zijn "stuur X naar klant Y". Nu moet het team daarvoor het gesprek openen, de bestelling zoeken, het adres checken (de klant geeft vaak in het gesprek een ander adres dan in de bestelling) en per bestelling een label maken. Vanuit de to-do-lijst moet dat in één keer kunnen, voor meerdere to-do's tegelijk, zodat 4 labels op één A4 komen.

## Doelen
- De klantnaam in de to-do-zin is een link naar het gesprek ("Verstuur uncoated kabel naar **Daphne Stinis**").
- Verzend-to-do's hebben een knop "Label". De kop van de lijst heeft een knop "Labels (n)".
- Beide openen een tussenvenster met alle open verzend-to-do's: vinkje, adres (aanpasbaar), pakkettype. Onderaan "n labels printen" maakt alle zendingen in één keer aan en opent één A4-PDF.
- Het adres komt uit het gesprek als de klant daar een (nieuw) adres gaf, anders uit de laatste bestelling.
- Na printen staat "Label geprint" bij de to-do. Afvinken blijft handwerk (pas als het pakket weg is).

## Geen doelen
- Geen track & trace terugsturen naar de klant.
- Geen andere vervoerders dan PostNL (carrier 1, zoals nu).
- Geen automatisch afvinken na printen.

## Aanpakken
- **A. Tussenvenster** (gekozen door de eigenaar): je ziet adres en pakkettype voordat er een label en kosten ontstaan. Eén tik extra.
- **B. Direct in de lijst aanvinken en printen:** sneller, maar een verkeerd adres kost geld en het afvink-rondje betekent al "klaar".

## Besluiten
- **Opslag:** `todos` krijgt `ship` (NULL = onbekend, 0/1), `ship_address` (JSON: `name, address_1, postcode, city, country`, zelfde vorm als een WooCommerce-adres), `label_shipment_id`, `label_printed_at`.
- **Verzending herkennen:** de AI zet bij het voorstel `ship` en leest het adres uit dat de klant in het gesprek gaf (leeg als er geen adres in staat; nooit verzinnen). Oude to-do's (`ship` NULL) worden herkend aan werkwoorden in de titel (versturen, opsturen, sturen, nasturen, verzenden). In het to-do-venster kun je "Verzenden" aan- en uitzetten. (Keuze van Claude.)
- **Adres:** het to-do-venster toont het adres met de bron ("uit gesprek" of "uit bestelling #1234") en je kunt het aanpassen. Geen adres opgeslagen, dan neemt het labelvenster het verzendadres van de nieuwste gekoppelde bestelling. Een aanpassing in het labelvenster wordt op de to-do opgeslagen.
- **Naam als link:** volledige naam of voornaam uit `customer_name` wordt in de titel gezocht (hoofdletterongevoelig, hele woorden). Gevonden: dat stuk wordt als link getoond. Niet gevonden: de naam staat eronder, zoals nu. De hele tekst blijft tikbaar naar het gesprek. (Keuze van Claude.)
- **MyParcel:** één `POST /shipments` met alle zendingen. Het antwoord geeft `ids` als objecten `{id, reference_identifier}` in dezelfde volgorde. De PDF komt via een eigen route (`GET /api/myparcel/labels?ids=…&start=…`) die `shipment_labels/{ids;…}?format=A4&positions=…` met `Accept: application/pdf` ophaalt, met een paar herhalingen zolang het label nog niet klaar is (404).
- **Startvak:** keuze "Begin op vak 1–4", zodat een half gebruikt A4-vel nog af kan. MyParcel past dit alleen op de eerste pagina toe. (Keuze van Claude.)
- **Adresvelden naar MyParcel:** NL en BE: straat, huisnummer en toevoeging gesplitst. Andere landen: de hele regel in `street`. Checken voor verzenden: naam, adres, postcode, plaats en land verplicht, en een huisnummer voor NL/BE.
- **Pakkettype:** de vier typen uit het bestellingenvenster. Het laatst gekozen type wordt per apparaat onthouden. (Keuze van Claude.)
- **Labeltekst:** het product dat in het pakket moet (bijv. "Uncoated kabel 3 m"), max 45 tekens, niet de to-do-titel (besluit eigenaar). De AI vult het bij het voorstel; oude to-do's krijgen het uit de titel ("Verstuur uncoated kabel naar Daphne" → "Uncoated kabel"). Aanpasbaar in het to-do-venster en het labelvenster; opgeslagen als `todos.ship_product`.
- **Bestaande knop in Bestellingen:** gebruikt dezelfde code, zodat de bug met de zendingsnummers (objecten gelezen als getallen) daar ook weg is en de PDF via dezelfde route komt.
- **Pop-upblokker:** het venster opent leeg op de klik zelf en krijgt het PDF-adres als dat klaar is. Lukt dat niet, dan staat er een link "Labels openen".

## Aan de bouwer
De precieze opmaak van het labelvenster, het to-do-venster en de "Label geprint"-markering; laad- en foutstatus.
