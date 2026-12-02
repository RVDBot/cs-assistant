# WhatsApp via Meta Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Meta WhatsApp Cloud API next to Twilio behind a provider switch, with reactions, read receipts, typing, reply context and AI-translated templates.

**Architecture:** Import-free helpers turn Meta webhooks into provider-neutral events and build Graph payloads. `processInboundMessage` takes a neutral message; Twilio and Meta are adapters. `lib/whatsapp.ts` dispatches sending to the active provider.

**Tech Stack:** Next.js 15, better-sqlite3, Graph API v23.0 (fetch), Claude for translations, `node --test`.

**Spec:** docs/superpowers/specs/2026-12-02-meta-whatsapp-design.md

## Global Constraints
- Default provider stays `twilio`; nothing changes for the owner until they switch.
- Meta webhook: fail closed without app secret; 401 on a bad signature; 200 after a valid one.
- Customer key: `whatsapp:+<digits>` (same as Twilio); BSUID-only customers `whatsapp:<BSUID>`.
- Template languages: nl, en, de, fr, es, it.
- Test files import only built-ins or import-free relative `.ts` files.
- Push every task to main and confirm it is live (`GET /api/auth` version).

## Review Focus
- A Meta webhook batch with several messages and statuses in one POST → every item handled (test: `parseMetaWebhook` with a mixed batch).
- A reaction removal (no `emoji`) → the reaction disappears (test: parse → `{ kind: 'reaction', emoji: null }`).
- A customer with only a BSUID → a stable conversation key, no crash (test: `customerKey`).
- A translated template that lost or added a `{{n}}` → refused before submitting (test: `checkPlaceholders`).
- A wrong signature or missing app secret → 401, nothing processed (test: `verifyMetaSignature`).

---

### Task 1: Meta helpers (pure)
**Files:** Create `lib/meta-format.ts`; modify `lib/message-status.ts`. Tests `tests/meta-format.test.ts`, `tests/message-status.test.ts`.
**Produces:**
- `verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): Promise<boolean>` (WebCrypto HMAC-SHA256, constant-time compare; false without secret/header).
- `customerKey(from: string | undefined, userId: string | undefined): string | null` → `whatsapp:+<digits>` / `whatsapp:<BSUID>` / null.
- `parseMetaWebhook(body: unknown): MetaEvent[]` where `MetaEvent` = `{ kind: 'message', message: MetaInbound }` | `{ kind: 'reaction', from, userId?, targetId, emoji: string | null }` | `{ kind: 'status', id, status, errorCode: string | null }` | `{ kind: 'template', templateId: string, name, language, event, reason: string | null }`; `MetaInbound` = `{ id, from, userId?, profileName?, timestamp: number, type, text: string, media: { id, mimeType, filename? } | null, replyTo: string | null }` (text for location/contacts/button/interactive/unsupported per spec).
- Payload builders: `textPayload(to, body, replyTo?)`, `mediaPayload(to, kind, mediaId, { caption?, filename? })`, `templatePayload(to, name, language, params)`, `reactionPayload(to, messageId, emoji)`, `readPayload(messageId)`, `typingPayload(messageId)`; `to` = `whatsapp:+…` → `to: '+…'`, `whatsapp:<BSUID>` → `recipient`.
- Templates: `templateSlug(name)`, `checkPlaceholders(source, translated): string | null`, `checkTemplateBody(text): string | null` (not starting/ending with a variable, max 1024), `TEMPLATE_LANGUAGES`.
- `statusErrorText` covers 131047, 131026, 131049, 131051, 131052, 131053, 131056, 130429.
- [ ] Tests first (RED), implement, `npm test` GREEN, commit, push.

### Task 2: Neutral inbound processing
**Files:** modify `lib/inbound-whatsapp.ts`, `app/api/twilio/webhook/route.ts`, `lib/twilio-recover.ts`, `lib/db.ts` (columns `messages.reply_to`, `conversations.wa_user_id`, `conversations.wa_read_message_id`).
**Produces:** `InboundMessage = { from: string; userId?: string; profileName?: string; body: string; messageId: string; media: Array<{ contentType: string; filename?: string; download: () => Promise<Buffer> }>; replyTo?: string | null; sentAt?: string }`; `processInboundMessage(msg, { notify? })`; `applyReaction(targetId: string, emoji: string | null): boolean`; `twilioToInbound(params)`.
- [ ] Move the Twilio specifics into `twilioToInbound` (media download via `downloadAndStoreMedia`, `OriginalRepliedMessageSid` → `replyTo`); store `reply_to`, `wa_user_id`; Twilio behaviour unchanged (signed webhook + recovery check).

### Task 3: Meta client and provider dispatch
**Files:** create `lib/meta.ts`, `lib/whatsapp.ts`; modify `app/api/messages/route.ts`, `app/api/ai/send/route.ts`, `app/api/messages/template/route.ts`, `lib/media.ts`.
**Produces:** `getProvider(): 'twilio' | 'meta'`; Meta: `graph(path, init)`, `uploadMedia(buffer, contentType, filename)`, `sendMeta(payload)` → wamid, `downloadMetaMedia(id)`, `testMetaConnection()`, `listTemplates()`, `createTemplate(...)`; dispatch: `sendWhatsAppText(to, body, { media?, replyTo? })`, `sendTemplateMessage(...)`, `sendReaction(...)`, `markRead(...)`, `sendTyping(...)`.
- [ ] Check against a fake Graph server (`META_GRAPH_URL`): text, document with filename, template, errors surface.

### Task 4: Meta webhook and settings
**Files:** create `app/api/whatsapp/webhook/route.ts`; modify `middleware.ts` (public exact path), `app/api/settings/route.ts`, `lib/settings-guard.ts` (step-up keys).
- [ ] GET verify; POST signature; provider twilio → log "genegeerd"; meta → messages (download media via Graph), reactions, statuses (`nextStatus`, error code), template statuses. Signed POSTs against the dev server.

### Task 5: Settings UI and guide
**Files:** modify `components/Settings.tsx`, `components/RecoverMissed.tsx`; create `app/api/whatsapp/test/route.ts`, `docs/whatsapp-meta-overstap.md`.
- [ ] Provider switch, Meta fields (masked secrets, generated verify token), webhook URL, "Test verbinding", steps; recover button only for Twilio.

### Task 6: Reactions out, read, typing, reply context (UI)
**Files:** create `app/api/whatsapp/react/route.ts`, `app/api/whatsapp/read/route.ts`, `app/api/whatsapp/typing/route.ts`; modify `components/ChatWindow.tsx`, `app/api/messages/route.ts`.
- [ ] Emoji button on customer bubbles (Meta only); mark read on open; typing on first keystroke (≤ once per 20 s); quote shown for `reply_to`; "Beantwoorden" sends `context`. Browser check.

### Task 7: Templates via Meta with AI translation
**Files:** `lib/db.ts` (tables), create `app/api/meta-templates/route.ts`, `app/api/meta-templates/[id]/route.ts`, `app/api/meta-templates/translate/route.ts`, `components/MetaTemplates.tsx`; modify `components/Settings.tsx`, `app/api/templates/route.ts`, `app/api/messages/template/route.ts`, `lib/claude.ts` (translation helper).
- [ ] Write in Dutch → AI translations (placeholders checked) → submit all languages → statuses (webhook + "Vernieuwen") → picker shows approved templates → send in the conversation's language.

### Task 8: Final review, live check, guide to the owner
- [ ] Self-review against the spec, fix Important findings test-first, push, confirm live version.
