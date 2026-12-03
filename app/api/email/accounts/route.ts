import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { sanitizeSignature } from '@/lib/email-signature'
import { hasStepUp, stepUpRequired } from '@/lib/session'

const SENSITIVE_FIELDS = ['imap_password', 'smtp_password']
// Changing where the stored password is sent needs a fresh confirmation: otherwise a
// stolen session could point an account at its own server and receive the password
const SERVER_FIELDS = ['imap_host', 'imap_port', 'imap_user', 'smtp_host', 'smtp_port', 'smtp_user']

export async function GET() {
  const db = getDb()
  const accounts = db.prepare('SELECT * FROM email_accounts ORDER BY created_at ASC').all() as Record<string, unknown>[]

  // Mask sensitive fields
  const masked = accounts.map(acc => {
    const copy = { ...acc }
    for (const field of SENSITIVE_FIELDS) {
      if (copy[field]) copy[field] = '••••••••'
    }
    return copy
  })

  return NextResponse.json(masked)
}

export async function POST(req: NextRequest) {
  if (!(await hasStepUp(req))) return stepUpRequired()
  const body = await req.json()
  const { name, imap_host, imap_port, imap_user, imap_password, imap_mailbox, smtp_host, smtp_port, smtp_user, smtp_password, from_name, signature_html } = body

  if (!name || !imap_user || !imap_password || !smtp_user || !smtp_password) {
    return NextResponse.json({ error: 'Verplichte velden ontbreken' }, { status: 400 })
  }

  const db = getDb()
  const result = db.prepare(`
    INSERT INTO email_accounts (name, imap_host, imap_port, imap_user, imap_password, imap_mailbox, smtp_host, smtp_port, smtp_user, smtp_password, from_name, signature_html, poll_since)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).run(
    name,
    imap_host || 'imap.gmail.com',
    imap_port || 993,
    imap_user,
    imap_password,
    imap_mailbox?.trim() || 'INBOX',
    smtp_host || 'smtp.gmail.com',
    smtp_port || 587,
    smtp_user,
    smtp_password,
    from_name || 'SpeedRope Shop',
    signature_html?.trim() ? sanitizeSignature(signature_html) || null : null,
  )

  return NextResponse.json({ id: result.lastInsertRowid })
}

export async function PUT(req: NextRequest) {
  const body = await req.json()
  const { id, ...fields } = body

  if (!id) return NextResponse.json({ error: 'ID ontbreekt' }, { status: 400 })

  const db = getDb()
  const current = db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(id) as Record<string, unknown> & { imap_mailbox: string } | undefined
  const serverChanged = !!current && SERVER_FIELDS.some(f => fields[f] !== undefined && String(fields[f]) !== String(current[f]))
  if (serverChanged && !(await hasStepUp(req))) return stepUpRequired()
  const allowed = ['name', 'enabled', 'imap_host', 'imap_port', 'imap_user', 'imap_password', 'imap_mailbox', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_password', 'from_name', 'signature_html']

  for (const key of allowed) {
    if (fields[key] !== undefined) {
      // Don't overwrite password with masked placeholder
      if (fields[key] === '••••••••') continue
      if (key === 'imap_mailbox') fields[key] = String(fields[key]).trim() || 'INBOX'
      if (key === 'signature_html') fields[key] = fields[key] ? sanitizeSignature(String(fields[key])) || null : null
      db.prepare(`UPDATE email_accounts SET ${key} = ? WHERE id = ?`).run(fields[key], id)
    }
  }

  // Pointing an account at another mailbox starts fresh: its existing unread mail is not imported.
  if (current && fields.imap_mailbox !== undefined && (String(fields.imap_mailbox).trim() || 'INBOX') !== current.imap_mailbox) {
    db.prepare('UPDATE email_accounts SET poll_since = CURRENT_TIMESTAMP, last_uid = NULL, uid_validity = NULL WHERE id = ?').run(id)
  }

  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const { id } = await req.json()
  if (!id) return NextResponse.json({ error: 'ID ontbreekt' }, { status: 400 })

  const db = getDb()
  db.prepare('DELETE FROM email_accounts WHERE id = ?').run(id)
  return NextResponse.json({ ok: true })
}
