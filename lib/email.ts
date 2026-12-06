import { getDb, type EmailAccount } from './db'
import { detectLanguage, translateToDutch } from './claude'
import { log } from './logger'
import { sendPushToAllDevices } from './push'
import { selectNewUids, mailDateToDb, uidPlan, pickNewUids, mergeUids } from './email-cutoff'
import { resolveCustomer, isOwnMail, planFormSplit } from './email-sender'
import { parseMailboxes, referencedIds, formCustomerName } from './mailboxes'
import { stripQuotedHtml, stripQuotedText, htmlToPlainText } from './email-quote'
import { buildEmailBodies } from './email-signature'
import { shouldDetectLanguage } from './language'
import { fetchOrderErrors, sweepOrderErrors } from './order-error-poll'
import { beeConfigured } from './bee'
import { pollReturns } from './returns-poll'
import path from 'path'
import fs from 'fs'

const ALLOWED_ATTACHMENT_TYPES = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip',
])

async function sanitizeEmailHtml(html: string): Promise<string> {
  // Strip inline base64 images before sanitizing (they're huge and useless)
  const stripped = html.replace(/<img[^>]*src\s*=\s*["']data:[^"']*["'][^>]*\/?>/gi, '')

  const sanitizeHtml = (await import('sanitize-html')).default
  return sanitizeHtml(stripped, {
    allowedTags: (sanitizeHtml.defaults.allowedTags || []).concat(['img', 'span', 'div', 'br', 'hr', 'table', 'thead', 'tbody', 'tr', 'td', 'th']),
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      '*': ['style', 'class'],
      'a': ['href', 'target', 'rel'],
      'img': ['src', 'alt', 'width', 'height'],
    },
    allowedSchemes: ['https', 'mailto'],
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    disallowedTagsMode: 'discard',
  })
}

export function getEmailAccounts(): EmailAccount[] {
  const db = getDb()
  return db.prepare('SELECT * FROM email_accounts ORDER BY created_at ASC').all() as EmailAccount[]
}

export function getEnabledEmailAccounts(): EmailAccount[] {
  return getEmailAccounts().filter(a => a.enabled === 1)
}

export function getEmailAccountById(id: number): EmailAccount | undefined {
  const db = getDb()
  return db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(id) as EmailAccount | undefined
}

/** Find the account that received the last email in this conversation, or fall back to first enabled account */
export function getAccountForConversation(conversationId: number): EmailAccount | undefined {
  const db = getDb()
  // Check the last inbound email's account
  const lastInbound = db.prepare(
    `SELECT email_account_id FROM messages WHERE conversation_id = ? AND channel = 'email' AND direction = 'inbound' AND email_account_id IS NOT NULL ORDER BY sent_at DESC LIMIT 1`
  ).get(conversationId) as { email_account_id: number } | undefined

  if (lastInbound?.email_account_id) {
    const acc = getEmailAccountById(lastInbound.email_account_id)
    if (acc) return acc
  }

  // Check last outbound email's account
  const lastOutbound = db.prepare(
    `SELECT email_account_id FROM messages WHERE conversation_id = ? AND channel = 'email' AND email_account_id IS NOT NULL ORDER BY sent_at DESC LIMIT 1`
  ).get(conversationId) as { email_account_id: number } | undefined

  if (lastOutbound?.email_account_id) {
    const acc = getEmailAccountById(lastOutbound.email_account_id)
    if (acc) return acc
  }

  // Fall back to first enabled account
  const accounts = getEnabledEmailAccounts()
  return accounts[0]
}

export interface EmailAttachment {
  filename: string
  content: Buffer
  contentType: string
}

export async function sendEmail(
  to: string, subject: string, body: string, inReplyTo?: string, accountId?: number, attachments?: EmailAttachment[],
): Promise<{ messageId: string; accountId: number }> {
  let account: EmailAccount | undefined

  if (accountId) {
    account = getEmailAccountById(accountId)
  }
  if (!account) {
    const accounts = getEnabledEmailAccounts()
    account = accounts[0]
  }
  if (!account) throw new Error('Geen email account geconfigureerd')

  const nodemailer = await import('nodemailer')
  const transport = nodemailer.createTransport({
    host: account.smtp_host,
    port: account.smtp_port,
    secure: account.smtp_port === 465,
    auth: {
      user: account.smtp_user,
      pass: account.smtp_password,
    },
    tls: { rejectUnauthorized: false },
  })

  const domain = account.smtp_user.split('@')[1] || 'speedropeshop.com'
  const messageId = `<${Date.now()}.${Math.random().toString(36).slice(2)}@${domain}>`

  const mailOptions: Record<string, unknown> = {
    from: `"${account.from_name}" <${account.smtp_user}>`,
    to,
    subject,
    ...buildEmailBodies(body, account.signature_html),
    messageId,
  }

  if (inReplyTo) {
    mailOptions.inReplyTo = inReplyTo
    mailOptions.references = inReplyTo
  }
  if (attachments?.length) {
    mailOptions.attachments = attachments
  }

  await transport.sendMail(mailOptions)
  return { messageId, accountId: account.id }
}

