# WhatsApp rechtstreeks via Meta (Cloud API)

## Waarom
De eigenaar wil van Twilio af: de console is onwerkbaar en Twilio geeft niet alle WhatsApp-functies door (reacties komen nooit aan). Met Meta's eigen Cloud API krijgt de app alles wat WhatsApp kan, zonder tussenpartij en zonder Twilio-opslag per bericht.

## Situatie
- Het WhatsApp-account (+31 6 23258943, "Speed Rope Shop", kwaliteit High) staat in het eigen Meta-bedrijfsaccount; Twilio, Inc is partner met volledige toegang. Het nummer hoeft dus niet te verhuizen: een eigen Meta-app (direct developer, system user token) krijgt toegang tot hetzelfde account.
- Er is één Twilio-template (gesprek heropenen); die hoeft niet mee.

## Doelen
1. Meta naast Twilio, met een schakelaar **WhatsApp via: Twilio / Meta** in Instellingen. Alles blijft werken tot de eigenaar omschakelt; terugschakelen kan.
2. Volledige werking via Meta: tekst, foto, video, audio/spraak, documenten (met bestandsnaam), stickers, locatie, contactkaarten, knop-antwoorden, statussen (verstuurd/bezorgd/gelezen/mislukt met reden).
3. Nieuwe functies: reacties binnen en zelf reageren, blauwe vinkjes voor de klant (gelezen) als de eigenaar het gesprek opent, "typt…" terwijl de eigenaar antwoordt, antwoorden op een specifiek bericht (binnen en uit).
4. Templates: in één taal schrijven, met AI vertalen naar nl, en, de, fr, es, it, alles in één keer ter goedkeuring bij Meta indienen, status zien en approved templates versturen.
5. Een veilige overstap: eerst bewijzen dat Meta-meldingen binnenkomen en versturen werkt, dan pas omschakelen. Een stappenplan voor de eigenaar.

## Geen doelen
- Twilio-code verwijderen: dat gebeurt pas na een geslaagde overstap, apart.
- De Twilio-template migreren.
- Groepsgesprekken, betalingen, catalogus/bestellingen via WhatsApp, oproepen.

## Aanpakken
- **A. Meta naast Twilio met een schakelaar (gekozen):** de app spreekt een neutrale berichtvorm; Twilio en Meta zijn twee adapters. Live zetten is veilig omdat Meta pas actief wordt na omschakelen; terug kan altijd.
- **B. Twilio in één keer vervangen:** minder code, maar één harde overstap zonder weg terug en zonder testmoment. Afgewezen.

