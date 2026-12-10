import { NextRequest, NextResponse } from 'next/server'
import { deleteTemplate, getTemplate, validateCorrection, resubmitLanguage } from '@/lib/meta-templates'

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

// A corrected text for one language that failed or was rejected: submitted to Meta again
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Ongeldige template' }, { status: 400 })
  const { language, body } = await req.json().catch(() => ({})) as { language?: unknown; body?: unknown }
  if (typeof language !== 'string' || typeof body !== 'string') return NextResponse.json({ error: 'Taal en tekst ontbreken' }, { status: 400 })
  const error = validateCorrection(getTemplate(id), language, body)
  if (error) return NextResponse.json({ error }, { status: 400 })
  return NextResponse.json(await resubmitLanguage(id, language, body))
}
