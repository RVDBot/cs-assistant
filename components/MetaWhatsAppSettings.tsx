'use client'

import { useState } from 'react'
import { Loader2, Eye, EyeOff, ExternalLink, CheckCircle2, AlertTriangle } from 'lucide-react'

export interface MetaSettingsValues {
  whatsapp_provider: string
  meta_access_token: string
  meta_app_secret: string
  meta_phone_number_id: string
  meta_waba_id: string
  meta_verify_token: string
  base_url: string
}

interface Props {
  values: MetaSettingsValues
  onChange: (key: keyof MetaSettingsValues, value: string) => void
}

function Input({ label, value, onChange, secret, placeholder, hint }: {
  label: string; value: string; onChange: (v: string) => void; secret?: boolean; placeholder?: string; hint?: string
}) {
  const [show, setShow] = useState(false)
  return (
    <div className="space-y-1.5">
      <label className="text-text-tertiary text-xs font-medium">{label}</label>
      <div className="relative">
        <input
          type={secret && !show ? 'password' : 'text'}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-surface-2 text-text-primary text-sm px-3 py-2 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary pr-10"
        />
        {secret && (
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Verbergen' : 'Tonen'}
            className="absolute right-0 top-0 h-full w-10 flex items-center justify-center text-text-tertiary hover:text-text-primary">
            {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        )}
      </div>
      {hint && <p className="text-text-tertiary text-[11px]">{hint}</p>}
    </div>
  )
}

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1.5">
      <label className="text-text-tertiary text-xs font-medium">{label}</label>
      <div className="flex items-center gap-2 bg-surface-2 rounded-lg px-3 py-2">
        <code className="text-accent text-xs flex-1 truncate">{value || '—'}</code>
        <button type="button" onClick={() => navigator.clipboard.writeText(value)}
          className="h-10 -my-2 -mr-2 px-3 text-text-tertiary hover:text-text-primary text-xs shrink-0">Kopieer</button>
      </div>
    </div>
  )
}

