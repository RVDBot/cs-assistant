'use client'

import { useEffect, useState } from 'react'
import { Loader2, Plus, RefreshCw, Trash2, Languages, Send, ArrowLeft, Pencil } from 'lucide-react'
import { TEMPLATE_LANGUAGES, templateVariables, checkTemplateBody, checkPlaceholders, checkLanguageBody } from '@/lib/meta-format'

interface Variable { key: string; label: string; example: string }
interface LanguageRow { id: number; language: string; body: string; status: string; reason: string | null }
interface Template { id: number; name: string; category: string; source_language: string; variables: Variable[]; languages: LanguageRow[] }

// A language Meta did not accept can be corrected and submitted again
const CORRECTABLE = new Set(['ERROR', 'REJECTED'])

const STATUS: Record<string, { label: string; cls: string }> = {
  APPROVED: { label: 'Goedgekeurd', cls: 'bg-success-subtle text-success' },
  PENDING: { label: 'In behandeling', cls: 'bg-warning-subtle text-warning' },
  IN_APPEAL: { label: 'In beroep', cls: 'bg-warning-subtle text-warning' },
  REJECTED: { label: 'Afgewezen', cls: 'bg-danger-subtle text-danger' },
  ERROR: { label: 'Fout bij indienen', cls: 'bg-danger-subtle text-danger' },
  PAUSED: { label: 'Gepauzeerd', cls: 'bg-warning-subtle text-warning' },
  DISABLED: { label: 'Uitgeschakeld', cls: 'bg-danger-subtle text-danger' },
}

const input = 'w-full bg-surface-2 text-text-primary text-sm px-3 py-2 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary'
const button = 'h-10 flex items-center gap-1.5 text-sm md:text-xs bg-surface-2 text-text-primary px-4 rounded-lg hover:bg-border transition-colors disabled:opacity-50'
const primary = 'h-10 flex items-center gap-1.5 text-sm md:text-xs bg-accent text-white px-4 rounded-lg hover:bg-accent-hover transition-colors disabled:opacity-50'

