import { NextRequest, NextResponse } from 'next/server'
import { takeBack } from '@/lib/outbound'

/** Takes back a message within its 20 seconds; the text comes back to put in the reply box or AI panel. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Bericht niet gevonden' }, { status: 400 })
  const taken = takeBack(id)
  if (!taken) return NextResponse.json({ error: 'Te laat: het bericht is al verstuurd' }, { status: 409 })
  return NextResponse.json(taken)
}
