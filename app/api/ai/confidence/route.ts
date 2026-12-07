import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { calibration, type DraftOutcome } from '@/lib/confidence'

// The confidence overview in Settings: per band, how often the team sent the AI's draft
// unchanged. Drafts made with the team's context or files are left out, because an
// automatic reply would not have those; their number is returned separately.
export async function GET() {
  const db = getDb()
  const rows = db.prepare('SELECT confidence, outcome FROM ai_draft_scores WHERE with_context = 0').all() as
    { confidence: number; outcome: DraftOutcome | null }[]
  const { n: withContext } = db.prepare('SELECT COUNT(*) AS n FROM ai_draft_scores WHERE with_context = 1').get() as { n: number }
  const { n: total } = db.prepare('SELECT COUNT(*) AS n FROM ai_draft_scores').get() as { n: number }
  const first = db.prepare('SELECT MIN(created_at) AS since FROM ai_draft_scores').get() as { since: string | null }
  return NextResponse.json({ ...calibration(rows), with_context: withContext, total, since: first.since })
}
