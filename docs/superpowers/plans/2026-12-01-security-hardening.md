# Security Hardening + Passkey Login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix every audit finding and replace password-only login with passkeys, revocable sessions and recovery codes.

**Architecture:** Pure, import-free helpers in `lib/` (tested with `node --test`) carry all security logic: token/cookie signing, recovery codes, attempt limits, IP checks, CSP, media signatures, email frame. Thin route handlers and `middleware.ts` wire them to SQLite (`lib/auth-store.ts`) and `@simplewebauthn/server`.

**Tech Stack:** Next 15 (App Router, nodejs middleware), better-sqlite3, WebCrypto, `@simplewebauthn/server` + `@simplewebauthn/browser` v14, node:test.

**Spec:** `docs/superpowers/specs/2026-12-01-passkey-login-design.md`, `docs/superpowers/specs/2026-12-01-security-hardening-design.md`

## Global Constraints

- Work on branch `security-hardening`; `main` auto-deploys. Never push or merge without Ruben's go.
- Files under test import only Node built-ins or relative import-free files (no `@/`), like `lib/auth-token.ts`.
- UI copy is Dutch, matching current settings style.
- Session cookie: `cs_auth`, 30 days sliding; step-up cookie `cs_stepup` 5 min; challenge cookie `cs_webauthn` 5 min.
- Passkey options: `residentKey: 'required'`, `userVerification: 'required'`, `attestation: 'none'`, `userName: 'eigenaar'`.
- Recovery codes: 10, format `XXXX-XXXX-XX`, Crockford base32, stored as sha256.
- Limits: per IP 5 failed password/recovery attempts per 15 min; globally 20 failures per hour locks the password route for 1 hour; failures older than 24 h pruned.
- Media signatures valid 24 h.
- Run `npm test` and `npx tsc --noEmit` after every task; `npm run build` at Tasks 2, 9 and the end.

## Review Focus

1. Deploy with neither `base_url` nor `BASE_URL` set → webhook 403s and logs it loudly (WhatsApp stops; expected, must be visible in Logs). Test in Task 1.
2. Existing session cookie in old format after deploy → redirected to `/login`, not a 500. Test in Task 4.
3. Last passkey removed → password-only login works again; recovery codes kept. Test in Task 7 (store) + manual.
4. Email with huge/odd HTML (no `<html>`, `</iframe>` inside, `<base>` of its own) → frame still contained, our `<base target>` wins. Test in Task 3.
5. Twilio fetch of a signed media URL for a `.jpg` → 200 without cookie; same URL with tampered `sig`/expired `exp` → redirect to login. Test in Task 6.

---

### Task 1: Twilio webhooks fail closed; media only from Twilio

**Files:**
- Create: `lib/twilio-guard.ts`, `tests/twilio-guard.test.ts`
- Modify: `app/api/twilio/webhook/route.ts:16-25,60-74`, `app/api/twilio/status/route.ts:16-25`, `lib/media.ts:40-51`, `app/api/messages/route.ts:56-57`
- Create: `lib/public-url.ts`

**Interfaces:**
- Produces: `isTwilioMediaUrl(url: string): boolean` (https and host exactly `api.twilio.com`); `webhookUrl(base: string, path: string): string | null` (null when base empty; strips trailing slash); `getPublicBaseUrl(): string` in `lib/public-url.ts` (setting `base_url` → env `BASE_URL` → `''`).

- [ ] Step 1: tests — `isTwilioMediaUrl` true for `https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1`; false for `http://api.twilio.com/...`, `https://api.twilio.com.evil.com/x`, `https://evil.com/?api.twilio.com`, `https://user@evil.com`, `not a url`. `webhookUrl('', '/api/twilio/webhook') === null`; `webhookUrl('https://a.nl/', '/api/twilio/webhook') === 'https://a.nl/api/twilio/webhook'`.
- [ ] Step 2: run `npm test` → FAIL (module missing).
- [ ] Step 3: implement both helpers and `getPublicBaseUrl`. Webhook and status: `const url = webhookUrl(getPublicBaseUrl(), …)`; null → `log('error','twilio','Webhook geweigerd: geen base_url/BASE_URL ingesteld')` + 403; else validate as now. `downloadAndStoreMedia` throws `Error('Geen Twilio-media-URL')` when `!isTwilioMediaUrl`. Messages route uses `getPublicBaseUrl()`.
- [ ] Step 4: `npm test` + `npx tsc --noEmit` → PASS.
- [ ] Step 5: commit `Twilio webhooks fail closed; download media only from api.twilio.com`.

