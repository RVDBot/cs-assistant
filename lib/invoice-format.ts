// Formatting around Germanized Pro invoices: which invoice to send, reading the pdf out of
// the store's answer, and the line and file name in the customer's language. Without
// imports, so tests/ can load this file directly with `node --test`.

export interface InvoiceSummary {
  id: number
  status: string
  formatted_number?: string
  date_created?: string
}

/** The newest real invoice of an order: not cancelled, not a draft, with a number. */
export function pickInvoice(list: InvoiceSummary[]): { id: number; number: string } | null {
  const real = list
    .filter(i => i.status !== 'cancelled' && i.status !== 'draft' && i.formatted_number)
    .sort((a, b) => (b.date_created || '').localeCompare(a.date_created || '') || b.id - a.id)
  return real.length ? { id: real[0].id, number: real[0].formatted_number! } : null
}

function isPdf(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 // %PDF
}

function base64ToBytes(raw: string): Uint8Array | null {
  const value = raw.replace(/^data:[^,]*;base64,/i, '') // a data URI carries the base64 after the comma
  if (!/^[A-Za-z0-9+/=\s]+$/.test(value) || value.length < 8) return null
  try {
    const binary = atob(value.replace(/\s+/g, ''))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

function findPdfInJson(value: unknown): Uint8Array | null {
  if (typeof value === 'string') {
    const bytes = base64ToBytes(value)
    return bytes && isPdf(bytes) ? bytes : null
  }
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) {
      const found = findPdfInJson(child)
      if (found) return found
    }
  }
  return null
}

/** The pdf in the store's answer: raw bytes, or base64 somewhere in a JSON answer. */
export function pdfFromResponse(contentType: string, body: Uint8Array): Uint8Array | null {
  if (isPdf(body)) return body
  if (!/json/i.test(contentType)) return null
  try {
    return findPdfInJson(JSON.parse(new TextDecoder().decode(body)))
  } catch {
    return null
  }
}

const LINES: Record<string, (order: string) => string> = {
  nl: o => `Hierbij de factuur van bestelling #${o}.`,
  en: o => `Please find attached the invoice for order #${o}.`,
  de: o => `Anbei die Rechnung zu Bestellung #${o}.`,
  fr: o => `Veuillez trouver ci-joint la facture de la commande #${o}.`,
  es: o => `Adjunto la factura del pedido #${o}.`,
  it: o => `In allegato la fattura dell'ordine #${o}.`,
}

const PREFIXES: Record<string, string> = { nl: 'Factuur', en: 'Invoice', de: 'Rechnung', fr: 'Facture', es: 'Factura', it: 'Fattura' }

function lang(language: string): string {
  const code = (language || '').toLowerCase().slice(0, 2)
  return code in LINES ? code : 'en'
}

export function invoiceLine(language: string, orderNumber: string): string {
  return LINES[lang(language)](orderNumber)
}

export function invoiceFilename(language: string, invoiceNumber: string): string {
  const safe = invoiceNumber.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  return `${PREFIXES[lang(language)]}-${safe || 'factuur'}.pdf`
}

export function invoiceFetchError(status: number): string {
  return status === 401 || status === 403
    ? `Germanized geeft geen toegang met de WooCommerce-sleutel van de app (fout ${status}).`
    : `Factuur ophalen bij de winkel mislukt (fout ${status}).`
}

/** What the store sent instead of a pdf: its type, and for JSON its fields. */
export function describeAnswer(contentType: string, body: Uint8Array): string {
  const type = contentType.split(';')[0].trim() || 'onbekend type'
  if (!/json/i.test(type)) return type
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body))
    const keys = parsed && typeof parsed === 'object' ? Object.keys(parsed).slice(0, 8) : []
    return keys.length ? `${type} met velden ${keys.join(', ')}` : type
  } catch {
    return type
  }
}
