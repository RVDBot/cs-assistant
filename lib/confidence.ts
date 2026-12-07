// How sure the AI is of a draft, and what the team did with it. Kept free of imports so
// `node --test` can run it; the database side lives in learning.ts.

/** What happened to a generated draft. No outcome yet means nobody has acted on it. */
export type DraftOutcome = 'sent' | 'improved' | 'manual' | 'regenerated'

/** The AI's number, rounded and kept between 0 and 100; null when it gave no number. */
export function clampConfidence(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(100, Math.max(0, Math.round(value)))
}

/** Colour of the bar: green from 85%, orange from 60%, red below. */
export function confidenceTone(p: number): 'high' | 'mid' | 'low' {
  return p >= 85 ? 'high' : p >= 60 ? 'mid' : 'low'
}

const normalise = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Sent from the AI panel: unchanged, or after corrections (instructions or other text). */
export function sentOutcome(instructions: string[], draft: string, sent: string): 'sent' | 'improved' {
  return instructions.length === 0 && normalise(draft) === normalise(sent) ? 'sent' : 'improved'
}

export interface Band {
  min: number
  max: number
  /** Drafts in this band the team acted on */
  drafts: number
  /** Of those, sent exactly as the AI wrote them */
  unchanged: number
  /** unchanged / drafts, or null without drafts */
  rate: number | null
}

const BANDS: [number, number][] = [[90, 100], [80, 89], [70, 79], [60, 69], [0, 59]]

/**
 * Per confidence band, how often the team sent the draft unchanged: shows from which
 * percentage replies could go out without review. Drafts nobody acted on yet are counted apart.
 */
export function calibration(rows: { confidence: number; outcome: DraftOutcome | null }[]): { bands: Band[]; open: number } {
  const bands: Band[] = BANDS.map(([min, max]) => ({ min, max, drafts: 0, unchanged: 0, rate: null }))
  let open = 0
  for (const row of rows) {
    if (!row.outcome) { open++; continue }
    const band = bands.find(b => row.confidence >= b.min)
    if (!band) continue
    band.drafts++
    if (row.outcome === 'sent') band.unchanged++
  }
  for (const b of bands) b.rate = b.drafts ? b.unchanged / b.drafts : null
  return { bands, open }
}
