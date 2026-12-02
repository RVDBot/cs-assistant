import { storeFetch } from './woocommerce'
import { pickInvoice, pdfFromResponse, invoiceFetchError, type InvoiceSummary } from './invoice-format'

/**
 * The newest invoice of a WooCommerce order from Germanized Pro (StoreaBill REST API),
 * with its pdf. Null when the order has no invoice yet; throws a Dutch message otherwise.
 */
export async function getInvoicePdf(orderId: number): Promise<{ number: string; pdf: Buffer } | null> {
  const listRes = await storeFetch('sab/v1/invoices', { reference_id: String(orderId), per_page: '20' })
  if (!listRes.ok) throw new Error(invoiceFetchError(listRes.status))
  const list = await listRes.json() as InvoiceSummary[]
  const invoice = pickInvoice(Array.isArray(list) ? list : [])
  if (!invoice) return null

  const pdfRes = await storeFetch(`sab/v1/invoices/${invoice.id}/pdf`)
  if (!pdfRes.ok) throw new Error(invoiceFetchError(pdfRes.status))
  const pdf = pdfFromResponse(pdfRes.headers.get('content-type') || '', new Uint8Array(await pdfRes.arrayBuffer()))
  if (!pdf) throw new Error(`De winkel gaf geen pdf terug voor factuur ${invoice.number}.`)
  return { number: invoice.number, pdf: Buffer.from(pdf) }
}
