import { getDb } from '@/lib/db'
import { toRecipient, PACKAGE_TYPES, shipmentIds, labelPositions, labelText, type ShipAddress } from '@/lib/shipping'

const MYPARCEL_API = 'https://api.myparcel.nl'

function getApiKey(): string {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('myparcel_api_key') as { value: string } | undefined
  return row?.value || ''
}

function authHeader(apiKey: string): string {
  return `basic ${Buffer.from(apiKey).toString('base64')}`
}

function requireApiKey(): string {
  const apiKey = getApiKey()
  if (!apiKey) throw new Error('MyParcel API key niet ingesteld in Instellingen')
  return apiKey
}

/** Creates all shipments in one request. The ids come back in the order the shipments were sent. */
export async function createShipments(
  items: { address: ShipAddress; packageType: string; description?: string }[],
): Promise<number[]> {
  const apiKey = requireApiKey()
  const shipments = items.map(item => {
    const description = labelText(item.description || '')
    return {
      recipient: toRecipient(item.address),
      options: {
        package_type: PACKAGE_TYPES[item.packageType] ?? PACKAGE_TYPES.ongefrankeerd,
        ...(description ? { label_description: description } : {}),
      },
      carrier: 1,
    }
  })

  let res: Response
  try {
    res = await fetch(`${MYPARCEL_API}/shipments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/vnd.shipment+json;charset=utf-8',
        Authorization: authHeader(apiKey),
        Accept: 'application/json',
      },
      body: JSON.stringify({ data: { shipments } }),
    })
  } catch (e) {
    throw new Error(`Verbindingsfout: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!res.ok) throw new Error(`MyParcel fout (${res.status}): ${(await res.text()).slice(0, 500)}`)

  const ids = shipmentIds(await res.json().catch(() => null))
  if (ids.length !== items.length) throw new Error('Geen zending ID ontvangen van MyParcel')
  return ids
}

/** The labels as one A4 PDF. Right after creating, MyParcel answers 404 until the label is ready. */
export async function fetchLabelPdf(ids: number[], start: number): Promise<ArrayBuffer> {
  const apiKey = requireApiKey()
  const url = `${MYPARCEL_API}/shipment_labels/${ids.join(';')}?format=A4&positions=${labelPositions(start)}`
  let lastStatus = 0
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 1500))
    const res = await fetch(url, { headers: { Authorization: authHeader(apiKey), Accept: 'application/pdf' } })
    if (res.ok) return res.arrayBuffer()
    lastStatus = res.status
    if (res.status !== 404) throw new Error(`MyParcel fout (${res.status}): ${(await res.text()).slice(0, 500)}`)
  }
  throw new Error(`Label nog niet klaar bij MyParcel (${lastStatus}). Probeer het zo opnieuw.`)
}

/** Our own address for the PDF, so the browser never needs the MyParcel key. */
export function labelPdfPath(ids: number[], start = 1): string {
  return `/api/myparcel/labels?ids=${ids.join(';')}&start=${start}`
}
