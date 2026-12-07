# Zekerheid bij AI-concepten

## Waarom
De eigenaar wil later beslissen of de app klanten automatisch mag antwoorden. Daarvoor moet elk AI-concept laten zien hoe zeker de AI is, en moet de app bijhouden wat het team met het concept deed. Pas dan valt te zien of "90% zeker" ook betekent dat het concept vrijwel altijd ongewijzigd de deur uit gaat.

## Doelen
- Onder elk AI-concept een klein balkje met het percentage (0–100) en een korte reden.
- Elk gegenereerd concept wordt bewaard met zijn percentage en wat ermee gebeurde.
- In Instellingen → Claude een overzicht per percentage-band: hoeveel concepten, hoeveel ongewijzigd verstuurd.

## Geen doelen
- Nog niet automatisch versturen. Dat besluit volgt pas als het overzicht genoeg zegt.
- Geen aparte controle-aanroep (zie Aanpakken).

## Aanpakken
- **A. De AI geeft het percentage in dezelfde aanroep als het concept** (gekozen). Kost niets extra en het wachten wordt niet langer. Het percentage volgt vaste punten: zijn de feiten gevonden, is de vraag duidelijk, vraagt het antwoord iets van het team.
- **B. Een tweede aanroep die het concept beoordeelt.** Onafhankelijker, maar dubbele kosten en extra wachttijd per concept.
- Afgevallen: kansen per woord (logprobs). Die geeft de Claude API niet.

## Besluiten
- **Schema:** `confidence` (geheel getal) en `confidence_reason` (Nederlands, kort) in de bestaande `provide_answer`-tool. Een strikt schema kent geen `minimum`/`maximum`, dus het bereik staat in de beschrijving en de server klemt het getal op 0–100.
- **Kleuren:** groen vanaf 85%, oranje vanaf 60%, daaronder rood (goedgekeurd door de eigenaar).
- **Uitkomsten:** `sent` (ongewijzigd verstuurd), `improved` (verstuurd na "verbeteren"), `manual` (vervangen door eigen tekst), `regenerated` (opnieuw gegenereerd). Geen uitkomst = nog open.
- **Wat telt:** het eerste concept van een generatie. Een verbeterd concept krijgt ook een percentage in het balkje, maar het overzicht telt het originele concept, want dat is wat een automatische reactie zou sturen. (Keuze van Claude.)
- **Context van het team:** concepten waarbij het team vooraf context gaf of een bestand meestuurde (zoals de factuur), tellen niet mee in het overzicht, omdat een automatische reactie die context niet heeft. Ze worden wel bewaard. (Keuze van Claude.)
- **Eigen bericht:** elk eigen bericht terwijl er een concept klaarstaat, telt als `manual`. Dat is ook zo als het bericht kort is. (Keuze van Claude.)
- **Bands:** 90–100, 80–89, 70–79, 60–69, 0–59.
- **Opslag:** tabel `ai_draft_scores` (gesprek, kanaal, percentage, reden, met context, uitkomst, tijden) en kolom `ai_drafts.score_id`.
- Oude concepten zonder percentage tonen geen balkje.
