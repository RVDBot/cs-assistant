import { NextRequest, NextResponse } from 'next/server'
import { getOrderError, updateOrderError } from '@/lib/order-errors'
import { fullItem } from '@/lib/order-error-view'

async function itemId(params: Promise<{ id: string }>): Promise<number | null> {
  const n = Number((await params).id)
  return Number.isInteger(n) && n > 0 ? n : null
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await itemId(params)
  const item = id ? getOrderError(id) : undefined
  if (!item) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
  return NextResponse.json(fullItem(item))
}

/** { seen: true } marks it read; { status: 'dismissed' } closes it by hand. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await itemId(params)
  if (!id || !getOrderError(id)) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
  const body = await req.json().catch(() => ({})) as { seen?: unknown; status?: unknown }
  if (body.status !== undefined && body.status !== 'dismissed') {
    return NextResponse.json({ error: 'Alleen afhandelen kan hier' }, { status: 400 })
  }
  updateOrderError(id, {
    ...(body.seen === true ? { seen: 1 } : {}),
    ...(body.status === 'dismissed' ? { status: 'dismissed' as const, resolved_at: new Date().toISOString() } : {}),
  })
  return NextResponse.json({ ok: true })
}
