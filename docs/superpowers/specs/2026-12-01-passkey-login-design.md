# Inloggen met een passkey

Datum: 2026-12-01

## Waarom

De app geeft toegang tot alle mail (via Proton Bridge), WhatsApp-gesprekken en
bestellingen. Nu beschermt één wachtwoord dat allemaal. Wie dat wachtwoord kent, of één keer
een cookie bemachtigt, komt erin en blijft erin: het cookie verlengt zichzelf, en een nieuw
wachtwoord trekt het niet in.

Doel: inloggen kan alleen nog met een apparaat dat je bezit (Mac/iPhone via
iCloud-sleutelhanger, met Touch ID / Face ID), en een gelekte sessie kun je intrekken.

## Doelen

- Inloggen met een passkey, zonder gebruikersnaam of wachtwoord te typen.
- Zodra er een passkey is, werkt inloggen met alleen het wachtwoord niet meer.
- Noodroute: wachtwoord + eenmalige herstelcode, voor als de passkey onbereikbaar is
  (Apple-account kwijt, domein verhuisd).
- Sessies zijn intrekbaar: "Overal uitloggen", en automatisch bij elke wijziging aan de
  beveiliging.
- Een gestolen cookie kan zichzelf geen blijvende toegang geven: passkeys toevoegen of
  verwijderen, het wachtwoord wijzigen en herstelcodes vernieuwen vragen eerst opnieuw om
  bevestiging.
- Wachtwoord raden wordt onpraktisch, ook over herstarts heen.

## Niet-doelen

- Meerdere gebruikers of accounts. Er blijft één eigenaar.
- TOTP / authenticator-app.
- Afscherming op serverniveau (Cloudflare Access, Tailscale).
- De bestaande uitzondering in `middleware.ts` voor paden die op `.png` eindigen. Daardoor
  zijn `/api/media/<id>.png` bestanden zonder login op te vragen (met een moeilijk te raden
  id). Dit hangt mogelijk samen met Twilio, dat media publiek moet kunnen ophalen; apart
  bekijken.

## Anti-doelen

- Jezelf buitensluiten. Er moet altijd een werkende route terug zijn zolang je het wachtwoord
  en een herstelcode hebt.
- Een passkey die een tweede inlogscherm na het wachtwoord wordt: één stap, Face ID, klaar.

## Aanpakken

| aanpak | afweging |
|---|---|
| **Passkey (gekozen)** | Phishing-bestendig, geen code overtypen, synchroniseert via iCloud tussen Mac en iPhone. Gebonden aan het domein; vraagt een library. |
| TOTP-code uit authenticator-app | Geen extra library, werkt overal. Maar elke keer een code typen, en phishing-gevoelig. |
| Afscherming op serverniveau | Sterk, maar verandert hoe je de app bereikt, en de Twilio-webhook moet bereikbaar blijven. |

Ruben koos voor passkeys omdat hij een Mac en iPhone gebruikt.

## Ontwerp

### Library

`@simplewebauthn/server` en `@simplewebauthn/browser` (v14). WebAuthn zelf parsen
(CBOR, COSE-sleutels) is foutgevoelig; deze library is de gangbare keuze.

### Instellingen van de passkey

- `rpID` = de hostnaam van de app; verwachte origin = `https://<host>`. Bron: de instelling
  `base_url`, anders de env-variabele `BASE_URL`, anders de `Host`-header van het verzoek
  (lokaal: `localhost`, dat browsers ook zonder https toestaan).
- `residentKey: 'required'` (vindbare passkey, dus geen gebruikersnaam nodig),
  `userVerification: 'required'` (Face ID / Touch ID verplicht), `attestation: 'none'`.
- Eén vaste gebruiker: `userName: 'eigenaar'`, `userID` = willekeurige bytes, eenmalig
  aangemaakt en bewaard in `settings` (`webauthn_user_id`).
- Bij registreren worden bestaande passkeys meegegeven als `excludeCredentials`, zodat
  hetzelfde apparaat niet dubbel wordt toegevoegd.

### Opslag

Nieuwe tabel in `lib/db.ts`:

```sql
CREATE TABLE IF NOT EXISTS passkeys (
  id           TEXT PRIMARY KEY,      -- credential id, base64url
  public_key   BLOB NOT NULL,
  counter      INTEGER NOT NULL DEFAULT 0,
  transports   TEXT NOT NULL DEFAULT '[]',
  name         TEXT NOT NULL,         -- bv. "iPhone" of "Mac", afgeleid van de user agent, aanpasbaar
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE TABLE IF NOT EXISTS recovery_codes (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  hash     TEXT NOT NULL,             -- sha256 van de genormaliseerde code
  used_at  INTEGER
);
CREATE TABLE IF NOT EXISTS auth_failures (
  id  INTEGER PRIMARY KEY AUTOINCREMENT,
  ip  TEXT NOT NULL,
  at  INTEGER NOT NULL
);
```

In `settings`: `webauthn_user_id`, `session_version` (geheel getal, begint bij 1).

