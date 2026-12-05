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
