// Regels voor mislukte inlogpogingen (wachtwoord of herstelcode). Zonder imports, zodat
// de tests in tests/ dit bestand direct met `node --test` kunnen laden. De pogingen zelf
// staan in de database, dus de limiet overleeft een herstart.

const MIN = 60 * 1000
export const IP_WINDOW_MS = 15 * MIN
export const IP_MAX_FAILURES = 5
export const GLOBAL_WINDOW_MS = 60 * MIN
export const GLOBAL_MAX_FAILURES = 20

export type AttemptCheck = { allowed: true } | { allowed: false; reason: 'ip' | 'global'; retryAfterMs: number }

/** Time until enough failures leave the window to drop below `max`. */
function retryAfter(times: number[], max: number, windowMs: number, now: number): number {
  const sorted = [...times].sort((a, b) => a - b)
  return Math.max(1000, sorted[sorted.length - max] + windowMs - now)
}

export function checkAttempts(failures: { ip: string; at: number }[], ip: string, now: number): AttemptCheck {
  const global = failures.filter(f => now - f.at < GLOBAL_WINDOW_MS).map(f => f.at)
  if (global.length >= GLOBAL_MAX_FAILURES) {
    return { allowed: false, reason: 'global', retryAfterMs: retryAfter(global, GLOBAL_MAX_FAILURES, GLOBAL_WINDOW_MS, now) }
  }
  const mine = failures.filter(f => f.ip === ip && now - f.at < IP_WINDOW_MS).map(f => f.at)
  if (mine.length >= IP_MAX_FAILURES) {
    return { allowed: false, reason: 'ip', retryAfterMs: retryAfter(mine, IP_MAX_FAILURES, IP_WINDOW_MS, now) }
  }
  return { allowed: true }
}

/**
 * The visitor's address. The last X-Forwarded-For entry is the one our own proxy added;
 * earlier entries can be sent along by the client itself.
 */
export function clientIp(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const parts = forwarded.split(',').map(p => p.trim()).filter(Boolean)
    if (parts.length) return parts[parts.length - 1]
  }
  return headers.get('x-real-ip')?.trim() || 'unknown'
}
