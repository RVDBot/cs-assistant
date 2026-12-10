import { NextRequest, NextResponse } from 'next/server'
import { getTemplate, validateResubmitAll, resubmitAll } from '@/lib/meta-templates'

// A template of which no language got through (a name Meta still holds, no connection): every
// language submitted again as stored
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Ongeldige template' }, { status: 400 })
  const error = validateResubmitAll(getTemplate(id))
  if (error) return NextResponse.json({ error }, { status: 400 })
  return NextResponse.json(await resubmitAll(id))
}
