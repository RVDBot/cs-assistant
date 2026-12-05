// Pull down to refresh: how far the list comes down for a finger movement.
// Without imports, so tests/ can load this file directly with `node --test`.

/** Px the list must come down before letting go refreshes. */
export const PULL_TRIGGER = 64
/** Px the list comes down at most. */
export const PULL_MAX = 96

/** How far the list comes down when the finger has moved `dy` px down: half, up to the max. */
export function pullOffset(dy: number): number {
  return dy <= 0 ? 0 : Math.min(PULL_MAX, dy / 2)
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
