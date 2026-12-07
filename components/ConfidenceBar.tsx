'use client'

import { confidenceTone } from '@/lib/confidence'

const TONE = {
  high: { bar: 'bg-success', text: 'text-success' },
  mid: { bar: 'bg-warning', text: 'text-warning' },
  low: { bar: 'bg-danger', text: 'text-danger' },
} as const

/**
 * How sure the AI is that the team sends its draft unchanged: a thin bar with the
 * percentage, and the AI's reason below it.
 */
export default function ConfidenceBar({ value, reason }: { value: number; reason?: string }) {
  const tone = TONE[confidenceTone(value)]
  return (
    <div className="px-1 space-y-1">
      <div className="flex items-center gap-2">
        <div
          role="meter"
          aria-label="Zekerheid van de AI"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          aria-valuetext={`${value}% zeker`}
          className="flex-1 h-1.5 rounded-full bg-surface-3 overflow-hidden"
        >
          <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${value}%` }} />
        </div>
        <span className="text-[11px] text-text-tertiary shrink-0 tabular-nums">
          <span className={`font-semibold ${tone.text}`}>{value}%</span> zeker
        </span>
      </div>
      {reason && <p className="text-text-tertiary text-[11px] leading-snug">{reason}</p>}
    </div>
  )
}
