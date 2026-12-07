// Fetches new return lines from Bee Hive and turns them into returns linked to the order and the
// customer's conversation. Read-only towards Bee Hive and WooCommerce.
import { getDb } from './db'
import { log } from './logger'
import { sendPushToAllDevices } from './push'
import { getOrderById } from './woocommerce'
import { fetchReturnDocs } from './bee'
import { parseReturnItem, returnFollowUp } from './returns'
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
  const touched = new Set<number>()
  for (const doc of docs) {
    const line = parseReturnItem(doc)
    if (!line) continue
    if (line.returnedAt > newest) newest = line.returnedAt
    if (line.wcOrderId == null) {
      log('info', 'systeem', 'Retour zonder webshopbestelling overgeslagen', { order: line.externalOrder, sku: line.sku })
      continue
    }
    const result = recordReturnLine(line)
    if (result) touched.add(result.returnId)
  }
  // New lines, plus open returns with work left: the order not fetched yet (WooCommerce slow or
  // down), or a recent one whose push or bump a stopped run never did
  for (const r of listOpenReturns()) {
    if (touched.has(r.id) || !r.order_data || (isRecent(r.returned_at, now) && (!r.pushed || !r.bumped))) touched.add(r.id)
  }
  for (const id of touched) {
    try {
      await processReturn(id, now)
    } catch (e) {
      log('error', 'systeem', 'Retour verwerken mislukt', { error: e instanceof Error ? e.message : String(e), returnId: id })
    }
  }
  if (newest && newest !== cursor) setCursor(newest)
}

function isRecent(returnedAt: string, now: Date): boolean {
  return now.getTime() - Date.parse(returnedAt) < PUSH_WINDOW_MS
}

/**
 * Links a return to its order and customer, then does what it still needs (see returnFollowUp): a
 * push, and bringing a conversation with messages to the top as unread (and back from the archive).
 * Each is stored once done, so a run that stopped halfway is finished by the next one.
 */
export async function processReturn(id: number, now: Date = new Date()): Promise<void> {
  const item = getReturn(id)
  if (!item) return
  let linkedNow = false
  if (!item.order_data || !item.conversation_id) {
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
        if (!item.conversation_id) {
          updateReturn(id, { conversation_id: ensureConversationForOrder(order) })
          linkedNow = true
        }
      }
    } catch (e) {
      log('error', 'systeem', 'Retour: koppelen aan bestelling of klant mislukt', { error: e instanceof Error ? e.message : String(e), returnId: id })
    }
  }

  const fresh = getReturn(id)!
  const hasMessages = conversationHasMessages(fresh.conversation_id)
  const { bump, push } = returnFollowUp({
    recent: isRecent(fresh.returned_at, now),
    pushed: !!fresh.pushed,
    bumped: !!fresh.bumped,
    linked: fresh.conversation_id != null,
    hasMessages,
  })
  if (bump) {
    getDb().prepare('UPDATE conversations SET updated_at = CURRENT_TIMESTAMP, unread_count = MAX(unread_count, 1), is_archived = 0 WHERE id = ?')
      .run(fresh.conversation_id)
    updateReturn(id, { bumped: 1 })
  }
  let pushResult: string | null = null
  if (push) {
    const lines = returnLines(id)
    const count = lines.reduce((s, l) => s + l.quantity, 0)
    try {
      const r = await sendPushToAllDevices({
        title: `Retour ${fresh.order_number || fresh.external_order}`,
        body: `${count} ${count === 1 ? 'artikel' : 'artikelen'} terug: ${fresh.reason}`,
        url: `/?return=${id}`,
        tag: `return-${id}`,
      })
      updateReturn(id, { pushed: 1 })
      pushResult = `${r.ok} van ${r.total} apparaten`
    } catch (e) {
      // Not stored as done: the next run tries again (within the two days a return counts as new)
      log('error', 'push', 'Push voor retour mislukt', { error: e instanceof Error ? e.message : String(e), returnId: id })
    }
  }
  // One line per return that got linked, bumped or pushed, so the logs show what happened
  if (linkedNow || bump || pushResult) {
    log('info', 'systeem', `Retour ${fresh.order_number || fresh.external_order} verwerkt`, {
      returnId: id,
      conversationId: fresh.conversation_id,
      gesprekMetBerichten: hasMessages,
      bovenaanGezet: bump,
      push: pushResult ?? 'niet verstuurd',
    })
  }
}