/** Settings → WhatsApp: the provider switch and Meta's Cloud API settings, with a connection test and the steps. */
export default function MetaWhatsAppSettings({ values, onChange }: Props) {
  const provider = values.whatsapp_provider === 'meta' ? 'meta' : 'twilio'
  const [testing, setTesting] = useState(false)
  const [linking, setLinking] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string; problems?: string[] } | null>(null)
  const webhookUrl = values.base_url ? `${values.base_url.replace(/\/$/, '')}/api/whatsapp/webhook` : ''

  async function test(path: '/api/whatsapp/test' | '/api/whatsapp/subscribe' = '/api/whatsapp/test') {
    const setBusy = path === '/api/whatsapp/test' ? setTesting : setLinking
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch(path, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) setResult({ ok: false, text: data.error || 'Test mislukt' })
      else setResult({
        ok: !data.problems?.length,
        text: `${data.number} · ${data.name} · kwaliteit ${data.quality || 'onbekend'}. Gekoppelde apps: ${data.subscribedApps.length ? data.subscribedApps.join(', ') : 'geen'}.`
          + (data.app ? ` Token van app "${data.app}" met rechten: ${data.scopes.join(', ') || 'geen'}.` : '')
          + (data.sendsFor ? ` Mag versturen namens Messaging account: ${data.sendsFor.join(', ') || 'geen'}.` : ''),
        problems: data.problems,
      })
    } catch {
      setResult({ ok: false, text: 'Test mislukt: geen verbinding' })
    } finally {
      setBusy(false)
    }
  }

  const segment = (value: 'twilio' | 'meta', label: string) => (
    <button type="button" onClick={() => onChange('whatsapp_provider', value)}
      className={`flex-1 h-10 text-sm rounded-md transition-colors ${provider === value ? 'bg-accent text-white font-medium' : 'text-text-secondary hover:text-text-primary'}`}>
      {label}
    </button>
  )

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label className="text-text-tertiary text-xs font-medium">WhatsApp via</label>
        <div className="flex gap-1 bg-surface-2 rounded-lg p-1">
          {segment('twilio', 'Twilio')}
          {segment('meta', 'Meta (rechtstreeks)')}
        </div>
        <p className="text-text-tertiary text-[11px]">
          {provider === 'meta'
            ? 'WhatsApp loopt rechtstreeks via Meta: reacties, gelezen-vinkjes, "typt…" en templates beheer je hier.'
            : 'WhatsApp loopt via Twilio. Vul hieronder Meta in en test de verbinding voordat je omschakelt.'}
          {' '}Wijzigen vraagt een bevestiging; vergeet niet op te slaan.
        </p>
      </div>

      <div className="flex items-center justify-between pt-2">
        <h3 className="text-text-primary font-medium text-sm">Meta (WhatsApp Cloud API)</h3>
        <a href="https://business.facebook.com/settings/whatsapp-business-accounts" target="_blank" rel="noopener noreferrer"
          className="flex items-center gap-1 text-accent text-xs hover:underline">
          Meta Business <ExternalLink className="w-3 h-3" />
        </a>
      </div>
      <Input label="Access token (system user)" secret value={values.meta_access_token} onChange={v => onChange('meta_access_token', v)} placeholder="EAAG…" />
      <Input label="App secret" secret value={values.meta_app_secret} onChange={v => onChange('meta_app_secret', v)}
        hint="Uit je Meta-app: Instellingen → Basis → App-geheim. Hiermee controleert de app dat meldingen echt van Meta komen." />
      <Input label="Telefoonnummer-ID" value={values.meta_phone_number_id} onChange={v => onChange('meta_phone_number_id', v)} placeholder="1234567890"
        hint="In je Meta-app: Use cases → Connect on WhatsApp → Customize → Production number → je nummer. Niet het ID van het testnummer." />
      <Input label="Messaging account ID" value={values.meta_waba_id} onChange={v => onChange('meta_waba_id', v)} placeholder="1234567890"
        hint="Business-instellingen → Accounts → Messaging accounts → Speed Rope Shop: het ID onder de naam (vroeger heette dit WhatsApp Business Account ID)." />
      <CopyRow label="Webhook-URL (kopieer naar je Meta-app)" value={webhookUrl} />
      <CopyRow label="Verify token (kopieer naar je Meta-app)" value={values.meta_verify_token} />

      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => test()} disabled={testing || linking}
            className="h-10 flex items-center gap-1.5 text-sm md:text-xs bg-surface-2 text-text-primary px-4 rounded-lg hover:bg-border transition-colors disabled:opacity-50">
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            {testing ? 'Bezig met testen…' : 'Test verbinding'}
          </button>
          <button type="button" onClick={() => test('/api/whatsapp/subscribe')} disabled={testing || linking}
            className="h-10 flex items-center gap-1.5 text-sm md:text-xs bg-surface-2 text-text-primary px-4 rounded-lg hover:bg-border transition-colors disabled:opacity-50">
            {linking ? <Loader2 className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-4 h-4" />}
            {linking ? 'Bezig met koppelen…' : 'App koppelen'}
          </button>
        </div>
        {result
          ? <>
              <p className={`text-[11px] flex items-start gap-1 ${result.ok ? 'text-success' : 'text-danger'}`}>
                {result.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}{result.text}
              </p>
              {result.problems?.map(p => <p key={p} className="text-[11px] text-danger flex items-start gap-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0" />{p}</p>)}
            </>
          : <p className="text-text-tertiary text-[11px]">Werkt met de opgeslagen gegevens: sla eerst op. "App koppelen" is nodig als je eigen app niet bij de gekoppelde apps staat.</p>}
      </div>

      <details className="bg-surface-2 rounded-lg px-3 py-2 text-xs text-text-secondary">
        <summary className="cursor-pointer text-text-primary font-medium py-1">Stappen voor de overstap van Twilio naar Meta</summary>
        <ol className="list-decimal pl-4 space-y-1.5 py-2">
          <li>Maak op developers.facebook.com een app van het type <b>Business</b>, koppel hem aan het bedrijfsaccount Speed Rope Shop en voeg het product <b>WhatsApp</b> toe.</li>
          <li>Business-instellingen → <b>Systeemgebruikers</b>: maak een systeemgebruiker (beheerder), wijs het WhatsApp-account (volledige controle) en de app toe, en genereer een token met <i>business_management</i>, <i>whatsapp_business_management</i> en <i>whatsapp_business_messaging</i>. Plak het token hierboven.</li>
          <li>Vul het <b>telefoonnummer-ID</b> (Production number in je Meta-app), het <b>Messaging account ID</b> (Business-instellingen → Messaging accounts) en het <b>app secret</b> (App settings → Basic) in. Sla op.</li>
          <li>In je Meta-app bij de webhook-instellingen: vul de webhook-URL en het verify token hierboven in, klik Verify and save en abonneer op <b>messages</b> en <b>message_template_status_update</b>. Publiceer de app (Publish).</li>
          <li>Klik <b>App koppelen</b> en daarna <b>Test verbinding</b>: je nummer, naam en je eigen app moeten bij de gekoppelde apps staan. Het API Setup-scherm van Meta heb je hiervoor niet nodig.</li>
          <li>Stuur vanaf je eigen telefoon een WhatsApp naar het zakelijke nummer. In de logs moet "Meta-melding ontvangen (genegeerd…)" staan. Zo weet je dat Meta-meldingen binnenkomen.</li>
          <li>WhatsApp Manager → <b>Betaalinstellingen</b>: voeg je eigen betaalmethode toe (voor templates; antwoorden binnen 24 uur zijn gratis).</li>
          <li>Kies hierboven <b>Meta (rechtstreeks)</b>, sla op en bevestig. Stuur een testbericht heen en weer.</li>
          <li>Werkt alles een paar dagen goed: verwijder Twilio als partner bij het WhatsApp-account in Meta Business. <b>Verwijder de WhatsApp-afzender niet in de Twilio-console</b>: dat kan je nummer uitschrijven.</li>
        </ol>
      </details>
    </div>
  )
}
