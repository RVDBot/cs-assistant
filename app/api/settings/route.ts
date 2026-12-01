import { NextRequest, NextResponse } from 'next/server'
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
]

const SENSITIVE_KEYS = ['twilio_auth_token', 'anthropic_api_key', 'app_password', 'wc_consumer_secret', 'myparcel_api_key']

export async function GET() {
  const db = getDb()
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
