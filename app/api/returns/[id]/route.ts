import { NextRequest, NextResponse } from 'next/server'
import { getReturn, updateReturn } from '@/lib/returns-store'
import { fullItem } from '@/lib/return-view'

async function itemId(params: Promise<{ id: string }>): Promise<number | null> {
  const n = Number((await params).id)
  return Number.isInteger(n) && n > 0 ? n : null
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await itemId(params)
  const item = id ? getReturn(id) : undefined
  if (!item) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
  return NextResponse.json(fullItem(item))
}

/** { seen: true } marks it read; { status: 'dismissed' } closes it by hand. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await itemId(params)
  const item = id ? getReturn(id) : undefined
  if (!id || !item) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
  const body = await req.json().catch(() => ({})) as { seen?: unknown; status?: unknown }
  if (body.status !== undefined && body.status !== 'dismissed') {
    return NextResponse.json({ error: 'Alleen afhandelen kan hier' }, { status: 400 })
  }
  if (body.status === 'dismissed' && item.status !== 'open') {
    return NextResponse.json({ error: 'Deze retour is al afgehandeld' }, { status: 409 })
  }
  updateReturn(id, {
    ...(body.seen === true ? { seen: 1 } : {}),
    ...(body.status === 'dismissed' ? { status: 'dismissed' as const } : {}),
  })
  return NextResponse.json(fullItem(getReturn(id)!))
}
