'use client'

import { useEffect, useState } from 'react'
import { Gauge } from 'lucide-react'
import type { Band } from '@/lib/confidence'

interface Stats {
  bands: Band[]
  open: number
  with_context: number
  total: number
  since: string | null
}

const pct = (n: number) => `${Math.round(n * 100)}%`

/**
 * Per confidence band, how often the team sent the AI's draft unchanged. Shows from which
 * percentage replies could go out without review.
 */
export default function ConfidenceOverview() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    fetch('/api/ai/confidence')
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(setStats)
      .catch(() => setFailed(true))
  }, [])

  const decided = stats?.bands.reduce((n, b) => n + b.drafts, 0) ?? 0
  const since = stats?.since
    ? new Date(stats.since.replace(' ', 'T') + 'Z').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' })
    : null

  return (
    <div className="space-y-3">
      <h3 className="text-text-primary font-medium text-sm flex items-center gap-2">
        <Gauge className="w-4 h-4" />
        Zekerheid van concepten
      </h3>
      <p className="text-text-tertiary text-[11px]">
        Hoe vaak een AI-concept ongewijzigd werd verstuurd, per zekerheid die de AI zelf gaf. Zo zie je vanaf welk percentage automatisch antwoorden veilig zou zijn.
      </p>

      {failed ? (
        <p className="text-text-tertiary text-xs">Overzicht kon niet geladen worden.</p>
      ) : !stats ? null : decided === 0 ? (
        <p className="text-text-tertiary text-xs">
          {stats.total > 0
            ? `${stats.total} concept${stats.total === 1 ? '' : 'en'} bewaard, nog geen verstuurd of vervangen. Het overzicht vult zich zodra je ze afhandelt.`
            : 'Nog geen concepten met zekerheid. Vanaf nu wordt elk gegenereerd antwoord bijgehouden.'}
        </p>
      ) : (
        <>
          <div className="space-y-2">
            {stats.bands.map(b => (
              <div key={b.min} className="flex items-center gap-3 text-xs">
                <span className="w-14 shrink-0 text-text-secondary tabular-nums">{b.min}–{b.max}%</span>
                <div
                  role="meter"
                  aria-label={`Ongewijzigd verstuurd bij ${b.min} tot ${b.max}% zekerheid`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={b.rate === null ? 0 : Math.round(b.rate * 100)}
                  className="flex-1 h-1.5 rounded-full bg-surface-3 overflow-hidden"
                >
                  {b.rate !== null && <div className="h-full rounded-full bg-accent" style={{ width: pct(b.rate) }} />}
                </div>
                <span className="w-24 shrink-0 text-right tabular-nums">
                  {b.rate === null ? (
                    <span className="text-text-tertiary">geen</span>
                  ) : (
                    <>
                      <span className="text-text-tertiary">{b.unchanged}/{b.drafts} · </span>
                      <span className="text-text-primary font-semibold">{pct(b.rate)}</span>
                    </>
                  )}
                </span>
              </div>
            ))}
          </div>
          <p className="text-text-tertiary text-[11px]">
            Percentage = ongewijzigd verstuurd van alle afgehandelde concepten in die band.
            {since ? ` Sinds ${since}.` : ''}
            {stats.open > 0 ? ` ${stats.open} nog open.` : ''}
            {stats.with_context > 0 ? ` ${stats.with_context} met jouw context of bijlage tellen niet mee.` : ''}
          </p>
        </>
      )}
    </div>
  )
}
