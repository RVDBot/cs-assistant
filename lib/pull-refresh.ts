// Pull down to refresh: how far the list comes down for a finger movement.
// Without imports, so tests/ can load this file directly with `node --test`.

/** Px the list must come down before letting go refreshes; it stays this far down while refreshing. */
export const PULL_TRIGGER = 64
// iOS's rubber band: offset = (1 - 1 / (dy * C / D + 1)) * D
const RUBBER_C = 0.55
const RUBBER_D = 600

/** How far the list comes down when the finger has moved `dy` px: close at first, then heavier. */
export function pullOffset(dy: number): number {
  return dy <= 0 ? 0 : (1 - 1 / ((dy * RUBBER_C) / RUBBER_D + 1)) * RUBBER_D
}

/** Quiet ms after which a scroll counts as a new gesture (and the pull is let go). */
export const WHEEL_GESTURE_GAP = 250

export interface WheelPull {
  /** Px scrolled up past the top in this gesture */
  distance: number
  /** How far the list is pulled down */
  offset: number
  /** This gesture began with the list already at the top */
  fromTop: boolean
  lastAt: number
}

export const WHEEL_IDLE: WheelPull = { distance: 0, offset: 0, fromTop: false, lastAt: -Infinity }

/**
 * Desktop: one scroll event (trackpad or mouse wheel). Scrolling up while the list is
 * already at the top pulls it down; a scroll that started lower and runs on into the top
 * (the trackpad's coasting) does not, or every quick scroll up would refresh.
 */
export function wheelStep(state: WheelPull, e: { now: number; deltaY: number; atTop: boolean; deltaMode: number }): WheelPull {
  const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1)
  const fresh = e.now - state.lastAt > WHEEL_GESTURE_GAP
  const fromTop = fresh ? e.atTop && px < 0 : state.fromTop
  const distance = fromTop && e.atTop ? Math.max(0, (fresh ? 0 : state.distance) - px) : 0
  return { distance, offset: pullOffset(distance), fromTop, lastAt: e.now }
}
