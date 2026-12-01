import crypto from 'crypto'
import { getDb } from './db'
import { hashPassword } from './security'

// Database side of logging in: session version, passkeys, recovery codes and failed
// attempts. Push subscriptions are deliberately not touched here: notifications must
// keep arriving while logged out.

function getSetting(key: string): string | undefined {
  return (getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
}

function setSetting(key: string, value: string) {
  getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

// --- Session version ---

export function getSessionVersion(): number {
  const v = Number(getSetting('session_version'))
  return Number.isInteger(v) && v > 0 ? v : 1
}

/** Ends every session at once. Returns the new version. */
export function bumpSessionVersion(): number {
  const next = getSessionVersion() + 1
  setSetting('session_version', String(next))
  return next
}

// --- Password ---

export function getStoredPassword(): string {
  return getSetting('app_password') || process.env.APP_PASSWORD || ''
}

export function setPassword(plain: string) {
  setSetting('app_password', hashPassword(plain))
}

// --- Passkeys ---

export interface PasskeyRow {
  id: string
  public_key: Buffer
  counter: number
  transports: string
  name: string
  created_at: number
  last_used_at: number | null
}

/** Stable random user handle for the single owner, created once. */
export function getWebauthnUserId(): Uint8Array<ArrayBuffer> {
  let value = getSetting('webauthn_user_id')
  if (!value) {
    value = crypto.randomBytes(32).toString('base64url')
    setSetting('webauthn_user_id', value)
  }
  return new Uint8Array(Buffer.from(value, 'base64url'))
}

export function listPasskeys(): PasskeyRow[] {
  return getDb().prepare('SELECT * FROM passkeys ORDER BY created_at ASC').all() as PasskeyRow[]
}

export function countPasskeys(): number {
  return (getDb().prepare('SELECT COUNT(*) AS n FROM passkeys').get() as { n: number }).n
}

export function getPasskey(id: string): PasskeyRow | undefined {
  return getDb().prepare('SELECT * FROM passkeys WHERE id = ?').get(id) as PasskeyRow | undefined
}

export function addPasskey(row: { id: string; publicKey: Uint8Array; counter: number; transports: string[]; name: string }) {
  getDb().prepare(`
    INSERT INTO passkeys (id, public_key, counter, transports, name, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(row.id, Buffer.from(row.publicKey), row.counter, JSON.stringify(row.transports), row.name, Date.now())
}

export function updatePasskeyUsage(id: string, counter: number) {
  getDb().prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?').run(counter, Date.now(), id)
}

export function renamePasskey(id: string, name: string): boolean {
  return getDb().prepare('UPDATE passkeys SET name = ? WHERE id = ?').run(name, id).changes > 0
}

export function deletePasskey(id: string): boolean {
  return getDb().prepare('DELETE FROM passkeys WHERE id = ?').run(id).changes > 0
}

// --- Recovery codes ---

export function countUnusedRecoveryCodes(): number {
  return (getDb().prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE used_at IS NULL').get() as { n: number }).n
}

export function replaceRecoveryCodes(hashes: string[]) {
  const db = getDb()
  db.transaction(() => {
    db.prepare('DELETE FROM recovery_codes').run()
    const insert = db.prepare('INSERT INTO recovery_codes (hash) VALUES (?)')
    for (const h of hashes) insert.run(h)
  })()
}

/** Marks the code used. False when it does not exist or was used before. */
export function consumeRecoveryCode(hash: string): boolean {
  return getDb().prepare('UPDATE recovery_codes SET used_at = ? WHERE hash = ? AND used_at IS NULL').run(Date.now(), hash).changes > 0
}

// --- Failed attempts ---

export function recordAuthFailure(ip: string) {
  getDb().prepare('INSERT INTO auth_failures (ip, at) VALUES (?, ?)').run(ip, Date.now())
}

/** Failures of the last 24 hours; older ones are removed. */
export function recentAuthFailures(now: number = Date.now()): { ip: string; at: number }[] {
  const db = getDb()
  db.prepare('DELETE FROM auth_failures WHERE at < ?').run(now - 24 * 60 * 60 * 1000)
  return db.prepare('SELECT ip, at FROM auth_failures').all() as { ip: string; at: number }[]
}
