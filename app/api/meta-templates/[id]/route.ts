import { NextRequest, NextResponse } from 'next/server'
import { deleteTemplate, getTemplate, validateCorrection, resubmitLanguage, setTemplateVariables, type TemplateVariable } from '@/lib/meta-templates'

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

// Either what the variables stand for (ours only, nothing goes to Meta), or a corrected text for
// one language that failed or was rejected, submitted to Meta again
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Ongeldige template' }, { status: 400 })
  const input = await req.json().catch(() => ({})) as { language?: unknown; body?: unknown; button?: unknown; variables?: unknown }
  if (Array.isArray(input.variables)) {
    const template = setTemplateVariables(id, input.variables as Partial<TemplateVariable>[])
    return template ? NextResponse.json(template) : NextResponse.json({ error: 'Template niet gevonden' }, { status: 404 })
  }
  const { language, body } = input
  if (typeof language !== 'string' || typeof body !== 'string') return NextResponse.json({ error: 'Taal en tekst ontbreken' }, { status: 400 })
  const button = typeof input.button === 'string' && input.button.trim() ? input.button : null
  const error = validateCorrection(getTemplate(id), language, body, button)
  if (error) return NextResponse.json({ error }, { status: 400 })
  return NextResponse.json(await resubmitLanguage(id, language, body, button))
}