### Task 2: Update vulnerable packages

**Files:** `package.json`, `package-lock.json`, any call sites broken by nodemailer 10 / imapflow.

- [ ] Step 1: `npm install next@15.5.29 sanitize-html@^2.18.2 mailparser@^3.15.1 imapflow@^1.7.8 nodemailer@^10.6.2 @types/nodemailer@latest` then `npm audit fix`.
- [ ] Step 2: `npx tsc --noEmit`; fix type errors at call sites (`lib/email.ts`) per the packages' changelogs.
- [ ] Step 3: `npm test` and `npm run build` → PASS. `npm audit --omit=dev` → record what remains (with reason) in the commit message.
- [ ] Step 4: commit `Update vulnerable dependencies`.

### Task 3: Render email HTML in a sandboxed frame; remote images on request

**Files:**
- Create: `lib/email-frame.ts`, `tests/email-frame.test.ts`, `components/EmailFrame.tsx`
- Modify: `components/ChatWindow.tsx:693-698`, `app/globals.css:95-102` (move `.email-content` rules into the frame's inline `<style>`)

**Interfaces:**
- Produces: `buildEmailSrcDoc(html: string, opts: { loadRemoteImages: boolean }): string`; `<EmailFrame html={string} />`.

- [ ] Step 1: tests — output starts with `<!doctype html>`; contains `<meta http-equiv="Content-Security-Policy"` whose content includes `default-src 'none'` and `img-src data: cid:` and NOT `https:` when `loadRemoteImages: false`, and `img-src data: cid: https:` when true; contains `<base target="_blank">` placed before the email HTML (so it wins over a `<base>` in the email); contains the email HTML verbatim; `hasRemoteImages('<img src="https://x/y.png">') === true`, `hasRemoteImages('<p>hi</p>') === false`, `hasRemoteImages('<td style="background:url(https://x)">') === true` (export `hasRemoteImages(html: string): boolean` too).
- [ ] Step 2: `npm test` → FAIL.
- [ ] Step 3: implement helpers; `EmailFrame` renders `<iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc=… title="E-mail">`, sizes height from `contentDocument.documentElement.scrollHeight` on load and via `ResizeObserver` on its body, and shows a small "Afbeeldingen laden" button above it only when `hasRemoteImages(html)`; the choice is per message, in component state. ChatWindow uses `<EmailFrame html={msg.email_html} />`.
- [ ] Step 4: `npm test`, `npx tsc --noEmit` → PASS; manual: open an email conversation in `npm run dev`, links open in a new tab, images hidden until the button.
- [ ] Step 5: commit `Show email HTML in a sandboxed frame; load remote images on request`.

### Task 4: Revocable session token and short-lived signed cookies

**Files:** Modify `lib/auth-token.ts`, `tests/auth-token.test.ts`.

**Interfaces:**
- Produces: `signToken(secret: string, version: number, issuedAt?: number): Promise<string>` (payload `authenticated|<issuedAt>|<version>`); `readToken(token, secret, now?): Promise<{ issuedAt: number; version: number } | null>` (old two-part payload → null); `signShortLived(secret: string, purpose: 'register'|'login'|'stepup', data: string, ttlMs: number, now?: number): Promise<string>`; `readShortLived(token: string, secret: string, purpose, now?): Promise<string | null>`; constants `STEPUP_COOKIE='cs_stepup'`, `CHALLENGE_COOKIE='cs_webauthn'`, `SHORT_TTL_MS=5*60*1000`; `shortCookieOptions()` (httpOnly, lax, secure in prod, path `/`, maxAge 300).

- [ ] Step 1: tests — round trip returns `{issuedAt, version: 3}`; token from old format `authenticated|<ts>.<sig>` (sign it in the test with HMAC) → null; tampered version → null; short-lived: right purpose within ttl → data; wrong purpose → null; after ttl → null; other secret → null. Keep existing tests, updated to the new signature.
- [ ] Step 2: `npm test` → FAIL.
- [ ] Step 3: implement (one shared `hmacSign/hmacVerify` helper).
- [ ] Step 4: `npm test` → PASS (tsc will fail at callers until Task 7; that's expected — note it).
- [ ] Step 5: commit `Session token carries a version; add short-lived signed cookies`.

### Task 5: Recovery codes, attempt limits, client IP

**Files:** Create `lib/recovery-codes.ts`, `lib/auth-limits.ts`, `tests/recovery-codes.test.ts`, `tests/auth-limits.test.ts`.

**Interfaces:**
- Produces: `generateRecoveryCodes(n = 10): string[]`; `normalizeRecoveryCode(input: string): string` (uppercase, strip `-`/spaces, map `O→0`, `I/L→1`); `hashRecoveryCode(code: string): string` (sha256 hex of normalized); `checkAttempts(failures: { ip: string; at: number }[], ip: string, now: number): { allowed: true } | { allowed: false; reason: 'ip' | 'global'; retryAfterMs: number }`; `clientIp(headers: { get(name: string): string | null }): string`.

- [ ] Step 1: tests — 10 unique codes matching `/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{2}$/`; `hashRecoveryCode('abcd-efgh-jk') === hashRecoveryCode('ABCDEFGHJK')`; `normalizeRecoveryCode(' o1il ') === '0111'`; 5 failures from ip A within 15 min → A blocked (`reason:'ip'`), B allowed; 5th failure 16 min old → A allowed; 20 failures from 20 IPs in the last hour → anyone blocked (`reason:'global'`), retryAfter ≤ 1 h; `clientIp` with `x-forwarded-for: '1.1.1.1, 2.2.2.2'` → `'2.2.2.2'`; only `x-real-ip: '3.3.3.3'` → `'3.3.3.3'`; nothing → `'unknown'`.
- [ ] Step 2: `npm test` → FAIL.
- [ ] Step 3: implement with `crypto.randomInt` over the 32-char Crockford alphabet.
- [ ] Step 4: `npm test` → PASS.
- [ ] Step 5: commit `Recovery codes, persistent attempt limits and client IP helper`.

### Task 6: Signed media links; locked-down file responses; CSP

**Files:**
- Create: `lib/media-signature.ts`, `lib/csp.ts`, `lib/file-types.ts`, `tests/media-signature.test.ts`, `tests/csp.test.ts`, `tests/file-types.test.ts`
- Modify: `middleware.ts`, `app/api/media/[id]/route.ts`, `app/api/attachments/[id]/route.ts`, `app/api/media/upload/route.ts`, `app/api/messages/route.ts:58-61`, `app/layout.tsx` (only if a nonce must be read via `headers()`)

**Interfaces:**
- Produces: `signMediaPath(id: string, secret: string, now?: number): Promise<string>` → `exp=<ms>&sig=<b64url>`; `verifyMediaSignature(id: string, exp: string | null, sig: string | null, secret: string, now?: number): Promise<boolean>`; `buildCsp(nonce: string, dev: boolean): string` (exact directives from the hardening spec, row 7); `safeServeType(requested: string | null): string` (allow-list `image/jpeg|png|gif|webp`, `video/mp4|3gpp`, `audio/ogg|mpeg|amr`, `application/pdf`; else `application/octet-stream`); `UPLOAD_TYPES` set (jpeg/png/gif/webp/mp4/3gpp); `FILE_RESPONSE_CSP = "sandbox; default-src 'none'"`.

- [ ] Step 1: tests — signature round trip true; other id/expired/tampered sig/missing params → false. `buildCsp('abc', false)` contains `script-src 'self' 'nonce-abc' 'strict-dynamic'`, `frame-ancestors 'none'`, `object-src 'none'`, no `unsafe-eval`; `buildCsp('abc', true)` contains `'unsafe-eval'`. `safeServeType('text/html') === 'application/octet-stream'`, `safeServeType('image/svg+xml') === 'application/octet-stream'`, `safeServeType('image/png') === 'image/png'`, `safeServeType(null) === 'application/octet-stream'`.
- [ ] Step 2: `npm test` → FAIL.
- [ ] Step 3: implement helpers. Middleware: generate nonce (`crypto.randomUUID()` base64), set `Content-Security-Policy` on the response and `x-nonce` + CSP on request headers for every matched request (including `/login`); matcher drops `.*\.png$` and lists `apple-touch-icon.png|favicon-` instead; `/api/media/<id>` passes without session when `verifyMediaSignature` holds. File routes: `Content-Type: safeServeType(...)`, header `Content-Security-Policy: FILE_RESPONSE_CSP`; media route without a session-validated request keeps `Cache-Control: private`. Upload rejects types outside `UPLOAD_TYPES`. Messages route appends `&${await signMediaPath(id, getSecret())}` to Twilio media URLs.
- [ ] Step 4: `npm test`, `npx tsc --noEmit` (except Task 4 callers) → PASS; manual in dev: app loads with no CSP violations in console (login, main, settings, email frame, push settings); `curl -I localhost:3000/api/media/<id>.png` without cookie → 307 to `/login`; with a fresh signed query → 200.
- [ ] Step 5: commit `Signed media links for Twilio, sandboxed file responses, nonce CSP`.

### Task 7: Auth store, session helpers, middleware version check

**Files:**
- Create: `lib/auth-store.ts`, `lib/session.ts`
- Modify: `lib/db.ts` (tables `passkeys`, `recovery_codes`, `auth_failures` exactly as in the passkey spec), `middleware.ts`

**Interfaces:**
- Consumes: Task 4 token API, Task 5 helpers.
- Produces (`lib/auth-store.ts`): `getSessionVersion(): number` (default 1); `bumpSessionVersion(): number` (increments; push subscriptions are left alone — notifications must keep arriving while logged out); `getWebauthnUserId(): Uint8Array` (create once); `listPasskeys(): PasskeyRow[]`; `getPasskey(id: string)`; `addPasskey(row)`; `updatePasskeyUsage(id, counter)`; `renamePasskey(id, name)`; `deletePasskey(id)`; `countUnusedRecoveryCodes(): number`; `replaceRecoveryCodes(hashes: string[])`; `consumeRecoveryCode(hash: string): boolean`; `recordAuthFailure(ip)`; `recentAuthFailures(now): {ip, at}[]` (prunes > 24 h); `getStoredPassword(): string`; `setPassword(plain: string)`.
- Produces (`lib/session.ts`): `hasSession(req: NextRequest): Promise<boolean>`; `hasStepUp(req): Promise<boolean>` (valid `cs_stepup` whose data equals current version); `issueSession(res: NextResponse): Promise<void>`; `grantStepUp(res): Promise<void>`; `revokeAllAndKeepThisDevice(res): Promise<void>` (bump + issueSession).

- [ ] Step 1: implement store + session helpers; middleware rejects tokens whose `version !== getSessionVersion()` (read per request, no cache) and refreshes with the current version.
- [ ] Step 2: update `app/api/auth/route.ts` POST/`signToken` callers to compile (full rework is Task 8).
- [ ] Step 3: `npx tsc --noEmit`, `npm test` → PASS; manual: log in, then in sqlite `UPDATE settings SET value='2' WHERE key='session_version'` → next request redirects to `/login` (Review Focus 2: an old-format cookie also lands on `/login`).
- [ ] Step 4: commit `Auth store and revocable sessions`.

### Task 8: Auth API (password, recovery, passkeys, step-up, logout-all)

**Files:**
- Create: `lib/passkeys.ts` (rpID/origin + simplewebauthn wrappers), routes under `app/api/auth/`: `passkey/login-options`, `passkey/login-verify`, `stepup`, `passkeys`, `passkeys/register-options`, `passkeys/register-verify`, `passkeys/[id]`, `recovery-codes`, `password`, `logout-all`
- Modify: `app/api/auth/route.ts`, `app/api/settings/route.ts` (drop `app_password` from `SETTING_KEYS`; keep masked in GET), `app/api/email/accounts/route.ts` (step-up rule from passkey spec addendum), `app/api/push/subscribe/route.ts` unchanged (already idempotent — verify)

**Interfaces:**
- Consumes: Tasks 4, 5, 7.
- Produces: the route table in the passkey spec, verbatim. `GET /api/auth` → `{ passwordRequired, passkeysEnabled }`. `POST /api/auth` body `{ password, recoveryCode? }`; with passkeys and no `recoveryCode` → 403 `{ error: 'Log in met je passkey' }`; limit hit → 429 with Dutch message. Step-up failures → 403 `{ error: 'stepup_required' }` so the UI knows to prompt. `register-verify` → `{ ok, recoveryCodes?: string[] }`. `GET /api/auth/passkeys` → `{ passkeys, recoveryCodesLeft, devices }` (devices from `listSubscriptions()`, label/created/last used, endpoint hash as id). New route `DELETE /api/auth/devices/[id]` (session, no step-up) removes one push subscription by its row id.
- `lib/passkeys.ts`: `rpFromRequest(req): { rpID: string; origin: string }` from `getPublicBaseUrl()`, else `Host`/`x-forwarded-host` + `x-forwarded-proto`.

- [ ] Step 1: implement `lib/passkeys.ts` and routes; every successful security change calls `revokeAllAndKeepThisDevice(res)`; recovery-code login also bumps. Password change rejects empty and < 8 chars.
- [ ] Step 2: `npx tsc --noEmit`, `npm test` → PASS.
- [ ] Step 3: manual with curl in dev: `POST /api/auth` wrong password ×6 → 6th is 429; restart dev server → still 429 (persistent); `POST /api/auth/password` with session but no step-up → 403 `stepup_required`; `PUT /api/settings` with `app_password` → ignored.
- [ ] Step 4: commit `Auth API: passkeys, recovery codes, step-up, logout everywhere`.

### Task 9: Login page and Security settings UI

**Files:**
- Modify: `app/login/page.tsx`, `components/Settings.tsx:995-1006`
- Create: `components/SecuritySettings.tsx`, `lib/stepup-client.ts` (`ensureStepUp(): Promise<boolean>` — calls `/api/auth/stepup` via passkey when `passkeysEnabled`, else prompts for the password in a small modal; retries the original call once on `stepup_required`)

- [ ] Step 1: login page — with `passkeysEnabled`: button "Inloggen met passkey" (`startAuthentication`, plus conditional UI via `browserSupportsWebAuthnAutofill`), link "Geen toegang tot je passkey?" revealing password + recovery code fields; after recovery login go to `/?settings=security`. Without passkeys: unchanged.
- [ ] Step 2: `SecuritySettings` per the sketch in the passkey spec: passkeys (rename/delete; confirm on last one), "Passkey toevoegen" (shows recovery codes once with Kopiëren + "Bewaar ze in Proton Pass"), recovery codes left + warning at ≤ 2 + "Nieuwe codes maken", "Wachtwoord wijzigen", devices with Verwijderen, "Overal uitloggen". Remove the old password `Field` and its misleading hint. Email account save in `Settings.tsx` goes through `ensureStepUp` on `stepup_required`.
- [ ] Step 3: `npx tsc --noEmit`, `npm test`, `npm run build` → PASS.
- [ ] Step 4: manual in Safari on Mac (localhost) : add passkey with Touch ID, log out, log in with passkey; password-only refused; recovery login works once per code; logout-all logs out a second browser; remove last passkey → password login works again (Review Focus 3).
- [ ] Step 5: commit `Passkey login page and security settings`.

### Task 10: Docker runs as non-root

**Files:** Modify `Dockerfile`; Create `docker-entrypoint.sh`.

- [ ] Step 1: runner `FROM node:22-alpine` (not `base`), `apk add --no-cache su-exec libc6-compat`; copy entrypoint (`chown -R node:node /app/data /app/knowledge` then `exec su-exec node "$@"`); `ENTRYPOINT ["/app/docker-entrypoint.sh"]`, `CMD ["node","server.js"]`.
- [ ] Step 2: `docker build -t cs-test . && docker run --rm -e DATABASE_PATH=/app/data/t.db cs-test id` → prints `uid=1000(node)`; `docker run --rm -p 3001:3000 cs-test` → `/login` returns 200. If Docker is unavailable locally, say so and leave verification to CI.
- [ ] Step 3: commit `Run the container as the node user without build tools`.

### Task 11: Final verification

- [ ] `npm test`, `npx tsc --noEmit`, `npm run build`, `npm audit --omit=dev` → record results.
- [ ] Check that logging out (here and via "Overal uitloggen") leaves `push_subscriptions` untouched.
- [ ] Whole-branch review (superpowers:requesting-code-review), fix findings.
- [ ] Report to Ruben: what changed, what remains (deploy.yml host key, HSTS/proxy, DNS-rebinding residual), deploy notes (re-login once; `base_url` must be set or WhatsApp inbound stops). Do not merge.