## Besluiten
- **Instellingen:** `whatsapp_provider` (twilio|meta, standaard twilio), `meta_access_token`, `meta_app_secret` (beide gemaskeerd), `meta_phone_number_id`, `meta_waba_id`, `meta_verify_token` (door de app gegenereerd, om te kopiëren). Wijzigen van provider, token, app secret of nummer-ID vraagt step-up (zoals de App URL).
- **Graph API:** `https://graph.facebook.com/v23.0`, te overschrijven met env `META_GRAPH_URL` (voor tests). Bearer-token van een system user met `business_management`, `whatsapp_business_management`, `whatsapp_business_messaging`.
- **Webhook** `/api/whatsapp/webhook` (openbaar): GET verificatie met `hub.verify_token`; POST alleen met geldige `X-Hub-Signature-256` (HMAC-SHA256 over de ruwe body met het app secret), anders 401; zonder app secret wordt alles geweigerd. Na een geldige handtekening altijd 200 (Meta herhaalt anders tot 7 dagen). Staat de provider op Twilio, dan wordt alleen gelogd dát er een Meta-melding was ("genegeerd: provider is Twilio") — het bewijs vóór omschakelen. Verwerkt: berichten, statussen, `message_template_status_update`.
- **Neutrale binnenkomst:** `processInboundMessage` krijgt een provider-neutraal bericht (afzender, profielnaam, tekst, bericht-ID, media met een download-functie, antwoord-op-ID, verzendtijd). Twilio- en Meta-adapters zetten hun formaat om. De bericht-ID van de provider (Twilio SM… of Meta wamid) gaat in de bestaande kolom `twilio_sid` (naam is historisch). Dubbele meldingen worden op die ID overgeslagen.
- **Klantsleutel:** Meta's `from` (cijfers) wordt `whatsapp:+<cijfers>`, gelijk aan de bestaande Twilio-gesprekken, zodat gesprekken doorlopen. Meta's `user_id` (BSUID) wordt opgeslagen in `conversations.wa_user_id`; een klant zonder telefoonnummer krijgt `whatsapp:<BSUID>` als sleutel en wordt via `recipient` aangeschreven.
- **Andere typen:** locatie → "📍 naam, adres" met kaartlink; contact → "👤 naam, nummer"; sticker → afbeelding; knop/interactief → de gekozen tekst; niet-ondersteund → "⚠️ Niet-ondersteund bericht" + log.
- **Reacties:** één reactie per kant per bericht. Een klantreactie (of het intrekken ervan) zet `reactions` van het betreffende bericht op `[emoji]` of `[]`. De eigenaar reageert op een klantbericht via een emoji-knop in de bubbel; die reactie gaat naar Meta en staat in `reactions` van dat klantbericht.
- **Gelezen en typt:** opent de eigenaar een gesprek, dan markeert de app het laatste klantbericht als gelezen (één keer per bericht, bijgehouden in `conversations.wa_read_message_id`). Begint de eigenaar te typen, dan stuurt de app de typ-indicator (hoogstens eens per 20 s). Alleen bij provider Meta.
- **Antwoord op een bericht:** binnenkomend `context.id` (Meta) of `OriginalRepliedMessageSid` (Twilio) → `messages.reply_to`; de bubbel toont een citaat van het bericht. Uitgaand: "Beantwoorden" in de bubbel zet een citaat boven het antwoordvak en stuurt `context.message_id` mee (alleen Meta).
- **Versturen:** `lib/whatsapp.ts` kiest de provider. Meta-media gaan eerst via `POST /<nummer-ID>/media` naar Meta; documenten krijgen hun bestandsnaam. Status-updates: `nextStatus` zoals bij Twilio; foutcodes van Meta krijgen een Nederlandse reden (131047 buiten 24-uursvenster, 131026 onbezorgbaar, 131049 Meta bezorgde dit marketingbericht niet, 131051 niet-ondersteund type, 131052/131053 media, 131056/130429 te veel berichten).
- **Gemiste berichten ophalen** is Twilio-only (Meta herhaalt meldingen zelf tot 7 dagen); de knop verdwijnt bij Meta.
- **Templates (Meta):** eigen tabellen `meta_templates` en `meta_template_languages`. De eigenaar kiest naam, soort (Service — standaard — of Marketing), schrijft de tekst in het Nederlands met `{{1}}`, `{{2}}` en voorbeeldwaarden, laat AI vertalen (placeholders moeten behouden blijven; de tekst mag niet met een variabele beginnen of eindigen), past vertalingen eventueel aan en dient alle talen in één keer in. Statussen komen via de webhook en een knop "Vernieuwen". De Meta-naam is een slug van de naam (kleine letters, cijfers, underscores). Versturen kiest de taal van het gesprek, anders Engels, anders Nederlands, alleen goedgekeurde talen. `/api/templates` geeft bij provider Meta deze templates in dezelfde vorm, zodat de templatekiezer in het gesprek blijft werken.
- **Instellingen-scherm:** schakelaar, Meta-velden, webhook-URL en verify token om te kopiëren, knop "Test verbinding" (nummer, naam, kwaliteit, of de app op het account is geabonneerd), en de stappen van de overstap.

## Onzeker tot de echte overstap
- Of beide apps (Twilio en eigen) tijdens de overlap binnenkomende meldingen krijgen; de log toont het vóór omschakelen.
- Of de eigen app het nummer opnieuw moet registreren (`POST /<nummer-ID>/register` met pincode); opnieuw registreren reset de pincode niet.
- Of Meta-statussen van berichten die Twilio verstuurde bij de eigen app aankomen (nee, volgens "Delivery receipts return to the sending app"); niet erg.

## Aan de bouwer
Exacte UI-plaatsing, laadstatussen, en de tekst van de stappen in Instellingen.
