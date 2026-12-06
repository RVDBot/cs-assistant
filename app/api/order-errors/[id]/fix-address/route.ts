import { NextRequest, NextResponse } from 'next/server'
import { getOrderError, updateOrderError } from '@/lib/order-errors'
import { fullItem, shippingOf } from '@/lib/order-error-view'
import { updateOrderShipping, addOrderNote, getOrderById } from '@/lib/woocommerce'
import { log } from '@/lib/logger'
import { fixAddressErrorMessage, type ShippingFields } from '@/lib/order-error'

function line(a: ShippingFields): string {
  return [a.address_1, a.address_2, `${a.postcode} ${a.city}`.trim(), a.country].filter(s => s && s.trim()).join(', ')
}

/** The only place an order changes: the team pressed "Adres aanpassen" with this address. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  const item = Number.isInteger(id) && id > 0 ? getOrderError(id) : undefined
  if (!item) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
  if (item.kind !== 'address' || item.status !== 'open') {
    return NextResponse.json({ error: 'Dit adres kan nu niet worden aangepast' }, { status: 409 })
  }

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string).trim() : '')
  const fields: ShippingFields = {
    address_1: str('address_1'), address_2: str('address_2'), postcode: str('postcode'), city: str('city'), country: str('country').toUpperCase(),
  }
  if (!fields.address_1 || !fields.postcode || !fields.city || !/^[A-Z]{2}$/.test(fields.country)) {
    return NextResponse.json({ error: 'Vul straat en huisnummer, postcode, plaats en een landcode (bijv. DE) in' }, { status: 400 })
  }

  const before = shippingOf(item)
  try {
    await updateOrderShipping(item.wc_order_id, fields)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    log('error', 'systeem', 'Orderfout: adres aanpassen mislukt', { error: message, wcOrderId: item.wc_order_id })
    return NextResponse.json({ error: fixAddressErrorMessage(message) }, { status: 502 })
  }
  try {
    await addOrderNote(item.wc_order_id, `Verzendadres aangepast vanuit de CS-app i.v.m. fulfilment-fout: ${before ? line(before) : '?'} → ${line(fields)}.`)
  } catch (e) {
    log('warn', 'systeem', 'Orderfout: notitie bij de bestelling mislukt', { error: e instanceof Error ? e.message : String(e), wcOrderId: item.wc_order_id })
  }
  const order = await getOrderById(item.wc_order_id)
  const s = order?.shipping
  updateOrderError(id, {
    ...(order ? { order_data: order } : {}),
    status: 'fixed',
    fixed_address: s ? { address_1: s.address_1, address_2: s.address_2, postcode: s.postcode, city: s.city, country: s.country } : fields,
    fixed_at: new Date().toISOString(),
  })
  log('info', 'systeem', 'Orderfout: verzendadres aangepast', { wcOrderId: item.wc_order_id, address: line(fields) }, item.conversation_id ?? undefined)
  return NextResponse.json(fullItem(getOrderError(id)!))
}
