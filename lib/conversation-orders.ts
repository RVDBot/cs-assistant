// The customer's orders for the AI: linked the same way as the "Bestellingen" button, with
// where each recent parcel is now. Shop or carrier trouble only means less context, never a
// failed draft.
import { NextRequest } from 'next/server'
import { getDb } from '@/lib/db'
import { log } from '@/lib/logger'
import { GET as findOrders } from '@/app/api/orders/route'
import { recentOrders, needsLiveStatus, ordersPromptContext, normalizeTracking, type PromptOrder } from '@/lib/order-context'
import { fetchParcelStatus } from '@/lib/tracking'
import { carrierOf, type ParcelStatus } from '@/lib/tracking-status'
import { readTrackingPage } from '@/lib/linked-pages'

const LINK_WAIT_MS = 15000
const TRACKING_WAIT_MS = 10000

function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  return Promise.race([work.catch(() => null), new Promise<null>(resolve => setTimeout(() => resolve(null), ms))])
}

function linkedOrders(conversationId: number): PromptOrder[] {
  const rows = getDb()
    .prepare('SELECT order_data FROM customer_orders WHERE conversation_id = ? AND order_data IS NOT NULL')
    .all(conversationId) as { order_data: string }[]
  return rows.flatMap(r => {
    try {
      const o = JSON.parse(r.order_data) as PromptOrder
      return o && o.number ? [{ ...o, number: String(o.number), items: o.items || [], tracking: normalizeTracking(o.tracking) }] : []
    } catch { return [] }
  })
}

/**
 * The orders section for the AI's prompt; undefined when gathering failed (logged). What the AI got
 * goes into the logs with every draft, so a draft that missed an order can be explained.
 */
export async function gatherCustomerOrders(conversationId: number, customerEmail: string | null): Promise<string | undefined> {
  try {
    return await gather(conversationId, customerEmail)
  } catch (e) {
    log('error', 'ai', 'Bestellingen voor het AI-concept ophalen mislukt', { error: e instanceof Error ? e.message : String(e) }, conversationId)
    return undefined
  }
}

/**
 * The customer's orders, linked the same way as the "Bestellingen" button: looked up in the shop
 * when none are linked yet, refreshed when some are (a tracking code added later).
 */
export async function customerOrders(conversationId: number): Promise<PromptOrder[]> {
  const hasLinked = linkedOrders(conversationId).length > 0
  const url = `http://localhost/api/orders?conversation_id=${conversationId}${hasLinked ? '&refresh=1' : ''}`
  await within(LINK_WAIT_MS, findOrders(new NextRequest(url)))
  return linkedOrders(conversationId)
}

async function gather(conversationId: number, customerEmail: string | null): Promise<string> {
  const hasLinked = linkedOrders(conversationId).length > 0
  const now = new Date()
  const orders = recentOrders(await customerOrders(conversationId), now)
  // PostNL and DHL are read directly; for other carriers the tracking page itself, when it shows
  // the status without a browser (Colis Privé does)
  const parcels = orders.filter(o => needsLiveStatus(o, now)).flatMap(o => {
    // The carrier knows the parcel by the address it goes to
    const to = o.shipping.address_1 ? o.shipping : o.billing
    return o.tracking.map(t => {
      const direct = !!carrierOf(t.tracking_provider, t.tracking_number)
      return {
        number: t.tracking_number,
        direct,
        lookup: direct
          ? fetchParcelStatus({ provider: t.tracking_provider, number: t.tracking_number }, { postcode: to.postcode || '', country: to.country || 'NL' })
          : readTrackingPage(t.tracking_link),
      }
    })
  })
  const results = await within(TRACKING_WAIT_MS, Promise.all(parcels.map(p => p.lookup as Promise<ParcelStatus | string | null>)))
  const statuses: Record<string, ParcelStatus | null> = {}
  const pages: Record<string, string | null> = {}
  parcels.forEach((p, i) => {
    const result = results ? results[i] : null
    if (p.direct) statuses[p.number] = (result as ParcelStatus | null)
    else pages[p.number] = typeof result === 'string' ? result : null
  })
  if (parcels.length && !results) log('warn', 'systeem', 'Pakketstatus ophalen duurde te lang', { parcels: parcels.length }, conversationId)

  log('info', 'ai', orders.length
    ? `AI-concept kreeg ${orders.length} bestelling(en) mee: ${orders.map(o => o.number).join(', ')}`
    : 'AI-concept: geen bestelling gevonden bij deze klant', {
    parcels: parcels.map(p => ({
      code: p.number,
      read: p.direct ? (statuses[p.number] ? 'status van vervoerder' : 'status onbekend') : (pages[p.number] ? 'volgpagina gelezen' : 'volgpagina niet leesbaar'),
    })),
    linkedBefore: hasLinked,
  }, conversationId)
  return ordersPromptContext(orders, statuses, customerEmail, pages)
}
