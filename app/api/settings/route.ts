import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { getDb } from '@/lib/db'
import { needsStepUp, isValidBaseUrl, STEPUP_SETTINGS } from '@/lib/settings-guard'
import { hasStepUp, stepUpRequired } from '@/lib/session'

// The app password is not in here: it changes only via POST /api/auth/password,
// after a fresh confirmation
const SETTING_KEYS = [
  'twilio_account_sid',
  'twilio_auth_token',
  'twilio_phone_number',
  'base_url',
  'anthropic_api_key',
  'claude_model',
  'website_domain',
  'wc_store_url',
  'wc_consumer_key',
  'wc_consumer_secret',
  'myparcel_api_key',
  'whatsapp_provider',
  'meta_access_token',
  'meta_app_secret',
  'meta_phone_number_id',
  'meta_waba_id',
  'bee_hive_email',
  'bee_hive_password',
]

const SENSITIVE_KEYS = ['twilio_auth_token', 'anthropic_api_key', 'app_password', 'wc_consumer_secret', 'myparcel_api_key', 'meta_access_token', 'meta_app_secret', 'bee_hive_password']

export async function GET() {
  const db = getDb()
  // Meta's webhook handshake needs a verify token: the app makes one, the owner copies it to Meta
  if (!(db.prepare("SELECT value FROM settings WHERE key = 'meta_verify_token'").get() as { value: string } | undefined)?.value) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('meta_verify_token', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(randomBytes(18).toString('base64url'))
  }
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]
  const settings: Record<string, string> = {}
  for (const row of rows) {
    // H6 fix: fully mask sensitive values, don't leak any characters
    if (SENSITIVE_KEYS.includes(row.key)) {
      settings[row.key] = row.value ? '••••••••' : ''
    } else {
      settings[row.key] = row.value
    }
  }
  return NextResponse.json(settings)
}

export async function PUT(req: NextRequest) {
  const body = await req.json()
  const db = getDb()

  if (typeof body.base_url === 'string' && !isValidBaseUrl(body.base_url)) {
    return NextResponse.json({ error: 'De App URL moet beginnen met https://' }, { status: 400 })
  }
  // Where the store secret goes and which domain passkeys belong to: confirm first
  const current: Record<string, string> = {}
  for (const key of STEPUP_SETTINGS) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    current[key] = row?.value ?? ''
  }
  if (body.whatsapp_provider !== undefined && !['', 'twilio', 'meta'].includes(body.whatsapp_provider)) {
    return NextResponse.json({ error: 'Kies Twilio of Meta' }, { status: 400 })
  }
  if (body.whatsapp_provider === 'meta') {
    // Switching without complete Meta settings would stop all WhatsApp traffic
    const value = (key: string) => {
      const incoming = body[key]
      if (typeof incoming === 'string' && incoming !== '••••••••') return incoming.trim()
      return ((db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value || '').trim()
    }
    const missing = ['meta_access_token', 'meta_app_secret', 'meta_phone_number_id', 'meta_waba_id'].filter(k => !value(k))
    if (missing.length) {
      return NextResponse.json({ error: 'Vul eerst alle Meta-gegevens in (token, app secret, nummer-ID en WhatsApp-account-ID)' }, { status: 400 })
    }
  }
  if (needsStepUp(current, body) && !(await hasStepUp(req))) return stepUpRequired()

  const upsert = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `)

  for (const key of SETTING_KEYS) {
    if (body[key] !== undefined) {
      // Don't overwrite with masked placeholder
      if (body[key] === '••••••••') continue

      upsert.run(key, body[key])
    }
  }

  return NextResponse.json({ ok: true })
}
