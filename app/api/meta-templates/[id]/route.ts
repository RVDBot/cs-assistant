import { NextRequest, NextResponse } from 'next/server'
import { deleteTemplate } from '@/lib/meta-templates'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Ongeldige template' }, { status: 400 })
  try {
    await deleteTemplate(id)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
