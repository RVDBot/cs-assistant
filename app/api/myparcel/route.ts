import { NextRequest, NextResponse } from 'next/server'
import { createShipments, labelPdfPath } from '@/lib/myparcel'
import { addressFromOrder } from '@/lib/shipping'

// One label for an order's shipping address (the orders window). The PDF comes via our
// own route, which waits until MyParcel has it ready.
export async function POST(req: NextRequest) {
  const { shipping, order_number, package_type } = await req.json()
  if (!shipping) return NextResponse.json({ error: 'Verzendadres ontbreekt' }, { status: 400 })

  try {
    const [id] = await createShipments([{
      address: addressFromOrder(shipping),
      packageType: package_type,
      description: order_number ? `Bestelling ${order_number}` : undefined,
    }])
    return NextResponse.json({ success: true, shipment_id: id, label_url: labelPdfPath([id]) })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Label aanmaken mislukt' }, { status: 500 })
  }
}