export async function testAccountConnection(accountId: number): Promise<{ imap: boolean; smtp: boolean; errors: string[] }> {
  const account = getEmailAccountById(accountId)
  if (!account) return { imap: false, smtp: false, errors: ['Account niet gevonden'] }

  const errors: string[] = []
  let imapOk = false
  let smtpOk = false

  try {
    const { ImapFlow } = await import('imapflow')
    const client = new ImapFlow({
      host: account.imap_host,
      port: account.imap_port,
      secure: account.imap_port === 993,
      ...(account.imap_port !== 993 ? { doSTARTTLS: true } : {}),
      auth: { user: account.imap_user, pass: account.imap_password },
      logger: false,
      tls: { rejectUnauthorized: false },
    })
    await client.connect()
    try {
      // Every folder the account polls, and the reply folder, must exist
      const wanted = [...parseMailboxes(account.imap_mailbox), ...(account.reply_mailbox?.trim() ? [account.reply_mailbox.trim()] : [])]
      const boxes = await client.list()
      const missing = wanted.filter(m => !boxes.some(b => b.path === m))
      if (!missing.length) {
        imapOk = true
      } else {
        const available = boxes.map(b => b.path).filter(p => p !== '[Gmail]').join(', ')
        errors.push(`IMAP: ${missing.map(m => `map "${m}"`).join(' en ')} niet gevonden. Beschikbaar: ${available}`)
      }
    } finally {
      await client.logout()
    }
  } catch (e) {
    errors.push(`IMAP: ${e instanceof Error ? e.message : String(e)}`)
  }

  try {
    const nodemailer = await import('nodemailer')
    const transport = nodemailer.createTransport({
      host: account.smtp_host,
      port: account.smtp_port,
      secure: account.smtp_port === 465,
      auth: { user: account.smtp_user, pass: account.smtp_password },
      tls: { rejectUnauthorized: false },
    })
    await transport.verify()
    smtpOk = true
  } catch (e) {
    errors.push(`SMTP: ${e instanceof Error ? e.message : String(e)}`)
  }

  return { imap: imapOk, smtp: smtpOk, errors }
}

// Polling state lives on globalThis: instrumentation (which starts polling) and the API
// routes (pull to refresh) can each load their own copy of this module
interface PollState {
  active: boolean
  timer: ReturnType<typeof setTimeout> | null
  /** The poll that is running now: a refresh joins it instead of starting a second one */
  running: Promise<void> | null
  lastEnd: number
}
const poll: PollState = ((globalThis as { __csEmailPoll?: PollState }).__csEmailPoll ??= { active: false, timer: null, running: null, lastEnd: 0 })

type Envelope = { date?: Date | string; from?: Array<{ address?: string; name?: string }>; replyTo?: Array<{ address?: string; name?: string }> }

// Looks stored messages up in the account's mailbox by Message-ID and returns their envelopes
async function lookupEnvelopes(account: EmailAccount, messageIds: string[]): Promise<Map<string, Envelope>> {
  const { ImapFlow } = await import('imapflow')
  const client = new ImapFlow({
    host: account.imap_host,
    port: account.imap_port,
    secure: account.imap_port === 993,
    ...(account.imap_port !== 993 ? { doSTARTTLS: true } : {}),
    auth: { user: account.imap_user, pass: account.imap_password },
    logger: false,
    tls: { rejectUnauthorized: false },
  })
  const envelopes = new Map<string, Envelope>()
  await client.connect()
  try {
    const lock = await client.getMailboxLock(parseMailboxes(account.imap_mailbox)[0])
    try {
      for (const id of messageIds) {
        const uids = await client.search({ header: { 'message-id': id } }, { uid: true })
        if (!uids || uids.length === 0) continue
        const msg = await client.fetchOne(String(uids[0]), { envelope: true }, { uid: true })
        if (msg && msg.envelope) envelopes.set(id, msg.envelope as Envelope)
      }
    } finally {
      lock.release()
    }
  } finally {
    await client.logout().catch(() => {})
  }
  return envelopes
}

// Sets a conversation's list preview and ordering from its newest message; false if it has none
function refreshConversationPreview(convId: number): boolean {
  const db = getDb()
  const last = db.prepare('SELECT content, sent_at FROM messages WHERE conversation_id = ? ORDER BY sent_at DESC, id DESC LIMIT 1').get(convId) as { content: string; sent_at: string } | undefined
  if (!last) return false
  db.prepare('UPDATE conversations SET last_message = ?, updated_at = ? WHERE id = ?').run(last.content.slice(0, 100), last.sent_at, convId)
  return true
}

function inboundEmailsOf(accountId: number) {
  return getDb().prepare(`
    SELECT m.id, m.email_message_id AS messageId, m.sent_at AS sentAt, m.conversation_id AS conversationId, c.customer_email AS conversationEmail
    FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE m.channel = 'email' AND m.direction = 'inbound' AND m.email_account_id = ? AND m.email_message_id IS NOT NULL AND m.email_message_id != ''
  `).all(accountId) as Array<{ id: number; messageId: string; sentAt: string; conversationId: number; conversationEmail: string | null }>
}

/**
 * One-time repair: messages stored before the mail's own Date was used carry the time
 * they were fetched. Look up each mail's Date and correct sent_at and list ordering.
 */
