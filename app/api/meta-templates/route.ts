import { NextRequest, NextResponse } from 'next/server'
import { listTemplates, validateSubmission, createAndSubmit, type TemplateVariable } from '@/lib/meta-templates'

// WhatsApp templates at Meta: list, and submit a new one in all its languages at once
export async function GET() {
  return NextResponse.json(listTemplates())
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({})) as {
    name?: string; category?: string; bodies?: Record<string, string>; variables?: TemplateVariable[]; buttons?: Record<string, string>
  }
  const input = {
    name: (body.name || '').trim(),
    category: (body.category === 'MARKETING' ? 'MARKETING' : 'UTILITY') as 'UTILITY' | 'MARKETING',
    bodies: Object.fromEntries(Object.entries(body.bodies || {}).filter(([, v]) => typeof v === 'string' && v.trim())) as Record<string, string>,
    variables: Array.isArray(body.variables) ? body.variables : [],
    buttons: Object.fromEntries(Object.entries(body.buttons || {}).filter(([, v]) => typeof v === 'string' && v.trim())) as Record<string, string>,
  }
  const error = validateSubmission(input)
  if (error) return NextResponse.json({ error }, { status: 400 })
  try {
    return NextResponse.json(await createAndSubmit(input))
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
