# Beveiliging aanscherpen na de audit

Datum: 2026-12-01

## Waarom

Uit een volledige security-audit (2026-12-01) kwamen naast het inloggen (zie
`2026-12-01-passkey-login-design.md`) een reeks punten. De grootste risico's komen van wat er
zonder inloggen binnenkomt: WhatsApp-webhooks en e-mail van onbekenden. Ruben vroeg alles op
te lossen.

## Doelen per punt

| # | probleem | oplossing |
|---|---|---|
| 1 | Twilio-webhooks controleren de handtekening alleen als env `BASE_URL` gezet is; media-download stuurt Twilio-inlog mee naar elke URL | Publieke basis-URL = instelling `base_url`, anders env `BASE_URL` (zelfde volgorde als `app/api/messages/route.ts`). Geen basis-URL → 403 en een foutregel in de logs. Media alleen downloaden van `https://api.twilio.com/…`, anders overslaan en loggen. |
| 2 | E-mail-HTML staat direct in de app-pagina; opmaak kan over de app heen; externe afbeeldingen laden vanzelf (tracking) | E-mail tonen in een `<iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox">` zonder `allow-scripts`, met `srcDoc`. In de srcdoc een CSP-meta: `default-src 'none'; style-src 'unsafe-inline'; img-src data: cid:` en na klik op "Afbeeldingen laden" ook `https:`. `<base target="_blank">` zodat links in een nieuw tabblad openen. Hoogte meten via `contentDocument` (kan, want same-origin zonder scripts). |
| 3 | Verouderde packages (16 meldingen in `npm audit`) | Bijwerken: `next` naar laatste 15.5.x, `sanitize-html` ≥ 2.18, `mailparser` 3.15, `imapflow` laatste 1.x, `nodemailer` naar 10.x, daarna `npm audit fix`. Wat overblijft wordt benoemd. Build en tests moeten slagen. |
| 6 | `.png`-uitzondering in de middleware maakt PNG-media publiek; andere types zijn voor Twilio juist geblokkeerd; bestandstype komt uit `?type=` | Uitzondering vervangen door de expliciete bestanden in `public/` (`apple-touch-icon.png`, `favicon-*.png`). Uitgaande media krijgen een ondertekende link `…/api/media/<id>?type=…&exp=<unix ms>&sig=<hmac>`, 24 uur geldig; de middleware laat `/api/media/<id>` zonder sessie door als de handtekening klopt. `/api/media` en `/api/attachments` sturen `Content-Security-Policy: sandbox; default-src 'none'` mee, en accepteren `?type=` alleen uit een vaste lijst (afbeeldingen, video, audio, pdf), anders `application/octet-stream`. Upload accepteert alleen jpeg/png/gif/webp/mp4/3gpp (geen svg). |
| 7 | Geen Content-Security-Policy | Middleware zet per verzoek een nonce-CSP (Next past de nonce zelf toe): `default-src 'self'; script-src 'self' 'nonce-<n>' 'strict-dynamic'` (+ `'unsafe-eval'` alleen in development); `style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`. |
| 8 | SSRF-controle kijkt alleen naar de hostnaamtekst; redirects worden gevolgd | `safeFetch(url, init)` : URL valideren, hostnaam via DNS opzoeken en weigeren als een adres privé/lokaal is (ook IPv6 en `::ffff:`-adressen), redirects handmatig volgen (max 3) met dezelfde controle per stap. Gebruikt in `app/api/context/links` en `app/api/ai/improve`. Een DNS-rebinding tussen opzoeken en verbinden blijft theoretisch mogelijk; aanvaard (alleen ingelogd bereikbaar). |
| 10 | Bestellingen worden gekoppeld op ordernummers/e-mails uit berichten | Geen codewijziging: `OrdersModal` toont al via `MatchBadges` waarop een bestelling gevonden is. Alleen benoemen. |
| 11 | Container draait als root; bouwtools in het eindimage | Runner-stage vanaf schone `node:22-alpine` (zonder python/make/g++), met `su-exec`; een entrypoint zet `/app/data` en `/app/knowledge` op eigenaar `node` (bestaande volumes zijn van root) en start daarna als `node`. |

Punten 4, 5 en 9 vallen onder het passkey-ontwerp.

## Niet-doelen

- `StrictHostKeyChecking=no` in `.github/workflows/deploy.yml` (vraagt een nieuw GitHub-secret
  met de host key; benoemen, niet zelf doen).
- HSTS en de proxy-instellingen op Hostinger (niet in deze repo).

## Uitrol

`main` deployt automatisch naar Hostinger. Al het werk gebeurt op branch
`security-hardening`; samenvoegen pas na akkoord van Ruben. Na uitrol: één keer opnieuw
inloggen per apparaat; de webhook weigert alles als noch `base_url` noch `BASE_URL` gezet is.