async function fixStoredEmailDates() {
  const db = getDb()
  const KEY = 'email_dates_fixed_v1'
  if (db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY)) return
  let fixed = 0

  for (const account of getEnabledEmailAccounts()) {
    const rows = inboundEmailsOf(account.id)
    if (rows.length === 0) continue
    const envelopes = await lookupEnvelopes(account, rows.map(r => r.messageId))
    const touched = new Set<number>()
    db.transaction(() => {
      for (const r of rows) {
        const env = envelopes.get(r.messageId)
        if (!env?.date) continue
        const sentAt = mailDateToDb(env.date)
        if (sentAt === r.sentAt) continue
        db.prepare('UPDATE messages SET sent_at = ? WHERE id = ?').run(sentAt, r.id)
        touched.add(r.conversationId)
        fixed++
      }
      for (const convId of touched) refreshConversationPreview(convId)
    })()
    console.log(`[email] ${account.name}: ${rows.length} berichten bekeken, ${envelopes.size} gevonden, ${touched.size} gesprekken bijgewerkt`)
  }

  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(KEY, new Date().toISOString())
  console.log(`[email] Datums hersteld: ${fixed} berichten`)
}

/**
 * One-time repair: website-form mail stored before Reply-To was honoured all sits in
 * one conversation under the site address. Look each message up in its mailbox, read
 * Reply-To and move it to a conversation for that customer. Runs until it succeeds
 * for every enabled account, then never again.
 */
async function splitFormConversations() {
  const db = getDb()
  const KEY = 'email_form_split_v1'
  if (db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY)) return

  const ourAddresses = new Set(getEmailAccounts().flatMap(a => [a.imap_user.toLowerCase(), a.smtp_user.toLowerCase()]))
  let moved = 0

  for (const account of getEnabledEmailAccounts()) {
    const candidates = inboundEmailsOf(account.id)
    if (candidates.length === 0) continue
    const envelopes = await lookupEnvelopes(account, candidates.map(c => c.messageId))

    const plan = planFormSplit(candidates, envelopes, ourAddresses)
    console.log(`[email] ${account.name}: ${candidates.length} berichten bekeken, ${envelopes.size} gevonden in mailbox, ${plan.length} te verplaatsen`)
    if (plan.length === 0) continue

    const touched = new Set<number>()
    db.transaction(() => {
      for (const p of plan) {
        const from = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(p.messageRowId) as { conversation_id: number }
        let target = db.prepare('SELECT id FROM conversations WHERE customer_email = ?').get(p.address) as { id: number } | undefined
        if (!target) {
          const r = db.prepare('INSERT INTO conversations (customer_email, customer_name, unread_count) VALUES (?, ?, 0)').run(p.address, p.name || null)
          target = { id: Number(r.lastInsertRowid) }
        }
        db.prepare('UPDATE messages SET conversation_id = ? WHERE id = ?').run(target.id, p.messageRowId)
        touched.add(from.conversation_id)
        touched.add(target.id)
        moved++
      }
      // Recompute list preview and ordering from the messages each conversation now holds
      for (const convId of touched) {
        if (!refreshConversationPreview(convId)) {
          db.prepare('UPDATE conversations SET last_message = NULL, unread_count = 0, is_archived = 1 WHERE id = ?').run(convId)
        }
      }
    })()
    log('info', 'systeem', `Formulier-mails gesplitst (${account.name})`, { moved: plan.length, conversations: touched.size })
  }

  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(KEY, new Date().toISOString())
  console.log(`[email] Formulier-gesprekken gesplitst: ${moved} berichten verplaatst`)
}

/**
 * One-time repair: recent inbound mail whose text was made with link targets in it
 * ("x [mailto:x]", tracking URLs). Rebuild the text from the stored HTML and
 * translate again, so the Dutch translation is clean and keeps its line breaks.
 */
async function rebuildRecentEmailText() {
  const db = getDb()
  const KEY = 'email_text_rebuilt_v1'
  if (db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY)) return
  const rows = db.prepare(`
    SELECT id, conversation_id, content, language, email_html FROM messages
    WHERE channel = 'email' AND direction = 'inbound' AND email_html IS NOT NULL AND sent_at >= datetime('now', '-30 days')
    ORDER BY id DESC LIMIT 200
  `).all() as Array<{ id: number; conversation_id: number; content: string; language: string | null; email_html: string }>
  let rebuilt = 0
  for (const r of rows) {
    let text = stripQuotedText(htmlToPlainText(r.email_html))
    if (!text) continue
    if (text.length > 5000) text = text.slice(0, 5000) + '\n...(ingekort)'
    if (text === r.content) continue
    let dutch = text
    try {
      dutch = await translateToDutch(text, r.language || 'en', r.conversation_id)
    } catch (e) {
      console.error(`[email] Hervertalen mislukt voor bericht ${r.id}:`, e instanceof Error ? e.message : String(e))
      continue
    }
    db.prepare('UPDATE messages SET content = ?, content_dutch = ? WHERE id = ?').run(text, dutch, r.id)
    rebuilt++
  }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(KEY, new Date().toISOString())
  console.log(`[email] Tekst opnieuw opgebouwd en vertaald: ${rebuilt} van ${rows.length} recente emails`)
}

// One-time cleanup: strip quoted history from stored email HTML (v2: also Outlook's
// "From: … Date: … Subject:" reply header, as Outlook for Mac and desktop write it)
function stripQuotesFromStoredEmails() {
  const db = getDb()
  const KEY = 'email_quotes_stripped_v2'
  if (db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY)) return
  const rows = db.prepare(`SELECT id, email_html FROM messages WHERE channel = 'email' AND direction = 'inbound' AND email_html IS NOT NULL`).all() as Array<{ id: number; email_html: string }>
  const update = db.prepare('UPDATE messages SET email_html = ? WHERE id = ?')
  let changed = 0
  db.transaction(() => {
    for (const row of rows) {
      const stripped = stripQuotedHtml(row.email_html)
      if (stripped !== row.email_html) { update.run(stripped, row.id); changed++ }
    }
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(KEY, new Date().toISOString())
  })()
  console.log(`[email] Citaten verwijderd uit ${changed} van ${rows.length} opgeslagen emails`)
}
// Order errors are checked against WooCommerce at most every 30 minutes
let lastOrderErrorSweep = 0
let orderErrorSweepRunning = false
const ORDER_ERROR_SWEEP_MS = 30 * 60 * 1000
// Returns from the fulfilment portal (Bee Hive) every 15 minutes
let lastReturnsPoll = 0
let returnsPollRunning = false
const RETURNS_POLL_MS = 15 * 60 * 1000

