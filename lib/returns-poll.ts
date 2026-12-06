// Fetches new return lines from Bee Hive and turns them into returns linked to the order and the
// customer's conversation. Read-only towards Bee Hive and WooCommerce.
import { getDb } from './db'
import { log } from './logger'
import { sendPushToAllDevices } from './push'
import { getOrderById } from './woocommerce'
import { fetchReturnDocs } from './bee'
import { parseReturnItem, linkFollowUp } from './returns'
import { recordReturnLine, getReturn, updateReturn, returnLines, conversationHasMessages, listOpenReturns } from './returns-store'
import { ensureConversationForOrder } from './order-errors'

const CURSOR_KEY = 'bee_returns_cursor'
// The first run looks back this far, so recent returns show up straight away
const FIRST_RUN_DAYS = 45
// Each run looks back from the newest line seen, in case Bee stores a line late
const OVERLAP_MS = 2 * 86400000
// Only lines this recent get a push (not the first run's older ones)
const PUSH_WINDOW_MS = 2 * 86400000

let failedRuns = 0

function getCursor(): string | null {
  return (getDb().prepare('SELECT value FROM settings WHERE key = ?').get(CURSOR_KEY) as { value: string } | undefined)?.value || null
}

function setCursor(iso: string) {
  getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(CURSOR_KEY, iso)
}

export async function pollReturns(now: Date = new Date()): Promise<void> {
  const cursor = getCursor()
  const since = cursor ? new Date(Date.parse(cursor) - OVERLAP_MS) : new Date(now.getTime() - FIRST_RUN_DAYS * 86400000)
  let docs
  try {
    docs = await fetchReturnDocs(since)
    failedRuns = 0
  } catch (e) {
    failedRuns++
    // One log line after three failed runs in a row (45 minutes), not one per run
    if (failedRuns === 3) log('error', 'systeem', 'Bee Hive: retouren ophalen mislukt', { error: e instanceof Error ? e.message : String(e) })
    throw e
  }

  let newest = cursor || ''
  const touched = new Map<number, { created: boolean; recent: boolean }>()
  for (const doc of docs) {
    const line = parseReturnItem(doc)
    if (!line) continue
    if (line.returnedAt > newest) newest = line.returnedAt
    if (line.wcOrderId == null) {
      log('info', 'systeem', 'Retour zonder webshopbestelling overgeslagen', { order: line.externalOrder, sku: line.sku })
      continue
    }
    const result = recordReturnLine(line)
    if (!result) continue
    const prev = touched.get(result.returnId)
    touched.set(result.returnId, {
      created: (prev?.created ?? false) || result.created,
      recent: (prev?.recent ?? false) || now.getTime() - Date.parse(line.returnedAt) < PUSH_WINDOW_MS,
    })
  }
  for (const [id, t] of touched) await processReturn(id, t.created, t.recent)
  // An earlier try to fetch the order failed (WooCommerce slow or down): try again
  for (const r of listOpenReturns()) {
    if (!r.order_data && !touched.has(r.id)) await processReturn(r.id, false, now.getTime() - Date.parse(r.returned_at) < PUSH_WINDOW_MS)
  }
  if (newest && newest !== cursor) setCursor(newest)
}

/**
 * Links a return to its order and customer. A recent return that is new, or only now got its
 * conversation, brings a conversation with messages to the top as unread (and back from the
 * archive) and sends a push (see linkFollowUp).
 */
export async function processReturn(id: number, created: boolean, recent: boolean): Promise<void> {
  const item = getReturn(id)
  if (!item) return
  try {
    const order = await getOrderById(item.wc_order_id)
    if (!order) {
      log('warn', 'systeem', 'Retour: bestelling niet gevonden in WooCommerce', { wcOrderId: item.wc_order_id, returnId: id })
    } else {
      updateReturn(id, {
        order_data: order,
        order_number: order.number,
        customer_name: `${order.billing?.first_name || ''} ${order.billing?.last_name || ''}`.trim() || null,
        country: order.shipping?.country || order.billing?.country || null,
      })
      if (!item.conversation_id) updateReturn(id, { conversation_id: ensureConversationForOrder(order) })
    }
  } catch (e) {
    log('error', 'systeem', 'Retour: koppelen aan bestelling of klant mislukt', { error: e instanceof Error ? e.message : String(e), returnId: id })
  }

  const fresh = getReturn(id)!
  const { bump, push } = linkFollowUp({ created, wasLinked: item.conversation_id != null, nowLinked: fresh.conversation_id != null, recent })
  if (bump && conversationHasMessages(fresh.conversation_id)) {
    getDb().prepare('UPDATE conversations SET updated_at = CURRENT_TIMESTAMP, unread_count = MAX(unread_count, 1), is_archived = 0 WHERE id = ?')
      .run(fresh.conversation_id)
  }
  if (!push) return
  const lines = returnLines(id)
  const count = lines.reduce((s, l) => s + l.quantity, 0)
  try {
    await sendPushToAllDevices({
      title: `Retour ${fresh.order_number || fresh.external_order}`,
      body: `${count} ${count === 1 ? 'artikel' : 'artikelen'} terug: ${fresh.reason}`,
      url: `/?return=${id}`,
      tag: `return-${id}`,
    })
  } catch (e) {
    log('error', 'push', 'Push voor retour mislukt', { error: e instanceof Error ? e.message : String(e), returnId: id })
  }
}