/** Settings → Templates via Meta: write in Dutch, translate with AI, submit all languages at once. */
export default function MetaTemplates() {
  const [templates, setTemplates] = useState<Template[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)

  // The new template
  const [name, setName] = useState('')
  const [category, setCategory] = useState<'UTILITY' | 'MARKETING'>('UTILITY')
  const [source, setSource] = useState('')
  const [variables, setVariables] = useState<Variable[]>([])
  const [languages, setLanguages] = useState<string[]>(TEMPLATE_LANGUAGES.map(l => l.code))
  const [translations, setTranslations] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})

  // Correcting one language of a submitted template
  const [fix, setFix] = useState<{ templateId: number; language: string; body: string } | null>(null)

  async function load() {
    const res = await fetch('/api/meta-templates').catch(() => null)
    if (res?.ok) setTemplates(await res.json())
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  // Keep one entry per {{n}} in the Dutch text
  const keys = templateVariables(source)
  const vars = keys.map(k => variables.find(v => v.key === k) || { key: k, label: '', example: '' })
  function setVar(key: string, field: 'label' | 'example', value: string) {
    setVariables(prev => [...prev.filter(v => v.key !== key), { ...(vars.find(v => v.key === key)!), [field]: value }])
  }

  async function refresh() {
    setBusy('refresh'); setMessage(null)
    const res = await fetch('/api/meta-templates/sync', { method: 'POST' }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setMessage(res?.ok ? `Statussen bijgewerkt${data.imported ? `, ${data.imported} nieuw uit Meta` : ''}.` : `Vernieuwen mislukt: ${data?.error || 'geen verbinding'}`)
    await load(); setBusy(null)
  }

  async function remove(t: Template) {
    if (!confirm(`"${t.name}" in alle talen verwijderen, ook bij Meta?`)) return
    setBusy(`delete-${t.id}`)
    const res = await fetch(`/api/meta-templates/${t.id}`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) alert(`Verwijderen mislukt: ${(await res?.json().catch(() => ({})))?.error || 'geen verbinding'}`)
    await load(); setBusy(null)
  }

  function sourceOf(t: Template): string {
    return t.languages.find(l => l.language === t.source_language)?.body || ''
  }

  async function retranslate(t: Template) {
    if (!fix) return
    setBusy('fix-translate')
    const res = await fetch('/api/meta-templates/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: sourceOf(t), languages: [fix.language] }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    const text = data?.translations?.[fix.language]
    if (res?.ok && text) setFix(f => f && { ...f, body: text })
    else alert(`Vertalen mislukt: ${data?.errors?.[fix.language] || data?.error || 'geen verbinding'}`)
    setBusy(null)
  }

  async function resubmit(t: Template) {
    if (!fix) return
    setBusy('fix-submit'); setMessage(null)
    const res = await fetch(`/api/meta-templates/${t.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: fix.language, body: fix.body }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(null)
    const label = fix.language.toUpperCase()
    if (!res?.ok) { setMessage(`${label} opnieuw indienen mislukt: ${data?.error || 'geen verbinding'}`); return }
    const row = (data.languages as LanguageRow[] | undefined)?.find(l => l.language === fix.language)
    setMessage(row?.status === 'ERROR' ? `${label} opnieuw ingediend, maar Meta gaf weer een fout: ${row.reason}` : `${label} opnieuw ingediend bij Meta.`)
    if (row?.status !== 'ERROR') setFix(null)
    await load()
  }

  async function translate() {
    setBusy('translate'); setMessage(null)
    const res = await fetch('/api/meta-templates/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: source, languages }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    if (!res?.ok) setMessage(`Vertalen mislukt: ${data?.error || 'geen verbinding'}`)
    else { setTranslations(data.translations); setErrors(data.errors) }
    setBusy(null)
  }

  async function submit() {
    setBusy('submit'); setMessage(null)
    const bodies: Record<string, string> = { nl: source }
    for (const l of languages) if (l !== 'nl' && translations[l]) bodies[l] = translations[l]
    const res = await fetch('/api/meta-templates', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, category, bodies, variables: vars }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(null)
    if (!res?.ok) { setMessage(data?.error || 'Indienen mislukt'); return }
    const failed = (data.languages as LanguageRow[]).filter(l => l.status === 'ERROR')
    setMessage(failed.length ? `Ingediend, maar ${failed.length} ta${failed.length === 1 ? 'al' : 'len'} gaf een fout: ${failed[0].reason}` : 'Ingediend bij Meta. Goedkeuring duurt meestal enkele minuten tot een paar uur.')
    setEditing(false); setName(''); setSource(''); setVariables([]); setTranslations({}); setErrors({})
    await load()
  }

  const sourceError = source ? checkTemplateBody(source) : null
  const missing = languages.filter(l => l !== 'nl' && !translations[l])
  const liveErrors = Object.fromEntries(languages.filter(l => l !== 'nl' && translations[l]).map(l => [l, checkTemplateBody(translations[l]) || checkPlaceholders(source, translations[l]) || errors[l] || ''])) as Record<string, string>
  const canSubmit = name.trim() && source.trim() && !sourceError && missing.length === 0 && Object.values(liveErrors).every(e => !e) && vars.every(v => v.example.trim())

  if (editing) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <button onClick={() => setEditing(false)} aria-label="Terug" className="w-10 h-10 -ml-3 -my-2 flex items-center justify-center text-text-tertiary hover:text-text-primary"><ArrowLeft className="w-4 h-4" /></button>
          <h3 className="text-text-primary font-medium text-sm">Nieuwe template</h3>
        </div>
        <div className="space-y-1.5">
          <label className="text-text-tertiary text-xs font-medium">Naam</label>
          <input className={input} value={name} onChange={e => setName(e.target.value)} placeholder="Bijv. Gesprek heropenen" />
        </div>
        <div className="space-y-1.5">
          <label className="text-text-tertiary text-xs font-medium">Soort</label>
          <div className="flex gap-1 bg-surface-2 rounded-lg p-1">
            {(['UTILITY', 'MARKETING'] as const).map(c => (
              <button key={c} type="button" onClick={() => setCategory(c)}
                className={`flex-1 h-10 text-sm rounded-md ${category === c ? 'bg-accent text-white font-medium' : 'text-text-secondary'}`}>
                {c === 'UTILITY' ? 'Service' : 'Marketing'}
              </button>
            ))}
          </div>
          <p className="text-text-tertiary text-[11px]">Service: over een bestelling of lopende vraag (goedkoper, snel goedgekeurd). Marketing: aanbiedingen en nieuws. Meta kan de soort aanpassen.</p>
        </div>
        <div className="space-y-1.5">
          <label className="text-text-tertiary text-xs font-medium">Tekst (Nederlands)</label>
          <textarea className={`${input} min-h-[96px]`} value={source} onChange={e => setSource(e.target.value)}
            placeholder="Hoi {{1}}, we zagen dat je nog een vraag had over bestelling {{2}}. Kunnen we je nog ergens mee helpen?" />
          <div className="flex items-center justify-between gap-2">
            <p className={`text-[11px] ${sourceError ? 'text-danger' : 'text-text-tertiary'}`}>{sourceError || 'Gebruik {{1}}, {{2}} … voor wat per klant verschilt. Niet aan het begin of eind van de tekst.'}</p>
            <button type="button" onClick={() => setSource(s => `${s}{{${keys.length + 1}}}`)} className="text-accent text-xs shrink-0 hover:underline">+ Variabele</button>
          </div>
        </div>
        {vars.map(v => (
          <div key={v.key} className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-text-tertiary text-[11px]">{`{{${v.key}}}`} betekent</label>
              <input className={input} value={v.label} onChange={e => setVar(v.key, 'label', e.target.value)} placeholder="Bijv. Voornaam" />
            </div>
            <div className="space-y-1">
              <label className="text-text-tertiary text-[11px]">Voorbeeld (voor Meta)</label>
              <input className={input} value={v.example} onChange={e => setVar(v.key, 'example', e.target.value)} placeholder="Bijv. Sanne" />
            </div>
          </div>
        ))}
        <div className="space-y-1.5">
          <label className="text-text-tertiary text-xs font-medium">Talen</label>
          <div className="flex flex-wrap gap-2">
            {TEMPLATE_LANGUAGES.map(l => (
              <label key={l.code} className={`h-10 px-3 flex items-center gap-1.5 rounded-lg border text-xs ${languages.includes(l.code) ? 'border-accent text-text-primary' : 'border-border text-text-tertiary'}`}>
                <input type="checkbox" disabled={l.code === 'nl'} checked={languages.includes(l.code)}
                  onChange={e => setLanguages(prev => e.target.checked ? [...prev, l.code] : prev.filter(x => x !== l.code))} />
                {l.label}
              </label>
            ))}
          </div>
        </div>
        <button type="button" onClick={translate} disabled={!source.trim() || !!sourceError || busy === 'translate' || languages.length < 2} className={button}>
          {busy === 'translate' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Languages className="w-4 h-4" />}
          {busy === 'translate' ? 'Bezig met vertalen…' : 'Vertaal met AI'}
        </button>
        {languages.filter(l => l !== 'nl' && translations[l] !== undefined).map(l => (
          <div key={l} className="space-y-1.5">
            <label className="text-text-tertiary text-xs font-medium">{TEMPLATE_LANGUAGES.find(x => x.code === l)?.label}</label>
            <textarea className={`${input} min-h-[80px]`} value={translations[l]} onChange={e => {
              setTranslations(p => ({ ...p, [l]: e.target.value }))
              // An edited translation is checked live again; the server's verdict on the old text no longer applies
              setErrors(p => { const next = { ...p }; delete next[l]; return next })
            }} />
            {liveErrors[l] && <p className="text-[11px] text-danger">{liveErrors[l]}</p>}
          </div>
        ))}
        {message && <p className="text-[11px] text-danger">{message}</p>}
        <button type="button" onClick={submit} disabled={!canSubmit || busy === 'submit'} className={primary}>
          {busy === 'submit' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {busy === 'submit' ? 'Bezig met indienen…' : `Alle ${languages.length} talen indienen bij Meta`}
        </button>
        {!canSubmit && source.trim() && <p className="text-text-tertiary text-[11px]">{missing.length ? 'Vertaal eerst naar alle gekozen talen.' : 'Vul de naam en een voorbeeld per variabele in.'}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-text-primary font-medium text-sm">WhatsApp-templates (Meta)</h3>
        <div className="flex gap-2">
          <button type="button" onClick={refresh} disabled={busy === 'refresh'} className={button}>
            {busy === 'refresh' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Vernieuwen
          </button>
          <button type="button" onClick={() => { setEditing(true); setMessage(null) }} className={primary}><Plus className="w-4 h-4" /> Nieuw</button>
        </div>
      </div>
      <p className="text-text-tertiary text-[11px]">Buiten het 24-uursvenster kun je een klant alleen een goedgekeurde template sturen. De klant krijgt zijn eigen taal, anders Engels.</p>
      {message && <p className="text-[11px] text-text-secondary">{message}</p>}
      {loading ? <Loader2 className="w-4 h-4 animate-spin text-text-tertiary" /> : templates.length === 0 ? (
        <p className="text-text-tertiary text-sm">Nog geen templates. Maak er een met "Nieuw".</p>
      ) : templates.map(t => (
        <div key={t.id} className="bg-surface-2 rounded-lg p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-text-primary text-sm font-medium">{t.name}</p>
              <p className="text-text-tertiary text-[11px]">{t.category === 'MARKETING' ? 'Marketing' : 'Service'} · {t.languages.find(l => l.language === 'nl')?.body || t.languages[0]?.body}</p>
            </div>
            <button type="button" onClick={() => remove(t)} disabled={busy === `delete-${t.id}`} aria-label="Verwijderen"
              className="w-9 h-9 shrink-0 flex items-center justify-center rounded-lg text-text-tertiary hover:text-danger"><Trash2 className="w-4 h-4" /></button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {t.languages.map(l => {
              const s = STATUS[l.status] || { label: l.status, cls: 'bg-surface-1 text-text-secondary' }
              const text = <>{l.language.toUpperCase()} · {s.label}{l.reason ? ` (${l.reason})` : ''}</>
              if (!CORRECTABLE.has(l.status)) {
                return <span key={l.id} title={l.reason || undefined} className={`text-[11px] px-2 py-1 rounded-full ${s.cls}`}>{text}</span>
              }
              const open = fix?.templateId === t.id && fix.language === l.language
              return (
                <button key={l.id} type="button" title="Tekst aanpassen en opnieuw indienen"
                  onClick={() => { setFix(open ? null : { templateId: t.id, language: l.language, body: l.body }); setMessage(null) }}
                  className={`text-left text-[11px] px-2 py-1 rounded-2xl ${s.cls} hover:ring-1 hover:ring-danger/40 ${open ? 'ring-1 ring-danger/40' : ''}`}>
                  {text} <span className="inline-flex items-center gap-0.5 font-medium underline"><Pencil className="w-3 h-3" />Aanpassen</span>
                </button>
              )
            })}
          </div>
          {fix?.templateId === t.id && (() => {
            const label = TEMPLATE_LANGUAGES.find(x => x.code === fix.language)?.label || fix.language.toUpperCase()
            const problem = fix.body.trim() ? checkLanguageBody(sourceOf(t) || fix.body, fix.body) : 'De tekst is leeg'
            const canTranslate = t.source_language === 'nl' && fix.language !== 'nl'
            return (
              <div className="space-y-2 pt-1">
                <label className="text-text-tertiary text-xs font-medium">{label} aanpassen</label>
                {fix.language !== t.source_language && sourceOf(t) && <p className="text-text-tertiary text-[11px]">Nederlands: {sourceOf(t)}</p>}
                <textarea className={`${input} min-h-[80px]`} value={fix.body} onChange={e => setFix({ ...fix, body: e.target.value })} />
                {problem && <p className="text-[11px] text-danger">{problem}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => resubmit(t)} disabled={!!problem || busy === 'fix-submit'} className={primary}>
                    {busy === 'fix-submit' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Opnieuw indienen
                  </button>
                  {canTranslate && (
                    <button type="button" onClick={() => retranslate(t)} disabled={busy === 'fix-translate'} className={button}>
                      {busy === 'fix-translate' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Languages className="w-4 h-4" />} Vertaal opnieuw met AI
                    </button>
                  )}
                  <button type="button" onClick={() => setFix(null)} className={button}>Annuleren</button>
                </div>
              </div>
            )
          })()}
        </div>
      ))}
    </div>
  )
}
