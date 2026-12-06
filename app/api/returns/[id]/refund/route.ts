import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { getReturn, returnLines, updateReturn } from '@/lib/returns-store'
import { fullItem } from '@/lib/return-view'
import { createRefund, getOrderById, getOrderRefunds } from '@/lib/woocommerce'
import { log } from '@/lib/logger'
import {
  planRefund, refundTotal, refundRequest, refundErrorMessage, refundUncertain, overOpen, refundedByLine, refundConflicts,
  claimRefundIn, finishRefundIn,
} from '@/lib/returns'

/**
 * The only place money moves: the team confirmed "Terugbetalen € X" for these lines. The amount
 * is worked out again from the fresh order; it must match what the team saw.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  const item = Number.isInteger(id) && id > 0 ? getReturn(id) : undefined
  if (!item) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })

  const body = await req.json().catch(() => ({})) as { lineIds?: unknown; shipping?: unknown; amount?: unknown; refunded?: unknown }
  const lineIds = Array.isArray(body.lineIds) ? body.lineIds.filter((n): n is number => Number.isInteger(n)) : null
  if (!lineIds || typeof body.shipping !== 'boolean' || typeof body.amount !== 'number' || !(body.amount > 0) || typeof body.refunded !== 'number') {
    return NextResponse.json({ error: 'Ongeldige terugbetaling' }, { status: 400 })
  }
  const selection = { lineIds, shipping: body.shipping }

  const db = getDb()
  if (!claimRefundIn(db, id)) {
    return NextResponse.json({ error: 'Deze retour wordt al terugbetaald of is al afgehandeld' }, { status: 409 })
  }

  const order = await getOrderById(item.wc_order_id)
  if (!order) {
    finishRefundIn(db, id, null)
    return NextResponse.json({ error: 'De bestelling kon niet worden opgehaald uit WooCommerce. Er is niets terugbetaald.' }, { status: 502 })
  }
  updateReturn(id, { order_data: order })
  const plan = planRefund(order, returnLines(id).map(l => ({ sku: l.sku, quantity: l.quantity })))
  const total = refundTotal(plan, selection)
  if (total <= 0) {
    finishRefundIn(db, id, null)
    return NextResponse.json({ error: 'Kies minstens één artikel met een prijs (of de verzendkosten)' }, { status: 400 })
  }
  // Refunded meanwhile (in WordPress, or a refund whose answer never came): look again first
  if (Math.abs(plan.refunded - body.refunded) > 0.01) {
    finishRefundIn(db, id, null)
    return NextResponse.json({ error: `Er is intussen € ${plan.refunded.toFixed(2)} terugbetaald op deze bestelling. Controleer het opnieuw. Er is niets terugbetaald.`, item: fullItem(getReturn(id)!) }, { status: 409 })
  }
  if (Math.abs(total - body.amount) > 0.01) {
    finishRefundIn(db, id, null)
    return NextResponse.json({ error: `Het bedrag is veranderd (nu € ${total.toFixed(2)}): controleer het opnieuw. Er is niets terugbetaald.`, item: fullItem(getReturn(id)!) }, { status: 409 })
  }
  if (overOpen(plan, selection)) {
    finishRefundIn(db, id, null)
    return NextResponse.json({ error: `Dat is meer dan nog openstaat op de bestelling (€ ${plan.maxRefundable.toFixed(2)}). Er is niets terugbetaald.` }, { status: 409 })
  }
  if (plan.refunded > 0) {
    // Per line: never pay back a line (or the shipping) twice
    let refunded: Map<number, number>
    try {
      refunded = refundedByLine(await getOrderRefunds(order.id))
    } catch {
      finishRefundIn(db, id, null)
      return NextResponse.json({ error: 'De eerdere terugbetalingen konden niet worden opgehaald uit WooCommerce. Er is niets terugbetaald.' }, { status: 502 })
    }
    const conflicts = refundConflicts(plan, selection, refunded)
    if (conflicts.length) {
      finishRefundIn(db, id, null)
      return NextResponse.json({ error: `Al terugbetaald: ${conflicts.join(', ')}. Er is niets terugbetaald.`, item: fullItem(getReturn(id)!) }, { status: 409 })
    }
  }

  try {
    const refund = await createRefund(order.id, refundRequest(plan, selection, `Retour ontvangen bij Bee (${item.reason})`))
    finishRefundIn(db, id, { id: refund.id, amount: Number(refund.amount) || total, at: new Date().toISOString() })
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e)
    const message = refundErrorMessage(raw)
    log('error', 'systeem', 'Retour: terugbetalen mislukt', { error: raw, wcOrderId: order.id, amount: total }, item.conversation_id ?? undefined)
    // No (real) answer: the refund may have gone through. The lock stays (10 minutes) so nobody
    // pays twice; after that the refunded amount on the order shows whether it went through
    if (!refundUncertain(raw)) finishRefundIn(db, id, null)
    return NextResponse.json({ error: message }, { status: 502 })
  }
  log('info', 'systeem', 'Retour: terugbetaald', { wcOrderId: order.id, amount: total }, item.conversation_id ?? undefined)
  const fresh = await getOrderById(order.id)
  if (fresh) updateReturn(id, { order_data: fresh })
  return NextResponse.json(fullItem(getReturn(id)!))
}
