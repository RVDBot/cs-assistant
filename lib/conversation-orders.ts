// The customer's orders for the AI: linked the same way as the "Bestellingen" button, with
// where each recent parcel is now. Shop or carrier trouble only means less context, never a
// failed draft.
import { NextRequest } from 'next/server'
import { getDb } from '@/lib/db'
import { log } from '@/lib/logger'
import { GET as findOrders } from '@/app/api/orders/route'
import { recentOrders, needsLiveStatus, ordersPromptContext, type PromptOrder } from '@/lib/order-context'
import { fetchParcelStatus } from '@/lib/tracking'
import type { ParcelStatus } from '@/lib/tracking-status'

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
      return o && o.number ? [{ ...o, items: o.items || [], tracking: o.tracking || [] }] : []
    } catch { return [] }
  })
}

/** The orders section for the AI's prompt. */
export async function gatherCustomerOrders(conversationId: number, customerEmail: string | null): Promise<string> {
  // Nothing linked yet: look the orders up. Already linked: fetch what changed (a tracking code added later)
  const hasLinked = linkedOrders(conversationId).length > 0
  const url = `http://localhost/api/orders?conversation_id=${conversationId}${hasLinked ? '&refresh=1' : ''}`
  await within(LINK_WAIT_MS, findOrders(new NextRequest(url)))

  const now = new Date()
  const orders = recentOrders(linkedOrders(conversationId), now)
  const parcels = orders.filter(o => needsLiveStatus(o, now)).flatMap(o => {
    // The carrier knows the parcel by the address it goes to
    const to = o.shipping.address_1 ? o.shipping : o.billing
    return o.tracking.map(t => ({
      number: t.tracking_number,
      lookup: fetchParcelStatus(
        { provider: t.tracking_provider, number: t.tracking_number },
        { postcode: to.postcode || '', country: to.country || 'NL' },
      ),
    }))
  })
  const results = await within(TRACKING_WAIT_MS, Promise.all(parcels.map(p => p.lookup)))
  const statuses: Record<string, ParcelStatus | null> = {}
  parcels.forEach((p, i) => { statuses[p.number] = results ? results[i] : null })
  if (parcels.length && !results) log('warn', 'systeem', 'Pakketstatus ophalen duurde te lang', { parcels: parcels.length }, conversationId)

  return ordersPromptContext(orders, statuses, customerEmail)
}
