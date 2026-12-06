// Reads the fulfilment centre's error mails from their own label (e.g. "Labels/Order Error"),
// read-only: no flags are set and nothing is moved. New errors become order-error items.
import { getDb, type EmailAccount } from './db'
import { log } from './logger'
import { sendPushToAllDevices } from './push'
import { uidPlan, pickNewUids, mailDateToDb } from './email-cutoff'
import { htmlToPlainText } from './email-quote'
import { getOrderById } from './woocommerce'
import { parseOrderErrorMail, orderErrorTitle, shouldResolve } from './order-error'
import { recordOrderErrorMail, getOrderError, updateOrderError, ensureConversationForOrder, listActiveOrderErrors } from './order-errors'
import { buildSuggestion } from './order-error-suggest'

/** SQLite's UTC timestamp format as ISO 8601, so the rules can compare times. */
function isoFromDb(dbTime: string): string {
  return dbTime.includes('T') ? dbTime : `${dbTime.replace(' ', 'T')}Z`
}

export async function fetchOrderErrors(account: EmailAccount): Promise<void> {
  const mailbox = account.order_error_mailbox.trim()
  if (!mailbox) return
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

  const mails: { uid: number; source: Buffer }[] = []
  let nextLastUid: number | null = null
  let uidValidity = ''
  await client.connect()
  try {
    const lock = await client.getMailboxLock(mailbox, { readOnly: true })
    try {
      const box = client.mailbox || null
      uidValidity = String(box ? box.uidValidity : '')
      const plan = uidPlan(
        { lastUid: account.order_error_last_uid, uidValidity: account.order_error_uid_validity },
        { uidValidity, uidNext: Number(box ? box.uidNext : 0) },
      )
      nextLastUid = plan.lastUid
      if (plan.fetchAfter != null) {
        const range: number[] = []
        for await (const msg of client.fetch(`${plan.fetchAfter + 1}:*`, { uid: true }, { uid: true })) range.push(msg.uid)
        for (const uid of pickNewUids(range, plan.fetchAfter)) {
          // A read-only lock: fetching the source does not mark the mail as read
          const m = await client.fetchOne(String(uid), { source: true }, { uid: true })
          if (m && m.source) mails.push({ uid, source: m.source })
        }
      }
    } finally {
      lock.release()
    }
  } finally {
    await client.logout().catch(() => {})
  }

  const { simpleParser } = await import('mailparser')
  for (const mail of mails) {
    try {
      const parsed = await simpleParser(mail.source)
      const text = typeof parsed.html === 'string' && parsed.html ? htmlToPlainText(parsed.html) : (parsed.text || '')
      const p = parseOrderErrorMail(parsed.subject || '', text)
      if (!p) {
        log('info', 'systeem', 'Mail in de orderfoutenmap overgeslagen (geen foutmelding)', { subject: parsed.subject, account: account.name })
        continue
      }
      const messageId = parsed.messageId || `${account.id}:${uidValidity}:${mail.uid}`
      const result = recordOrderErrorMail(p, messageId, isoFromDb(mailDateToDb(parsed.date)))
      if (result?.process) await processOrderError(result.id, result.push)
    } catch (e) {
      log('error', 'systeem', 'Orderfout-mail verwerken mislukt', { error: e instanceof Error ? e.message : String(e), uid: mail.uid, account: account.name })
    }
  }

  if (nextLastUid != null) {
    getDb().prepare('UPDATE email_accounts SET order_error_last_uid = ?, order_error_uid_validity = ? WHERE id = ?')
      .run(nextLastUid, uidValidity, account.id)
  }
}

/**
 * Links an item to its order and customer and (re)builds the fix proposal. A new item also gets a
 * push; a repeat that needs fresh data (first try failed, other SKU, back after a fix) does not.
 */
export async function processOrderError(id: number, push: boolean): Promise<void> {
  const item = getOrderError(id)
  if (!item) return
  try {
    const order = await getOrderById(item.wc_order_id)
    if (!order) {
      log('warn', 'systeem', 'Orderfout: bestelling niet opgehaald uit WooCommerce (volgende melding probeert opnieuw)', { wcOrderId: item.wc_order_id, orderErrorId: id })
    } else {
      const customerName = `${order.billing?.first_name || ''} ${order.billing?.last_name || ''}`.trim() || null
      updateOrderError(id, {
        order_data: order,
        order_number: order.number || item.order_number,
        customer_name: customerName,
        country: order.shipping?.country || order.billing?.country || null,
      })
      if (!item.conversation_id) updateOrderError(id, { conversation_id: ensureConversationForOrder(order) })
      try {
        const suggestion = await buildSuggestion(getOrderError(id)!, order)
        if (suggestion) updateOrderError(id, { suggestion })
      } catch (e) {
        log('error', 'ai', 'Orderfout: voorstel maken mislukt', { error: e instanceof Error ? e.message : String(e), orderErrorId: id })
      }
    }
  } catch (e) {
    log('error', 'systeem', 'Orderfout: koppelen aan bestelling of klant mislukt', { error: e instanceof Error ? e.message : String(e), orderErrorId: id })
  }
  if (!push) return

  const fresh = getOrderError(id)!
  let body = orderErrorTitle(fresh.kind, fresh.order_number)
  if (fresh.kind === 'address') body = 'Verkeerd adres'
  if (fresh.kind === 'stock' && fresh.suggestion?.type === 'stock' && fresh.suggestion.items[0]) {
    const first = fresh.suggestion.items[0]
    body = `Uitverkocht: ${first.name}${first.variant ? ` – ${first.variant}` : ''}`
  }
  try {
    await sendPushToAllDevices({ title: `Orderfout ${fresh.order_number}`, body, url: `/?orderError=${id}`, tag: `order-error-${id}` })
  } catch (e) {
    log('error', 'push', 'Push voor orderfout mislukt', { error: e instanceof Error ? e.message : String(e), orderErrorId: id })
  }
}

/** Closes items that went through (16 hours without a mail) or whose order is done. */
export async function sweepOrderErrors(now: Date = new Date()): Promise<void> {
  for (const item of listActiveOrderErrors()) {
    const order = await getOrderById(item.wc_order_id)
    if (shouldResolve(item, now, order ? order.status : null)) {
      updateOrderError(item.id, { status: 'resolved', resolved_at: now.toISOString() })
    }
  }
}
