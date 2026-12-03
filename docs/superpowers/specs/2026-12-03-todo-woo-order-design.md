# Bestelling aanmaken vanuit een verzend-to-do

## Waarom
Sommige producten liggen bij de fulfilmentpartij. Die verstuurt alleen wat als WooCommerce-bestelling binnenkomt. Nu maakt het team die bestelling met de hand en typt het adres en de klantgegevens over. Een knop bij de to-do zet de bestelling klaar; het team voegt in WordPress het product toe en slaat op.

## Doelen
- Bij elke verzend-to-do een knop "Bestelling" naast "Label".
- Eén tik maakt een WooCommerce-bestelling met status `pending` ("In afwachting van betaling"; WooCommerce mailt de klant dan nog niet) en opent die in WordPress in een nieuw tabblad.
- Ingevuld: verzendadres uit de to-do (anders van de nieuwste gekoppelde bestelling); factuuradres, e-mail en telefoon van de nieuwste gekoppelde bestelling (anders het verzendadres plus e-mail en telefoon uit het gesprek); `customer_id` van die bestelling; een privénotitie met het product en dat hij uit de CS-app komt.
- Daarna toont de to-do "Bestelling #1234". Nog een tik opent dezelfde bestelling, er komt geen tweede. De bestelling wordt aan het gesprek gekoppeld.

## Geen doelen
- Geen product kiezen in de app (besluit eigenaar: dat doet het team in WordPress).
- Geen opruimen van een bestelling die nooit is opgeslagen.

## Aanpakken
- **A. App maakt een concept-bestelling en opent die in WordPress** (gekozen): past bij hoe het team nu werkt, weinig te bouwen.
- **B. Ook het product in de app kiezen:** geen WordPress nodig, maar vraagt een productzoeker en prijslogica.
- Afgevallen: een vooraf ingevulde "nieuwe bestelling"-link. WooCommerce kent geen URL-velden voor het bestelscherm.

## Besluiten
- **Sleutel:** schrijven vraagt een WooCommerce-sleutel met Lezen/Schrijven (eigenaar heeft dat geregeld). Bij 401/403 een duidelijke melding.
- **Adres:** zelfde controle als bij labels (`addressProblem`). Geen geldig adres, dan geen bestelling maar een melding.
- **Naam:** eerste woord is de voornaam, de rest de achternaam ("Jan van der Berg" → "Jan" / "van der Berg"). (Keuze van Claude.)
- **Lege e-mail** wordt niet meegestuurd, want WooCommerce weigert een leeg e-mailveld. (Keuze van Claude.)
- **Opslag:** `todos.wc_order_id` en `todos.wc_order_number`. Het gebruikte adres wordt op de to-do opgeslagen. In `customer_orders` met bron `todo`.
- **Dubbel tikken:** de server maakt per to-do maar één bestelling, ook bij twee gelijktijdige tikken.
- **Pop-upblokker:** zelfde aanpak als bij labels: venster leeg openen op de klik, adres invullen als het klaar is.
- **Knoppen in de rij:** Label en Bestelling als pictogrammen (printer, winkelwagen) met uitleg bij aanwijzen, zodat de titel ruimte houdt. (Keuze van Claude.)