### Challenges

Elke ceremonie (registreren, inloggen, bevestigen) krijgt een challenge die de server in een
kortlevend, ondertekend, httpOnly cookie zet (`cs_webauthn`, 5 minuten, HMAC met
`getSecret()`, met het doel erin: `register` / `login` / `stepup`). Overleeft een herstart en
vraagt geen extra tabel. Het cookie wordt na gebruik gewist.

### Sessies intrekbaar

- Het sessietoken wordt `authenticated|<issuedAt>|<sessionVersion>.<handtekening>`.
- `readToken` geeft `{ issuedAt, version }` terug; `middleware.ts` keurt het token af als
  `version` niet gelijk is aan `session_version` in de database. De middleware leest de versie
  bij elk verzoek opnieuw uit SQLite (één voorbereide query, verwaarloosbaar). Geen cache in
  het proces: middleware en route-handlers zijn in Next aparte bundels, dus een cache die de
  route bijwerkt, ziet de middleware niet.
- Oude tokens zonder versie zijn ongeldig. Na de uitrol log je dus één keer opnieuw in.
- `bumpSessionVersion()` verhoogt de versie, waardoor alle sessies vervallen, en geeft het
  huidige apparaat meteen een nieuw cookie met de nieuwe versie, zodat je zelf ingelogd blijft.
- De versie gaat omhoog bij: passkey toegevoegd, passkey verwijderd, wachtwoord gewijzigd,
  herstelcodes vernieuwd, inloggen met een herstelcode, en "Overal uitloggen".

### Opnieuw bevestigen (step-up)

Gevoelige acties vragen een bevestiging van de laatste 5 minuten, vastgelegd in een
ondertekend httpOnly cookie `cs_stepup` (5 minuten, gekoppeld aan de huidige
`session_version`).

- Zijn er passkeys: bevestigen met een passkey (Face ID).
- Zijn er nog geen passkeys: bevestigen met het huidige wachtwoord.

Gevoelig zijn: passkey toevoegen, passkey verwijderen, wachtwoord wijzigen, herstelcodes
vernieuwen. "Overal uitloggen" en een passkey hernoemen zijn niet gevoelig.

In de interface merk je dit als één extra Face ID-prompt (of wachtwoordveld) vlak voor de
actie.

### Herstelcodes

- 10 codes van de vorm `XXXX-XXXX-XX` (Crockford base32, zonder tekens die op elkaar lijken),
  ongeveer 50 bits per code. Ze worden opgeslagen als sha256; door die entropie is
  scrypt niet nodig.
- Invoer wordt genormaliseerd: hoofdletters, streepjes en spaties weg.
- Ze worden aangemaakt bij het toevoegen van een passkey als er geen ongebruikte codes meer
  zijn (dus bij de eerste passkey), en één keer getoond, met een knop "Kopiëren"
  en de tekst dat je ze in Proton Pass bewaart. Daarna zie je ze nooit meer, alleen
  "N van 10 over".
- Bij twee of minder overgebleven codes toont Instellingen een waarschuwing.
- Nieuwe codes maken (gevoelig) vervangt alle oude.

### Inloggen

`GET /api/auth` geeft `{ passwordRequired, passkeysEnabled }` terug.

**Geen passkeys geregistreerd:** zoals nu, met alleen het wachtwoord.

**Wel passkeys:**
- Het inlogscherm toont één knop: "Inloggen met passkey". Die start de passkey-ceremonie en
  daarna volgt Face ID / Touch ID. Ook voorgesteld via autofill (conditional UI) waar de
  browser dat ondersteunt.
- Daaronder een link: "Geen toegang tot je passkey?". Die toont wachtwoord +
  herstelcode. De code wordt verbruikt, de sessieversie gaat omhoog, en na het inloggen opent
  Instellingen op Beveiliging met de suggestie een nieuwe passkey toe te voegen.
- `POST /api/auth` met alleen een wachtwoord wordt geweigerd zodra er passkeys zijn.

Na een geslaagde passkey-login worden `counter` en `last_used_at` bijgewerkt.

### Raadpogingen beperken

Mislukte pogingen met wachtwoord of herstelcode komen in `auth_failures` (bewaard over
herstarts heen, records ouder dan 24 uur worden opgeruimd):

- per IP: maximaal 5 mislukte pogingen per 15 minuten;
- in totaal: na 20 mislukte pogingen in een uur gaat de wachtwoordroute een uur dicht.
  Inloggen met een passkey blijft dan gewoon werken.

Het IP komt uit de laatste `X-Forwarded-For`-waarde die de eigen proxy toevoegt (niet de
eerste, die de client zelf kan meesturen). Als dat in de praktijk niet klopt met de
Hostinger-opzet: dezelfde regel, maar dan met de header die de proxy betrouwbaar zet.

### API

Alles onder `/api/auth`, al vrijgesteld in `middleware.ts`. Routes die een sessie of step-up
vereisen, controleren dat zelf.

