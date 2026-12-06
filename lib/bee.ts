// Read-only access to the fulfilment portal Bee Hive (hive.bee-fulfilment.nl): a Firebase app.
// Logs in with the e-mail and password from Settings and reads return lines from Firestore.
// The password never goes into a log line or an error message.
import { getDb } from './db'
import { firestoreValue } from './returns'

// The portal's public web key (it is in the portal's own JavaScript), its project and our channel
const WEB_KEY = 'AIzaSyBoYJecqK9JgDhpoZUvDLCku5B3PuGtDl0'
const PROJECT = 'ff-fulfilment'
const CHANNEL = 'SR'
const FIRESTORE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`

function setting(key: string): string {
  return ((getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value || '').trim()
}

export function beeConfigured(): boolean {
  return !!setting('bee_hive_email') && !!setting('bee_hive_password')
}

let session: { email: string; token: string; until: number } | null = null

async function login(): Promise<string> {
  const email = setting('bee_hive_email')
  const password = setting('bee_hive_password')
  if (!email || !password) throw new Error('Bee Hive is niet ingesteld')
  if (session && session.email === email && Date.now() < session.until) return session.token
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${WEB_KEY}`, {
    method: 'POST',
    signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  })
  if (!res.ok) {
    const code = await res.json().then((j: { error?: { message?: string } }) => j?.error?.message || '', () => '')
    throw new Error(`Bee Hive: inloggen mislukt (${res.status}${code ? ` ${code}` : ''})`)
  }
  const data = await res.json() as { idToken: string; expiresIn: string }
  // Renew five minutes before the token runs out (Firebase gives an hour)
  session = { email, token: data.idToken, until: Date.now() + Math.max(60, Number(data.expiresIn) - 300) * 1000 }
  return data.idToken
}

/** Return lines processed by Bee since `since`, with their fields decoded. */
export async function fetchReturnDocs(since: Date): Promise<{ name: string; fields: Record<string, unknown> }[]> {
  const token = await login()
  const res = await fetch(`${FIRESTORE}/stock_channel/${CHANNEL}:runQuery`, {
    method: 'POST',
    signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'returnitems' }],
        where: { fieldFilter: { field: { fieldPath: 'returnDate' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: since.toISOString() } } },
      },
    }),
  })
  if (res.status === 401 || res.status === 403) {
    session = null
    throw new Error(`Bee Hive: geen toegang tot de retouren (${res.status})`)
  }
  if (!res.ok) throw new Error(`Bee Hive: retouren ophalen mislukt (${res.status})`)
  const rows = await res.json() as { document?: { name: string; fields?: Record<string, unknown> } }[]
  return rows.filter(r => r.document).map(r => ({
    name: r.document!.name,
    fields: Object.fromEntries(Object.entries(r.document!.fields || {}).map(([k, v]) => [k, firestoreValue(v)])),
  }))
}
