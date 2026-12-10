import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { isContentSid } from '@/lib/twilio'
import { log } from '@/lib/logger'
import { getProvider } from '@/lib/whatsapp'
import { getTemplate } from '@/lib/meta-templates'
import { pickTemplateLanguage, fillTemplate } from '@/lib/meta-format'
import { holdMessage } from '@/lib/outbound'

// A template is checked now and held 20 seconds, so it can still be taken back; the server sends
// it after that (a send error then shows at the message)

export async function POST(req: NextRequest) {
  const body = await req.json()
  const { conversation_id, template_id, variables } = body

  if (!conversation_id || !template_id) {
    return NextResponse.json({ error: 'conversation_id en template_id vereist' }, { status: 400 })
  }

  const db = getDb()

  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversation_id) as {
    id: number; customer_phone: string | null; detected_language: string
  } | undefined
  if (!conv) return NextResponse.json({ error: 'Conversatie niet gevonden' }, { status: 404 })
  if (!conv.customer_phone) return NextResponse.json({ error: 'Geen WhatsApp nummer' }, { status: 400 })

  if (getProvider() === 'meta') {
    const template = getTemplate(Number(template_id))
    if (!template) return NextResponse.json({ error: 'Template niet gevonden' }, { status: 404 })
    const approved = template.languages.filter(l => l.status === 'APPROVED')
    const language = pickTemplateLanguage(approved.map(l => l.language), conv.detected_language, template.source_language)
    if (!language) return NextResponse.json({ error: `"${template.name}" heeft nog geen goedgekeurde taal` }, { status: 400 })
    const values: Record<string, string> = {}
    for (const v of template.variables) values[v.key] = (variables?.[v.key] ?? '').toString()
    const body = approved.find(l => l.language === language)!.body
    const previewText = fillTemplate(body, values)
    const id = holdMessage({
      conversationId: conversation_id, kind: 'template', channel: 'whatsapp',
      content: previewText, customerText: previewText, sendText: previewText, language, media: [],
      template: { id: template.id, call: { provider: 'meta', name: template.name, values, metaName: template.meta_name, language, params: template.variables.map(v => values[v.key]) } },
    })
    return NextResponse.json({ id, held: true, variant_language: language, is_fallback: language !== conv.detected_language })
  }

  const template = db.prepare('SELECT * FROM wa_templates WHERE id = ?').get(template_id) as {
    id: number; name: string; variables: string
  } | undefined
  if (!template) return NextResponse.json({ error: 'Template niet gevonden' }, { status: 404 })

  // Find best variant: exact language match → 'en' fallback → first available
  const allVariants = db.prepare(
    'SELECT * FROM wa_template_variants WHERE template_id = ?'
  ).all(template_id) as { id: number; language: string; content_sid: string; preview: string | null }[]

  if (allVariants.length === 0) {
    return NextResponse.json({ error: 'Template heeft geen taalvarianten' }, { status: 400 })
  }

  const variant =
    allVariants.find(v => v.language === conv.detected_language) ||
    allVariants.find(v => v.language === 'en') ||
    allVariants[0]

  const isFallback = variant.language !== conv.detected_language

  // Zonder deze check komt een verkeerd ingevulde Content SID pas bij Twilio boven
  // water, als kale 'Invalid Parameter' (20422) zonder te noemen welke variant fout is.
  if (!isContentSid(variant.content_sid)) {
    log('error', 'twilio', `Template "${template.name}" heeft een ongeldige Content SID`, {
      language: variant.language,
      content_sid: variant.content_sid,
    }, conversation_id)
    return NextResponse.json({
      error: `De ${variant.language.toUpperCase()}-variant van "${template.name}" heeft geen geldige Content SID. Zet in Instellingen → Templates de HX-code uit Twilio in dat veld.`,
    }, { status: 400 })
  }

  // Oude rijen kunnen nog spaties bevatten; Twilio accepteert die niet.
  const contentSid = variant.content_sid.trim()

  // Build content variables map
  const contentVariables: Record<string, string> = {}
  const templateVars: { key: string; label: string }[] = JSON.parse(template.variables)
  for (const v of templateVars) {
    contentVariables[v.key] = variables?.[v.key] || ''
  }

  // Build preview with variables filled in
  let previewText = variant.preview || template.name
  for (const [key, value] of Object.entries(contentVariables)) {
    previewText = previewText.replace(`{{${key}}}`, value)
  }

  const id = holdMessage({
    conversationId: conversation_id, kind: 'template', channel: 'whatsapp',
    content: previewText, customerText: previewText, sendText: previewText, language: variant.language, media: [],
    template: { id: Number(template_id), call: { provider: 'twilio', name: template.name, values: contentVariables, contentSid, contentVariables, language: variant.language } },
  })
  return NextResponse.json({ id, held: true, variant_language: variant.language, is_fallback: isFallback })
}
