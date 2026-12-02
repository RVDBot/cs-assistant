import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { hasSession, unauthorized } from '@/lib/session'
import { log } from '@/lib/logger'
import { getOrderById } from '@/lib/woocommerce'
import { getInvoicePdf } from '@/lib/invoices'
import { storeMedia } from '@/lib/media'
import { invoiceLine, invoiceFilename } from '@/lib/invoice-format'

// "Factuur toevoegen": the order's invoice pdf as a stored media item, plus a line for the reply box
export async function POST(req: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  if (!(await hasSession(req))) return unauthorized()
  const orderId = Number((await params).orderId)
  const { conversation_id } = await req.json().catch(() => ({})) as { conversation_id?: number }
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return NextResponse.json({ error: 'Ongeldige bestelling' }, { status: 400 })
  }

  const conv = conversation_id
    ? getDb().prepare('SELECT detected_language FROM conversations WHERE id = ?').get(conversation_id) as { detected_language: string } | undefined
    : undefined
  const language = conv?.detected_language || 'nl'

  try {
    const invoice = await getInvoicePdf(orderId)
    if (!invoice) {
      return NextResponse.json({ error: 'Nog geen factuur voor deze bestelling. Maak hem aan in WooCommerce.' }, { status: 404 })
    }
    const order = await getOrderById(orderId)
    const id = storeMedia(invoice.pdf, 'application/pdf')
    log('info', 'bericht', `Factuur ${invoice.number} klaargezet`, { orderId }, conversation_id)
    return NextResponse.json({
      media: { id, contentType: 'application/pdf', name: invoiceFilename(language, invoice.number) },
      text: invoiceLine(language, order?.number || String(orderId)),
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    log('error', 'bericht', 'Factuur ophalen mislukt', { orderId, error: message }, conversation_id)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
