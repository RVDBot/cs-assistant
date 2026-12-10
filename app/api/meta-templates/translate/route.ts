import { NextRequest, NextResponse } from 'next/server'
import { translateTemplate } from '@/lib/claude'
import { translateChecked, TEMPLATE_LANGUAGES } from '@/lib/meta-format'

// "Vertaal met AI": the Dutch template text into the chosen languages, variables checked
export async function POST(req: NextRequest) {
  const { text, languages } = await req.json().catch(() => ({})) as { text?: string; languages?: string[] }
  if (!text?.trim()) return NextResponse.json({ error: 'Schrijf eerst de Nederlandse tekst' }, { status: 400 })
  const targets = (languages || []).filter(l => l !== 'nl' && TEMPLATE_LANGUAGES.some(x => x.code === l))
  const translations: Record<string, string> = {}
  const errors: Record<string, string> = {}
  await Promise.all(targets.map(async lang => {
    try {
      // A translation that breaks Meta's rules (a variable at the end, say) gets one more try
      const { text: translated, problem } = await translateChecked(text, feedback => translateTemplate(text, lang, feedback))
      translations[lang] = translated
      if (problem) errors[lang] = problem
    } catch (e) {
      errors[lang] = e instanceof Error ? e.message : 'Vertalen mislukt'
    }
  }))
  return NextResponse.json({ translations, errors })
}
