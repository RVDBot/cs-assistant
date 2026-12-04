// Swiping through photos in the viewer: the photo follows the finger and, on release,
// either moves on to the next one or springs back.
// Without imports, so tests/ can load this file directly with `node --test`.

/** Px the finger must move before the swipe direction is decided. */
const AXIS_SLOP = 10
/** Share of the screen width that moves on to the next photo when dragged slowly. */
const DISTANCE_SHARE = 0.25
/** A flick: at least this many px, at this speed (px/ms) or faster. */
const FLICK_MIN_PX = 20
const FLICK_SPEED = 0.3
/** How much of the finger's movement shows past the first or last photo. */
const EDGE_RESISTANCE = 0.3

/** Which way the finger is going once it has moved enough: sideways, up/down, or not yet. */
export function dragAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_SLOP) return null
  return Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'
}

/** How far the photos move while dragging: with the finger, but stiff past either end. */
export function dragOffset({ index, count, dx }: { index: number; count: number; dx: number }): number {
  const pastEdge = (index <= 0 && dx > 0) || (index >= count - 1 && dx < 0)
  return pastEdge ? dx * EDGE_RESISTANCE : dx
}

/** The photo to show after letting go: the next or previous one when dragged far or fast enough. */
export function settleIndex({ index, count, dx, width, ms }: { index: number; count: number; dx: number; width: number; ms: number }): number {
  const far = Math.abs(dx) >= width * DISTANCE_SHARE
  const flick = Math.abs(dx) >= FLICK_MIN_PX && Math.abs(dx) / Math.max(ms, 1) >= FLICK_SPEED
  if (!far && !flick) return index
  return Math.min(Math.max(index + (dx < 0 ? 1 : -1), 0), count - 1)
}