export function startEmailPolling() {
  if (poll.active) return
  poll.active = true
  try { stripQuotesFromStoredEmails() } catch (e) { console.error('[email] Citaten opschonen mislukt:', e) }
  splitFormConversations()
    .catch(e => console.error('[email] Formulier-gesprekken splitsen mislukt:', e))
    .then(() => fixStoredEmailDates())
    .catch(e => console.error('[email] Datums herstellen mislukt:', e))
    .then(() => rebuildRecentEmailText())
    .catch(e => console.error('[email] Tekst opnieuw opbouwen mislukt:', e))
  pollEmails().catch(e => console.error('[email-poll] Startup error:', e))
}

export function stopEmailPolling() {
  poll.active = false
  if (poll.timer) {
    clearTimeout(poll.timer)
    poll.timer = null
  }
}

/** Polls now, then again a minute after it finished. */
async function pollEmails() {
  if (!poll.active) return
  if (poll.timer) { clearTimeout(poll.timer); poll.timer = null }
  await (poll.running ??= pollAllAccounts().finally(() => { poll.running = null; poll.lastEnd = Date.now() }))
  // Always reschedule (once: a refresh and the regular poll may both get here)
  if (poll.active && !poll.timer) {
    poll.timer = setTimeout(pollEmails, 60000)
  }
}

/**
 * Pull to refresh: fetch new mail now instead of waiting for the next poll. Joins a poll
 * that is running; right after one finished there is nothing new to fetch yet.
 */
export async function pollEmailsNow(): Promise<void> {
  if (!poll.active) return
  if (!poll.running && Date.now() - poll.lastEnd < 5000) return
  await pollEmails()
}

