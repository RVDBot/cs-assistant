# Zekerheid bij AI-concepten: plan

**Spec:** `docs/superpowers/specs/2026-12-07-draft-confidence-design.md`
**Tests:** `npm test`, `npx tsc --noEmit`, `npm run build`

### Taak 1: rekenregels (`lib/confidence.ts`, `tests/confidence.test.ts`)
Zonder imports, zodat `node --test` ze draait.
- `clampConfidence(value: unknown): number | null`: rondt af, klemt op 0–100, null voor iets wat geen eindig getal is.
- `confidenceTone(p: number): 'high' | 'mid' | 'low'`: ≥85 high, ≥60 mid.
- `sentOutcome(instructions: string[], draft: string, sent: string): 'sent' | 'improved'`: instructies of andere tekst (witruimte genormaliseerd) geeft improved.
- `calibration(rows: { confidence: number; outcome: DraftOutcome | null }[]): { bands: Band[]; open: number }`: bands 90–100 … 0–59 van hoog naar laag; `drafts` = afgeronde concepten, `unchanged` = `sent`, `rate` = unchanged/drafts of null.
- Tests eerst: randen 59/60/84/85, 89/90, 100 en 0, NaN/strings/negatief, een lege lijst, open concepten tellen niet in de bands.

### Taak 2: opslag en uitkomsten
- `lib/db.ts`: tabel `ai_draft_scores` en kolom `ai_drafts.score_id`.
- `lib/learning.ts`:
  - `recordDraft(convId, draft, score?)` zet een open vorige score op `regenerated` en slaat de nieuwe op;
  - `takeDraft` geeft `scoreId` terug;
  - `settleDraftScore(id, outcome)` schrijft alleen als er nog geen uitkomst is.
- `app/api/ai/send/route.ts` legt `sentOutcome(...)` vast, `app/api/messages/route.ts` legt `manual` vast.

### Taak 3: AI-uitvoer
- `lib/claude.ts`: `confidence` en `confidence_reason` in `ANSWER_TOOL`, met de punten in de beschrijving. `extractAnswer` klemt via `clampConfidence`. `generateAnswer`/`improveAnswer` geven `{ dutch, customerLang, confidence, reason }`.
- `app/api/ai/generate/route.ts` geeft de score door aan `recordDraft`, met kanaal en of er context was.

### Taak 4: scherm
- `components/ConfidenceBar.tsx`: dun balkje met `role="meter"`, het percentage en de reden.
- `components/AIPanel.tsx`: het balkje onder het concept.
- `app/api/ai/confidence/route.ts`: GET geeft `calibration` over concepten zonder context, plus het aantal met context.
- `components/Settings.tsx`: blok "Zekerheid van concepten" onder Tokengebruik.
