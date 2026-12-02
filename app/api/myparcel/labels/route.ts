import { NextRequest, NextResponse } from 'next/server'
import { fetchLabelPdf } from '@/lib/myparcel'

// The labels of one or more shipments as one A4 PDF (4 per page), fetched with our key.
// ?ids=1;2;3&start=1 — start is the spot on the first sheet (1 top left … 4 bottom right).
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('ids') || ''
  const ids = raw.split(';').filter(Boolean).map(Number)
  if (!ids.length || ids.length > 100 || ids.some(n => !Number.isInteger(n) || n <= 0)) {
    return NextResponse.json({ error: 'Ongeldige zending-ID’s' }, { status: 400 })
  }
  const start = Number(req.nextUrl.searchParams.get('start') || '1')
  try {
    const pdf = await fetchLabelPdf(ids, start)
    return new NextResponse(pdf, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="labels.pdf"',
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Label ophalen mislukt' }, { status: 502 })
  }
}