async function pollAllAccounts() {
  try {
    const accounts = getEnabledEmailAccounts()
    console.log(`[email-poll] Polling ${accounts.length} account(s)...`)
    for (const account of accounts) {
      try {
        // Timeout after 2 minutes to prevent hanging
        await Promise.race([
          fetchNewEmails(account),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout na 2 minuten')), 120000)),
        ])
        console.log(`[email-poll] ${account.name}: OK`)
      } catch (e) {
        console.error(`[email-poll] Fout bij ${account.name}:`, e instanceof Error ? e.message : String(e))
        log('error', 'systeem', `Email polling fout (${account.name})`, { error: e instanceof Error ? e.message : String(e), accountId: account.id })
      }
      // The fulfilment centre's error mails, in their own label (read-only)
      if (account.order_error_mailbox?.trim()) {
        try {
          await Promise.race([
            fetchOrderErrors(account),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout na 2 minuten')), 120000)),
          ])
        } catch (e) {
          console.error(`[email-poll] Orderfouten ${account.name}:`, e instanceof Error ? e.message : String(e))
          log('error', 'systeem', `Orderfouten ophalen mislukt (${account.name})`, { error: e instanceof Error ? e.message : String(e), accountId: account.id })
        }
      }
    }
    // In the background: one WooCommerce call per open item must not hold up the next mail poll
    if (!orderErrorSweepRunning && Date.now() - lastOrderErrorSweep >= ORDER_ERROR_SWEEP_MS) {
      lastOrderErrorSweep = Date.now()
      orderErrorSweepRunning = true
      sweepOrderErrors()
        .catch(e => log('error', 'systeem', 'Orderfouten afronden mislukt', { error: e instanceof Error ? e.message : String(e) }))
        .finally(() => { orderErrorSweepRunning = false })
    }
    // In the background too: Bee Hive being slow or down must not hold up mail
    if (!returnsPollRunning && Date.now() - lastReturnsPoll >= RETURNS_POLL_MS && beeConfigured()) {
      lastReturnsPoll = Date.now()
      returnsPollRunning = true
      Promise.race([
        pollReturns(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout na 2 minuten')), 120000)),
      ])
        .catch(e => console.error('[returns] Ophalen mislukt:', e instanceof Error ? e.message : String(e)))
        .finally(() => { returnsPollRunning = false })
    }
  } catch (e) {
    console.error('[email-poll] Polling fout:', e instanceof Error ? e.message : String(e))
    log('error', 'systeem', 'Email polling fout', { error: e instanceof Error ? e.message : String(e) })
  }
}

async function fetchNewEmails(account: EmailAccount) {
  const { ImapFlow } = await import('imapflow')
  const { htmlToText } = await import('html-to-text')

  const client = new ImapFlow({
    host: account.imap_host,
    port: account.imap_port,
    secure: account.imap_port === 993,
    ...(account.imap_port !== 993 ? { doSTARTTLS: true } : {}),
    auth: { user: account.imap_user, pass: account.imap_password },
    logger: false,
    tls: { rejectUnauthorized: false },
  })

  type Fetched = { uid: number; envelope: Record<string, unknown>; source: Buffer; mailbox: string }
  const fetched: Fetched[] = []
  // Positions are stored after processing: a crash before then fetches the mail again
  // (duplicates are skipped by Message-ID)
  const savePositions: Array<() => void> = []

  // One message's full source, with a timeout so one stuck message cannot hang the poll
  const fetchSource = async (mailbox: string, uid: number): Promise<void> => {
    try {
      const msg = await Promise.race([
        client.fetchOne(String(uid), { envelope: true, source: true }, { uid: true }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Timeout bij ophalen uid=${uid}`)), 30000)),
      ])
      if (!msg || !msg.source) return
      console.log(`[email-poll] ${account.name} · ${mailbox}: uid=${uid} opgehaald (${(msg.source.length / 1024) | 0}KB)`)
      fetched.push({ uid, envelope: msg.envelope as unknown as Record<string, unknown>, source: msg.source, mailbox })
    } catch (e) {
      console.error(`[email-poll] ${account.name} · ${mailbox}: Overgeslagen uid=${uid}:`, e instanceof Error ? e.message : String(e))
    }
  }

  // A label: everything that arrives in it is customer service mail
  const collectFromLabel = async (mailbox: string) => {
    const lock = await client.getMailboxLock(mailbox)
    try {
      const state = readMailboxState(account.id, mailbox)
      const since = state?.since ?? dbNow() // a folder polled for the first time starts now
      // Which messages to take (UIDs only, no source download):
      // - unread mail that arrived after `since` (older unread mail stays untouched);
      // - every message added to the folder since the last poll, read or not. Mail dragged
      //   into the label (e.g. in Apple Mail) has usually been read already.
      const unseen: Array<{ uid: number; internalDate?: Date | string }> = []
      for await (const msg of client.fetch({ seen: false }, { uid: true, internalDate: true })) {
        unseen.push({ uid: msg.uid, internalDate: msg.internalDate })
      }
      const box = client.mailbox || null
      const uidValidity = String((box && box.uidValidity) ?? '')
      const plan = uidPlan({ lastUid: state?.last_uid ?? null, uidValidity: state?.uid_validity ?? null }, { uidValidity, uidNext: Number(box && box.uidNext) })
      let added: number[] = []
      if (plan.fetchAfter != null) {
        const range: number[] = []
        for await (const msg of client.fetch(`${plan.fetchAfter + 1}:*`, { uid: true }, { uid: true })) range.push(msg.uid)
        added = pickNewUids(range, plan.fetchAfter)
      }
      const uids = mergeUids(selectNewUids(unseen, since), added)
      console.log(`[email-poll] ${account.name} · ${mailbox}: ${unseen.length} ongelezen, ${added.length} nieuw in de map, ${uids.length} te verwerken`)
      const nextLastUid = plan.lastUid == null ? null : Math.max(plan.lastUid, ...added)
      savePositions.push(() => saveMailboxState(account.id, mailbox, nextLastUid, uidValidity, since))
      if (!uids.length) return
      // In the Logs, so it is clear where mail came from and why
      const unreadTaken = uids.filter(u => !added.includes(u)).length
      log('info', 'systeem', `${uids.length} mail(s) opgehaald uit ${mailbox}`, {
        account: account.name, mailbox, nieuwInDeMap: added.length, ongelezenSindsStart: unreadTaken, startVanDeMap: since,
      })

      // Mark them all as seen straight away to prevent reprocessing
      await client.messageFlagsAdd(uids.join(','), ['\\Seen'], { uid: true })
      for (const uid of uids) await fetchSource(mailbox, uid)
    } finally {
      lock.release()
    }
  }

  // The reply folder (usually the inbox): only new mail of a conversation the app already has,
  // e.g. a customer answering to another address of ours. Opened read-only: nothing there is
  // marked read or changed, so the rest of the inbox stays as it was.
  const collectReplies = async (mailbox: string) => {
    const lock = await client.getMailboxLock(mailbox, { readOnly: true })
    try {
      const state = readMailboxState(account.id, mailbox)
      const box = client.mailbox || null
      const uidValidity = String((box && box.uidValidity) ?? '')
      const plan = uidPlan({ lastUid: state?.last_uid ?? null, uidValidity: state?.uid_validity ?? null }, { uidValidity, uidNext: Number(box && box.uidNext) })
      const candidates: Array<{ uid: number; envelope: Record<string, unknown>; references: string }> = []
      if (plan.fetchAfter != null) {
        for await (const msg of client.fetch(`${plan.fetchAfter + 1}:*`, { uid: true, envelope: true, headers: ['references'] }, { uid: true })) {
          if (msg.uid <= plan.fetchAfter) continue // n:* always returns the newest message
          candidates.push({ uid: msg.uid, envelope: msg.envelope as unknown as Record<string, unknown>, references: msg.headers ? msg.headers.toString() : '' })
        }
      }
      const nextLastUid = plan.lastUid == null ? null : Math.max(plan.lastUid, ...candidates.map(c => c.uid))
      savePositions.push(() => saveMailboxState(account.id, mailbox, nextLastUid, uidValidity, state?.since ?? dbNow()))
      const ours = ourEmailAddresses()
      const replies = candidates.filter(c => belongsToConversation(c.envelope, c.references, ours))
      console.log(`[email-poll] ${account.name} · ${mailbox} (antwoorden): ${candidates.length} nieuw, ${replies.length} van een bekend gesprek`)
      if (replies.length) {
        log('info', 'systeem', `${replies.length} antwoord(en) van klanten opgehaald uit ${mailbox}`, { account: account.name, mailbox, nieuwInDeMap: candidates.length })
      }
      for (const r of replies) await fetchSource(mailbox, r.uid)
    } finally {
      lock.release()
    }
  }

  try {
    console.log(`[email-poll] ${account.name}: Verbinden met IMAP...`)
    await client.connect()
    const labels = parseMailboxes(account.imap_mailbox)
    // One folder that fails (e.g. a typo in its name) must not stop the others
    for (const mailbox of labels) {
      try {
        await collectFromLabel(mailbox)
      } catch (e) {
        log('error', 'systeem', `Map "${mailbox}" ophalen mislukt (${account.name})`, { error: e instanceof Error ? e.message : String(e) })
      }
    }
    const replyBox = account.reply_mailbox?.trim()
    if (replyBox && !labels.includes(replyBox)) {
      try {
        await collectReplies(replyBox)
      } catch (e) {
        log('error', 'systeem', `Antwoordmap "${replyBox}" ophalen mislukt (${account.name})`, { error: e instanceof Error ? e.message : String(e) })
      }
    }
    await client.logout()
    console.log(`[email-poll] ${account.name}: IMAP gesloten, ${fetched.length} berichten verwerken...`)

    // Process AFTER closing the IMAP connection
    for (const msg of fetched) {
      try {
        await processIncomingEmail(msg, htmlToText, account)
      } catch (e) {
        console.error(`[email-poll] Fout bij verwerken email uid=${msg.uid}:`, e instanceof Error ? e.message : String(e))
        log('error', 'systeem', 'Fout bij verwerken email', {
          error: e instanceof Error ? e.message : String(e),
          uid: msg.uid,
          account: account.name,
        })
      }
    }
    for (const save of savePositions) save()
  } catch (e) {
    log('error', 'systeem', `IMAP verbinding mislukt (${account.name})`, { error: e instanceof Error ? e.message : String(e) })
    try { await client.logout() } catch {}
  }
}

/** Now as SQLite stores it (UTC, 'YYYY-MM-DD HH:MM:SS'). */
function dbNow(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19)
}

function readMailboxState(accountId: number, mailbox: string) {
  return getDb().prepare('SELECT last_uid, uid_validity, since FROM email_mailbox_state WHERE account_id = ? AND mailbox = ?')
    .get(accountId, mailbox) as { last_uid: number | null; uid_validity: string | null; since: string | null } | undefined
}

function saveMailboxState(accountId: number, mailbox: string, lastUid: number | null, uidValidity: string, since: string) {
  getDb().prepare(`
    INSERT INTO email_mailbox_state (account_id, mailbox, last_uid, uid_validity, since) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(account_id, mailbox) DO UPDATE SET
      last_uid = COALESCE(excluded.last_uid, email_mailbox_state.last_uid),
      uid_validity = excluded.uid_validity,
      since = COALESCE(email_mailbox_state.since, excluded.since)
  `).run(accountId, mailbox, lastUid, uidValidity, since)
}

/** Every address of ours (all accounts): mail from them is not a customer's. */
function ourEmailAddresses(): Set<string> {
  return new Set(getEmailAccounts().flatMap(a => [a.imap_user.toLowerCase(), a.smtp_user.toLowerCase()]))
}

/**
 * A mail in the reply folder belongs to the app when it answers mail the app has (In-Reply-To
 * or References), or comes from a customer the app already has a conversation with.
 */
function belongsToConversation(envelope: Record<string, unknown>, references: string, ours: Set<string>): boolean {
  const env = envelope as { from?: Array<{ address?: string; name?: string }>; replyTo?: Array<{ address?: string; name?: string }>; inReplyTo?: string }
  if (isOwnMail(env, ours)) return false
  const db = getDb()
  const ids = referencedIds(env.inReplyTo, references).slice(0, 50)
  if (ids.length) {
    const hit = db.prepare(`SELECT 1 FROM messages WHERE email_message_id IN (${ids.map(() => '?').join(',')}) LIMIT 1`).get(...ids)
    if (hit) return true
  }
  const customer = resolveCustomer(env, ours).address
  return !!customer && !!db.prepare('SELECT 1 FROM conversations WHERE customer_email = ? LIMIT 1').get(customer)
}

async function processIncomingEmail(
  msg: { uid: number; envelope?: Record<string, unknown>; source: Buffer; mailbox?: string },
  htmlToText: (html: string, options?: Record<string, unknown>) => string,
  account: EmailAccount
) {
  const envelope = msg.envelope || {} as Record<string, unknown>
  const fromList = (envelope.from || []) as Array<{ address?: string; name?: string }>
  const fromAddr = fromList[0]?.address?.toLowerCase() || ''
  const subject = (envelope.subject as string) || '(geen onderwerp)'
  const messageId = (envelope.messageId as string) || ''
  const inReplyTo = (envelope.inReplyTo as string) || ''

  // Extract CC addresses
  const ccList = (envelope.cc || []) as Array<{ address?: string; name?: string }>
  const emailCc = ccList.length > 0
    ? JSON.stringify(ccList.map(c => ({ address: c.address || '', name: c.name || '' })))
    : null

  console.log(`[email-poll] Verwerken uid=${msg.uid} van ${fromAddr}: ${subject}`)

  // Skip duplicates (already processed in a previous poll)
  if (messageId) {
    const db = getDb()
    const existing = db.prepare('SELECT id FROM messages WHERE email_message_id = ? LIMIT 1').get(messageId) as { id: number } | undefined
    if (existing) {
      console.log(`[email-poll] Overgeslagen: duplicaat message-id ${messageId}`)
      return
    }
  }

  // Skip mail we sent ourselves (any of our accounts). Website-form mail can come from our own
  // address too, with the customer in Reply-To: that one is the customer's.
  const ourAddresses = ourEmailAddresses()
  const env = envelope as { from?: Array<{ address?: string; name?: string }>; replyTo?: Array<{ address?: string; name?: string }> }
  if (isOwnMail(env, ourAddresses)) {
    console.log(`[email-poll] Overgeslagen: eigen adres ${fromAddr}`)
    return
  }

  // Website-form mail comes from the site address with the customer in Reply-To
  const customer = resolveCustomer(env, ourAddresses)
  const customerAddr = customer.address
  let customerName = customer.name
  if (customerAddr !== fromAddr) console.log(`[email-poll] Klant via Reply-To: ${customerAddr} (afzender ${fromAddr})`)

  // Parse body from raw source
  const { simpleParser } = await import('mailparser')
  const parsed = await simpleParser(msg.source)

  // Sanitize and store HTML (limit to 100KB to avoid huge newsletters)
  let emailHtml: string | null = null
  if (parsed.html && typeof parsed.html === 'string' && parsed.html.length < 100_000) {
    emailHtml = await sanitizeEmailHtml(stripQuotedHtml(parsed.html))
  }

  // Extract plain text for storage and translation
  // Prefer the HTML (quotes stripped, link targets and tracking images dropped): a
  // sender's own text part often lists every link as "text [url]"
  let body = typeof parsed.html === 'string' && parsed.html ? htmlToPlainText(stripQuotedHtml(parsed.html)) : ''
  if (!body) body = parsed.text || ''
  if (!body) body = '(leeg bericht)'

  // Strip inline base64 data from plain text
  body = body.replace(/\[data:[^\]]{20,}\]/g, '[afbeelding]')
  body = body.replace(/data:[a-zA-Z/]+;base64,[A-Za-z0-9+/=]{20,}/g, '[afbeelding]')

  body = stripQuotedText(body)
  // Limit body size for translation
  if (body.length > 5000) body = body.slice(0, 5000) + '\n...(ingekort)'

  // A form mail names the customer only in its text ("Return request received from …")
  if (!customerName && customerAddr !== fromAddr) customerName = formCustomerName(subject, body)

  // Extract and save attachments
  const attachmentsMeta: Array<{ id: string; filename: string; size: number; contentType: string; allowed: boolean }> = []
  const attachmentsDir = path.join(path.dirname(process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'cs-assistant.db')), 'attachments')
  if (!fs.existsSync(attachmentsDir)) fs.mkdirSync(attachmentsDir, { recursive: true })

  for (const att of (parsed.attachments || [])) {
    const allowed = ALLOWED_ATTACHMENT_TYPES.has(att.contentType || '')
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    const meta = {
      id,
      filename: att.filename || 'unnamed',
      size: att.size || 0,
      contentType: att.contentType || 'application/octet-stream',
      allowed,
    }

    // Save allowed attachments to disk
    if (allowed && att.content) {
      try {
        fs.writeFileSync(path.join(attachmentsDir, id), att.content)
      } catch (e) {
        console.error(`[email-poll] Bijlage opslaan mislukt: ${meta.filename}`, e instanceof Error ? e.message : String(e))
      }
    }

    attachmentsMeta.push(meta)
  }
  const emailAttachments = attachmentsMeta.length > 0 ? JSON.stringify(attachmentsMeta) : null

  const db = getDb()

  // Try to find existing conversation
  let convId: number | null = null

  // 1. Check by In-Reply-To header
  if (inReplyTo) {
    const existing = db.prepare(
      'SELECT conversation_id FROM messages WHERE email_message_id = ? LIMIT 1'
    ).get(inReplyTo) as { conversation_id: number } | undefined
    if (existing) convId = existing.conversation_id
  }

  // 2. Check by customer_email
  if (!convId) {
    const existingConv = db.prepare(
      'SELECT id FROM conversations WHERE customer_email = ?'
    ).get(customerAddr) as { id: number } | undefined
    if (existingConv) convId = existingConv.id
  }

  // 3. Create new conversation
  if (!convId) {
    const result = db.prepare(`
      INSERT INTO conversations (customer_email, customer_name, updated_at, last_message, unread_count)
      VALUES (?, ?, CURRENT_TIMESTAMP, ?, 1)
    `).run(customerAddr, customerName || null, body.slice(0, 100))
    convId = result.lastInsertRowid as number

    log('info', 'bericht', `Nieuwe email-conversatie aangemaakt via ${account.name}`, { from: customerAddr, name: customerName, mailbox: msg.mailbox, date: parsed.date?.toISOString() }, convId)
  } else {
    db.prepare(`
      UPDATE conversations SET
        updated_at = CURRENT_TIMESTAMP,
        last_message = ?,
        unread_count = unread_count + 1,
        is_archived = 0
      WHERE id = ?
    `).run(body.slice(0, 100), convId)

    if (customerName) {
      db.prepare(`
        UPDATE conversations SET customer_name = ? WHERE id = ? AND customer_name IS NULL
      `).run(customerName, convId)
    }
  }

  // Detect language and translate. Short replies ("Thanks") keep the conversation's
  // language, and a language set by hand is never overwritten.
  const convLang = db.prepare('SELECT detected_language, language_manual FROM conversations WHERE id = ?').get(convId) as { detected_language: string | null; language_manual: number }
  const priorInbound = db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND direction = 'inbound'`).get(convId) as { n: number }
  let language = convLang.detected_language || 'en'
  let dutchContent = body
  try {
    if (shouldDetectLanguage({ current: convLang.detected_language, manual: !!convLang.language_manual, known: priorInbound.n > 0, text: body })) {
      language = await detectLanguage(body, convId)
      db.prepare('UPDATE conversations SET detected_language = ? WHERE id = ?').run(language, convId)
    }
    dutchContent = await translateToDutch(body, language, convId)
  } catch (e) {
    log('error', 'ai', 'Vertaling email mislukt', { error: e instanceof Error ? e.message : String(e), from: customerAddr }, convId)
  }

  // Save message with account reference
  db.prepare(`
    INSERT INTO messages (conversation_id, direction, content, content_dutch, language, status, channel, email_subject, email_message_id, email_in_reply_to, email_account_id, email_html, email_cc, email_attachments, sent_at)
    VALUES (?, 'inbound', ?, ?, ?, 'received', 'email', ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(convId, body, dutchContent, language, subject, messageId, inReplyTo || null, account.id, emailHtml, emailCc, emailAttachments, mailDateToDb(parsed.date || (envelope.date as Date | undefined)))

  try {
    const convRow = db.prepare('SELECT customer_name FROM conversations WHERE id = ?').get(convId) as { customer_name: string | null } | undefined
    const title = convRow?.customer_name || customerAddr
    await sendPushToAllDevices({
      title,
      body: dutchContent.slice(0, 140),
      url: `/?conversation=${convId}`,
      tag: `conv-${convId}`,
    })
  } catch (e) {
    log('error', 'push', 'Push verzenden na inbound email mislukt', { error: e instanceof Error ? e.message : String(e) }, convId ?? undefined)
  }

  log('info', 'bericht', `Email ontvangen via ${account.name} van ${customerAddr} (${language.toUpperCase()})`, { from: customerAddr, subject, account: account.name }, convId)

  tryAutoMerge(customerAddr, convId)
}

async function tryAutoMerge(email: string, emailConvId: number) {
  try {
    const { searchByEmail } = await import('./woocommerce')
    const orders = await searchByEmail(email)

    if (orders.length === 0) return

    const db = getDb()
    for (const order of orders) {
      const phone = order.billing.phone
      if (!phone) continue

      const phoneVariants = [
        phone.replace(/[\s\-()]/g, ''),
        `whatsapp:+${phone.replace(/[\s\-()+ ]/g, '')}`,
        `whatsapp:${phone.replace(/[\s\-()]/g, '')}`,
      ]

      for (const variant of phoneVariants) {
        const whatsappConv = db.prepare(
          'SELECT id FROM conversations WHERE customer_phone = ? AND id != ?'
        ).get(variant, emailConvId) as { id: number } | undefined

        if (whatsappConv) {
          mergeConversations(whatsappConv.id, emailConvId)
          log('info', 'systeem', `Auto-merge: email-conversatie ${emailConvId} samengevoegd met WhatsApp-conversatie ${whatsappConv.id}`, { email, phone: variant })
          return
        }
      }
    }
  } catch (e) {
    log('error', 'systeem', 'Auto-merge mislukt', { error: e instanceof Error ? e.message : String(e), email })
  }
}

export function mergeConversations(keepId: number, mergeId: number) {
  const db = getDb()

  const keep = db.prepare('SELECT * FROM conversations WHERE id = ?').get(keepId) as Record<string, unknown> | undefined
  const merge = db.prepare('SELECT * FROM conversations WHERE id = ?').get(mergeId) as Record<string, unknown> | undefined

  if (!keep || !merge) throw new Error('Conversatie niet gevonden')

  // Move messages and orders to the keep conversation
  db.prepare('UPDATE messages SET conversation_id = ? WHERE conversation_id = ?').run(keepId, mergeId)
  try { db.prepare('UPDATE customer_orders SET conversation_id = ? WHERE conversation_id = ?').run(keepId, mergeId) } catch {}
  // Order errors follow their customer into the kept conversation
  try { db.prepare('UPDATE order_errors SET conversation_id = ? WHERE conversation_id = ?').run(keepId, mergeId) } catch {}
  try { db.prepare('UPDATE returns SET conversation_id = ? WHERE conversation_id = ?').run(keepId, mergeId) } catch {}

  // Clear unique fields on merge conversation first to free them up
  db.prepare('UPDATE conversations SET customer_phone = NULL, customer_email = NULL WHERE id = ?').run(mergeId)

  // Fill in missing contact info on the keep conversation
  if (!keep.customer_email && merge.customer_email) {
    db.prepare('UPDATE conversations SET customer_email = ? WHERE id = ?').run(merge.customer_email, keepId)
  }
  if (!keep.customer_phone && merge.customer_phone) {
    db.prepare('UPDATE conversations SET customer_phone = ? WHERE id = ?').run(merge.customer_phone, keepId)
  }
  if (!keep.customer_name && merge.customer_name) {
    db.prepare('UPDATE conversations SET customer_name = ? WHERE id = ?').run(merge.customer_name, keepId)
  }

  db.prepare('UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(keepId)
  db.prepare('DELETE FROM conversations WHERE id = ?').run(mergeId)

  log('info', 'systeem', `Conversaties samengevoegd: ${mergeId} → ${keepId}`, { keepId, mergeId })
}