| route | sessie nodig | step-up nodig |
|---|---|---|
| `GET /api/auth` | nee | nee |
| `POST /api/auth` (wachtwoord, of wachtwoord + herstelcode) | nee | nee |
| `DELETE /api/auth` (uitloggen op dit apparaat) | nee | nee |
| `POST /api/auth/passkey/login-options`, `…/login-verify` | nee | nee |
| `POST /api/auth/stepup` (wachtwoord, of passkey-opties + verificatie) | ja | — |
| `GET /api/auth/passkeys` (lijst + aantal resterende herstelcodes) | ja | nee |
| `POST /api/auth/passkeys/register-options`, `…/register-verify` | ja | ja |
| `PATCH /api/auth/passkeys/[id]` (hernoemen) | ja | nee |
| `DELETE /api/auth/passkeys/[id]` | ja | ja |
| `POST /api/auth/recovery-codes` (nieuwe set) | ja | ja |
| `POST /api/auth/password` (wijzigen) | ja | ja |
| `POST /api/auth/logout-all` | ja | nee |

`register-verify` maakt de herstelcodes aan als er geen ongebruikte zijn, en geeft ze één keer terug.

`app_password` verdwijnt uit `SETTING_KEYS` in `app/api/settings/route.ts`. Het algemene
opslaan van instellingen kan het wachtwoord dus niet meer wijzigen, dat kan alleen nog via
`POST /api/auth/password`. Een leeg wachtwoord wordt geweigerd.

### Instellingen → Algemeen → Beveiliging

```
Beveiliging
  Passkeys
    iPhone      toegevoegd 1 dec · laatst gebruikt vandaag     [hernoem] [verwijder]
    Mac         toegevoegd 1 dec · laatst gebruikt 3 dec       [hernoem] [verwijder]
    [+ Passkey toevoegen]

  Herstelcodes      8 van 10 over                             [Nieuwe codes maken]

  Wachtwoord        Alleen nog samen met een herstelcode      [Wijzigen]

  [Overal uitloggen]
```

- Zonder passkeys staat er een korte uitleg ("Voeg een passkey toe zodat inloggen Face ID of
  Touch ID vraagt, en je wachtwoord alleen niet meer genoeg is.").
- De onjuiste tekst "Laat leeg om beveiliging uit te schakelen" verdwijnt: de app laat zonder
  wachtwoord nu al niemand binnen.
- Bij het verwijderen van de laatste passkey vraagt een bevestiging of je zeker weet dat
  inloggen weer met alleen het wachtwoord kan.

### Aanvullingen na de security-audit (2026-12-01)

**Pushapparaten.** Wie één keer binnen is, kan een eigen apparaat voor pushmeldingen
aanmelden (die tonen de eerste 140 tekens van elk bericht). Pushmeldingen moeten blijven
binnenkomen als je uitgelogd bent: Ruben wordt op zijn telefoon soms uitgelogd en mag dan geen
klantvragen missen. Daarom:
- Uitloggen, "Overal uitloggen" en `bumpSessionVersion()` laten pushabonnementen staan.
- Instellingen → Beveiliging toont de aangemelde apparaten (`device_label`/user agent,
  aangemeld op, laatst gebruikt) met een knop Verwijderen (geen step-up nodig), zodat een
  onbekend apparaat met de hand weg kan.

**Mailservers.** Een ingelogde aanvaller kan de IMAP/SMTP-server van een mailaccount
wijzigen terwijl het opgeslagen wachtwoord blijft staan, waarna de app dat wachtwoord naar de
nieuwe server stuurt. Daarom vraagt `PUT /api/email/accounts` een step-up zodra een van
`imap_host`, `imap_port`, `imap_user`, `smtp_host`, `smtp_port`, `smtp_user` wijzigt, en
`POST` (nieuw account) ook. De interface vraagt dan Face ID (of het wachtwoord) vlak voor het
opslaan.

**IP voor de pogingenlimiet.** Een gedeelde helper `clientIp(headers)` neemt de laatste
waarde van `X-Forwarded-For`, anders `x-real-ip`, anders `'unknown'`.

### Tests

Met `node --test`, voor de onderdelen zonder imports (zoals nu `lib/auth-token.ts`):

- token met versie: geldig, verlopen, andere versie, oud formaat zonder versie;
- herstelcodes: genereren (formaat, uniek), normaliseren, hash vergelijken;
- regels voor raadpogingen: per IP, in totaal, venster;
- het ondertekende challenge- en step-up-cookie: geldig, verlopen, verkeerd doel, andere
  sessieversie.

De WebAuthn-ceremonies zelf worden met de hand getest op Mac (Safari) en iPhone (Safari en de
geïnstalleerde web-app).

## Wat aan de bouwer is

- Bestandsindeling binnen `lib/` (bv. `lib/passkeys.ts`, `lib/recovery-codes.ts`).
- Precieze teksten en opmaak in de interface, in de stijl van de huidige instellingen.
- Hoe de apparaatnaam uit de user agent wordt afgeleid.
