import { NextRequest, NextResponse } from 'next/server'
import { translateTemplate, translateButton } from '@/lib/claude'
import { translateChecked, TEMPLATE_LANGUAGES } from '@/lib/meta-format'
import { checkButtonText } from '@/lib/template-fields'

// "Vertaal met AI": the Dutch template text into the chosen languages, variables checked
export async function POST(req: NextRequest) {
  const { text, languages, button } = await req.json().catch(() => ({})) as { text?: string; languages?: string[]; button?: string }
  if (!text?.trim()) return NextResponse.json({ error: 'Schrijf eerst de Nederlandse tekst' }, { status: 400 })
  const targets = (languages || []).filter(l => l !== 'nl' && TEMPLATE_LANGUAGES.some(x => x.code === l))
  const translations: Record<string, string> = {}
  const errors: Record<string, string> = {}
  // The quick-reply button, when the template has one: its own translation, kept to 25 characters
  const buttons: Record<string, string> = {}
  const buttonErrors: Record<string, string> = {}
  const buttonText = typeof button === 'string' ? button.trim() : ''
  await Promise.all(targets.map(async lang => {
    try {
      // A translation that breaks Meta's rules (a variable at the end, say) gets one more try
      const { text: translated, problem } = await translateChecked(text, feedback => translateTemplate(text, lang, feedback))
      translations[lang] = translated
      if (problem) errors[lang] = problem
    } catch (e) {
      errors[lang] = e instanceof Error ? e.message : 'Vertalen mislukt'
    }
    if (!buttonText) return
    try {
      const { text: translated, problem } = await translateChecked(buttonText, feedback => translateButton(buttonText, lang, feedback), checkButtonText)
      buttons[lang] = translated
      if (problem) buttonErrors[lang] = problem
    } catch (e) {
      buttonErrors[lang] = e instanceof Error ? e.message : 'Vertalen mislukt'
    }
  }))
  return NextResponse.json({ translations, errors, buttons, buttonErrors })
}
