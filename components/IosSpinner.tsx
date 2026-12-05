'use client'

const BARS = 8

/**
 * The iOS activity indicator: eight bars around a centre. While pulling (`progress` 0–1)
 * the bars appear one by one, clockwise from the top; spinning, a bright head runs round
 * with a fading tail.
 */
export default function IosSpinner({ progress = 1, spinning = false, className = '' }: { progress?: number; spinning?: boolean; className?: string }) {
  const shown = spinning ? BARS : Math.floor(Math.min(Math.max(progress, 0), 1) * BARS + 1e-6)
  return (
    <span className={`relative block w-7 h-7 ${className}`} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => (
        <span
          key={i}
          className="absolute left-1/2 top-0 h-1/2 w-[3px] -ml-[1.5px] origin-bottom"
          style={{ transform: `rotate(${i * (360 / BARS)}deg)` }}
        >
          <span
            className={`block w-full h-[46%] rounded-full bg-current ${spinning ? 'ios-spinner-bar' : ''}`}
            style={spinning ? { animationDelay: `${((i - BARS) * 0.8) / BARS}s` } : { opacity: i < shown ? 1 : 0 }}
          />
        </span>
      ))}
    </span>
  )
}
