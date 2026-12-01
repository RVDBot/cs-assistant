// Eenmalige herstelcodes voor als de passkey onbereikbaar is. Alleen Node-built-ins,
// zodat de tests in tests/ dit bestand direct met `node --test` kunnen laden.
import { createHash, randomInt } from 'node:crypto'

// Crockford base32: no I, L, O or U, so a code read aloud or copied by hand survives
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function randomChars(n: number): string {
  let out = ''
  for (let i = 0; i < n; i++) out += ALPHABET[randomInt(ALPHABET.length)]
  return out
}

/** Codes like 7K2M-QX9D-4R (about 50 bits each). */
export function generateRecoveryCodes(n = 10): string[] {
  const codes = new Set<string>()
  while (codes.size < n) codes.add(`${randomChars(4)}-${randomChars(4)}-${randomChars(2)}`)
  return [...codes]
}

export function normalizeRecoveryCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
}

/** sha256 is enough: the codes carry ~50 random bits, nothing to brute-force offline cheaply. */
export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex')
}
