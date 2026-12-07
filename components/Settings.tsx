'use client'

import Sheet from './Sheet'
import { useState, useEffect } from 'react'
import SignatureEditor from './SignatureEditor'
import SecuritySettings from '@/components/SecuritySettings'
import RecoverMissed from '@/components/RecoverMissed'
import ConfidenceOverview from '@/components/ConfidenceOverview'
import MetaWhatsAppSettings from '@/components/MetaWhatsAppSettings'
import MetaTemplates from '@/components/MetaTemplates'
import { withStepUp } from '@/components/stepUp'
import { useRouter } from 'next/navigation'
import { X, Save, Loader2, Eye, EyeOff, ExternalLink, LogOut, ScrollText, MessageSquare, Mail, Bot, ShoppingCart, BarChart3, Shield, ArrowLeft, ChevronRight, Plus, Pencil, Trash2, FileStack, Truck } from 'lucide-react'
import { NotificationsSettings } from './NotificationsSettings'

interface ModelOption {
  id: string
  name: string
}

function Field({ label, id, value, onChange, show, onToggle, placeholder }: {
  label: string
  id: string
  value: string
  onChange: (v: string) => void
  show?: boolean
  onToggle?: () => void
  placeholder?: string
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-text-tertiary text-xs font-medium">{label}</label>
      <div className="relative">
        <input
          id={id}
          type={onToggle ? (show ? 'text' : 'password') : 'text'}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-surface-2 text-text-primary text-sm px-3 py-2 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary pr-10"
        />
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            aria-label={show ? 'Verberg' : 'Toon'}
            className="absolute right-0 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-text-tertiary hover:text-text-primary"
          >
            {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        )}
      </div>
    </div>
  )
}

interface Props {
  onClose: () => void
  onOpenLogs?: () => void
  /** Open on this tab (e.g. 'general' after logging in with a recovery code) */
  initialTab?: Tab
}

type Tab = 'whatsapp' | 'templates' | 'email' | 'claude' | 'woocommerce' | 'general'

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'whatsapp', label: 'WhatsApp', icon: <MessageSquare className="w-4 h-4" /> },
  { id: 'templates', label: 'Templates', icon: <FileStack className="w-4 h-4" /> },
  { id: 'email', label: 'Email', icon: <Mail className="w-4 h-4" /> },
  { id: 'claude', label: 'Claude', icon: <Bot className="w-4 h-4" /> },
  { id: 'woocommerce', label: 'WooCommerce', icon: <ShoppingCart className="w-4 h-4" /> },
  { id: 'general', label: 'Algemeen', icon: <Shield className="w-4 h-4" /> },
]

export default function Settings({ onClose, onOpenLogs, initialTab }: Props) {
  const [activeTab, setActiveTab] = useState<Tab | null>(initialTab ?? null)
  const [settings, setSettings] = useState({
    twilio_account_sid: '',
    twilio_auth_token: '',
    twilio_phone_number: '',
    base_url: '',
    anthropic_api_key: '',
    claude_model: 'auto',
    website_domain: '',
    wc_store_url: '',
    wc_consumer_key: '',
    wc_consumer_secret: '',
    myparcel_api_key: '',
    whatsapp_provider: '',
    meta_access_token: '',
    meta_app_secret: '',
    meta_phone_number_id: '',
    meta_waba_id: '',
    meta_verify_token: '',
    bee_hive_email: '',
    bee_hive_password: '',
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [showToken, setShowToken] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [showWcSecret, setShowWcSecret] = useState(false)
  const [showBeePassword, setShowBeePassword] = useState(false)
  const [showMyParcelKey, setShowMyParcelKey] = useState(false)
  const [webhookUrl, setWebhookUrl] = useState('')
  const [models, setModels] = useState<ModelOption[]>([])
  const [latestOpus, setLatestOpus] = useState<string | null>(null)
  const [tokenStats, setTokenStats] = useState<{
    total_input: number
    total_output: number
    total_calls: number
    by_type: { call_type: string; label: string; input_tokens: number; output_tokens: number; calls: number }[]
  } | null>(null)

  // Email accounts state
  interface EmailAccountForm {
    id?: number
    name: string
    enabled: number
    imap_host: string
    imap_port: number
    imap_user: string
    imap_password: string
    imap_mailbox: string
    reply_mailbox?: string | null
    order_error_mailbox?: string
    smtp_host: string
    signature_html?: string | null
    smtp_port: number
    smtp_user: string
    smtp_password: string
    from_name: string
  }
  const [emailAccounts, setEmailAccounts] = useState<EmailAccountForm[]>([])
  const [editingAccount, setEditingAccount] = useState<EmailAccountForm | null>(null)
  const [showImapPass, setShowImapPass] = useState(false)
  const [showSmtpPass, setShowSmtpPass] = useState(false)
  const [emailTesting, setEmailTesting] = useState<number | null>(null)
  const [emailTestResult, setEmailTestResult] = useState<{ accountId: number; imap: boolean; smtp: boolean; errors: string[] } | null>(null)

  // Template state
  interface TemplateVariant {
    language: string
    content_sid: string
    preview: string
  }
  interface TemplateForm {
    id?: number
    name: string
    description: string
    variables: { key: string; label: string }[]
    variants: TemplateVariant[]
  }
  const [templates, setTemplates] = useState<(TemplateForm & { id: number })[]>([])
  const [editingTemplate, setEditingTemplate] = useState<TemplateForm | null>(null)
  const [templateSaving, setTemplateSaving] = useState(false)
  const [templateError, setTemplateError] = useState<string | null>(null)

  const emptyTemplate: TemplateForm = {
    name: '', description: '', variables: [], variants: [{ language: 'nl', content_sid: '', preview: '' }],
  }

  async function fetchTemplates() {
    const res = await fetch('/api/templates')
    setTemplates(await res.json())
  }

  const router = useRouter()

  const emptyAccount: EmailAccountForm = {
    name: '',
    enabled: 1,
    imap_host: 'imap.gmail.com',
    imap_port: 993,
    imap_user: '',
    imap_password: '',
    imap_mailbox: 'INBOX',
    reply_mailbox: '',
    smtp_host: 'smtp.gmail.com',
    smtp_port: 587,
    smtp_user: '',
    smtp_password: '',
    from_name: 'SpeedRope Shop',
  }

  async function fetchEmailAccounts() {
    const res = await fetch('/api/email/accounts')
    setEmailAccounts(await res.json())
  }

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setWebhookUrl(`${window.location.origin}/api/twilio/webhook`)
    }
    Promise.all([
      fetch('/api/settings').then(r => r.json()),
      fetch('/api/token-usage').then(r => r.json()),
      fetch('/api/email/accounts').then(r => r.json()),
      fetch('/api/templates').then(r => r.json()),
    ]).then(([settingsData, tokenData, accountsData, templatesData]) => {
      setSettings(prev => ({ ...prev, ...settingsData }))
      setTokenStats(tokenData)
      setEmailAccounts(accountsData)
      setTemplates(templatesData)
      setLoading(false)
    })
    // Los van de rest: de Anthropic API kan traag of onbereikbaar zijn
    fetch('/api/models').then(r => r.json()).then(data => {
      setModels(data.models || [])
      setLatestOpus(data.latestOpus || null)
    }).catch(() => {})
  }, [])

  async function save() {
    setSaving(true)
    // Another App URL or WooCommerce URL asks for Face ID / Touch ID first
    const res = await withStepUp(() => fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    }))
    setSaving(false)
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({ error: '' }))
      alert(error === 'stepup_required' ? 'Niet bevestigd, de instellingen zijn niet opgeslagen.' : (error || 'Opslaan mislukt'))
      return
    }
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  async function logout() {
    await fetch('/api/auth', { method: 'DELETE' })
    router.push('/login')
  }

  const activeTabLabel = TABS.find(t => t.id === activeTab)?.label
  // On desktop the content panel is always visible, so default to first tab for rendering
  const contentTab = activeTab || 'whatsapp'

  return (
    <Sheet onClose={onClose} desktopWidth="md:w-[580px]" closeOnBackdrop={false}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-2">
            {/* Mobile: back button when inside a tab */}
            {activeTab && (
              <button
                onClick={() => setActiveTab(null)}
                aria-label="Terug"
                className="md:hidden w-11 h-11 -ml-3 -my-2 flex items-center justify-center text-text-tertiary hover:text-text-primary transition-colors"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <h2 className="text-text-primary font-semibold">
              {activeTab ? <span className="md:hidden">{activeTabLabel}</span> : null}
              <span className={activeTab ? 'hidden md:inline' : ''}>Instellingen</span>
            </h2>
          </div>
          <button onClick={onClose} aria-label="Sluiten" className="w-11 h-11 -mr-3 -my-2 flex items-center justify-center text-text-tertiary hover:text-text-primary transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="flex-1 flex items-center justify-center py-20">
            <Loader2 className="w-6 h-6 animate-spin text-accent" />
          </div>
        ) : (
          <div className="flex-1 flex min-h-0">
            {/* Tab sidebar — always visible on desktop, only when no tab selected on mobile */}
            <div className={`${activeTab ? 'hidden md:block' : ''} w-full md:w-[160px] shrink-0 md:border-r border-border py-2 overflow-y-auto`}>
              {TABS.map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center gap-2.5 px-4 py-3 md:py-2.5 text-sm transition-colors ${
                    contentTab === tab.id
                      ? 'md:text-accent md:bg-accent-subtle md:border-r-2 md:border-accent text-text-primary'
                      : 'text-text-tertiary hover:text-text-primary hover:bg-surface-2'
                  }`}
                >
                  {tab.icon}
                  <span className="flex-1 text-left">{tab.label}</span>
                  <ChevronRight className="w-4 h-4 md:hidden text-text-tertiary" />
                </button>
              ))}
            </div>

            {/* Tab content — always visible on desktop, only when tab selected on mobile */}
            <div className={`${activeTab ? '' : 'hidden md:block'} flex-1 overflow-y-auto p-5 space-y-4`}>

              {/* WhatsApp tab */}
              {contentTab === 'whatsapp' && (
                <>
                  <MetaWhatsAppSettings
                    values={settings}
                    onChange={(key, value) => setSettings(p => ({ ...p, [key]: value }))}
                  />
                  <div className="flex items-center justify-between pt-4 border-t border-border">
                    <h3 className="text-text-primary font-medium text-sm">Twilio WhatsApp{settings.whatsapp_provider === 'meta' ? ' (niet actief)' : ''}</h3>
                    <a
                      href="https://console.twilio.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 text-accent text-xs hover:underline"
                    >
                      Twilio Console <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <Field
                    label="Account SID"
                    id="twilio_sid"
                    value={settings.twilio_account_sid}
                    onChange={v => setSettings(p => ({ ...p, twilio_account_sid: v }))}
                    placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  />
                  <Field
                    label="Auth Token"
                    id="twilio_token"
                    value={settings.twilio_auth_token}
                    onChange={v => setSettings(p => ({ ...p, twilio_auth_token: v }))}
                    show={showToken}
                    onToggle={() => setShowToken(!showToken)}
                  />
                  <Field
                    label="WhatsApp Number (van)"
                    id="twilio_phone"
                    value={settings.twilio_phone_number}
                    onChange={v => setSettings(p => ({ ...p, twilio_phone_number: v }))}
                    placeholder="whatsapp:+14155238886"
                  />
                  <Field
                    label="App URL (voor bezorgstatus)"
                    id="base_url"
                    value={settings.base_url}
                    onChange={v => setSettings(p => ({ ...p, base_url: v }))}
                    placeholder="https://jouw-domein.com"
                  />
                  <div className="space-y-1.5">
                    <label className="text-text-tertiary text-xs font-medium">Webhook URL (kopieer naar Twilio)</label>
                    <div className="flex items-center gap-2 bg-surface-2 rounded-lg px-3 py-2">
                      <code className="text-accent text-xs flex-1 truncate">{webhookUrl}</code>
                      <button
                        onClick={() => navigator.clipboard.writeText(webhookUrl)}
                        className="h-10 -my-2 -mr-2 px-3 text-text-tertiary hover:text-text-primary text-xs shrink-0"
                      >
                        Kopieer
                      </button>
                    </div>
                    <p className="text-text-tertiary text-[11px]">Stel deze URL in als &quot;Incoming Message&quot; webhook in de Twilio WhatsApp Sandbox of je actieve nummer.</p>
                  </div>
                  {settings.base_url && (
                    <div className="space-y-1.5">
                      <label className="text-text-tertiary text-xs font-medium">Status Callback URL (voor bezorgd/gelezen)</label>
                      <div className="flex items-center gap-2 bg-surface-2 rounded-lg px-3 py-2">
                        <code className="text-accent text-xs flex-1 truncate">
                          {settings.base_url.replace(/\/$/, '')}/api/twilio/status
                        </code>
                        <button
                          onClick={() => navigator.clipboard.writeText(`${settings.base_url.replace(/\/$/, '')}/api/twilio/status`)}
                          className="h-10 -my-2 -mr-2 px-3 text-text-tertiary hover:text-text-primary text-xs shrink-0"
                        >
                          Kopieer
                        </button>
                      </div>
                      <p className="text-text-tertiary text-[11px]">Wordt automatisch meegestuurd bij elk uitgaand bericht voor bezorgd/gelezen status.</p>
                    </div>
                  )}
                  {settings.whatsapp_provider !== 'meta' && <RecoverMissed />}
                </>
              )}

              {/* Templates tab: via Meta its own templates, otherwise the Twilio Content SIDs */}
              {contentTab === 'templates' && settings.whatsapp_provider === 'meta' && <MetaTemplates />}
              {contentTab === 'templates' && settings.whatsapp_provider !== 'meta' && (
                <>
                  {editingTemplate ? (
                    <>
                      <div className="flex items-center gap-2">
                        <button onClick={() => setEditingTemplate(null)} aria-label="Terug" className="w-10 h-10 -ml-3 -my-2 flex items-center justify-center text-text-tertiary hover:text-text-primary">
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                        <h3 className="text-text-primary font-medium text-sm">
                          {editingTemplate.id ? 'Template bewerken' : 'Nieuwe template'}
                        </h3>
                      </div>

                      <Field label="Naam" id="tpl_name" value={editingTemplate.name} onChange={v => setEditingTemplate(p => p && ({ ...p, name: v }))} placeholder="Bijv. Bestelling verzonden" />
                      <Field label="Beschrijving" id="tpl_desc" value={editingTemplate.description} onChange={v => setEditingTemplate(p => p && ({ ...p, description: v }))} placeholder="Korte omschrijving" />

                      {/* Variables */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-text-tertiary text-xs font-medium">Variabelen</p>
                          <button
                            onClick={() => setEditingTemplate(p => p && ({
                              ...p,
                              variables: [...p.variables, { key: String(p.variables.length + 1), label: '' }],
                            }))}
                            className="flex items-center gap-1 text-xs text-accent hover:underline"
                          >
                            <Plus className="w-3 h-3" /> Toevoegen
                          </button>
                        </div>
                        {editingTemplate.variables.length === 0 && (
                          <p className="text-text-tertiary text-[11px]">
                            Geen variabelen. Het Twilio-template wordt zonder variabelen verstuurd en er wordt geen invoerveld getoond bij het versturen.
                          </p>
                        )}
                        {editingTemplate.variables.map((v, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <span className="text-text-tertiary text-xs w-8 shrink-0 text-center">{`{{${v.key}}}`}</span>
                            <input
                              value={v.label}
                              onChange={e => setEditingTemplate(p => {
                                if (!p) return p
                                const vars = [...p.variables]
                                vars[i] = { ...vars[i], label: e.target.value }
                                return { ...p, variables: vars }
                              })}
                              placeholder="Label (bijv. Klantnaam)"
                              className="flex-1 bg-surface-2 text-text-primary text-sm px-2 py-1.5 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary"
                            />
                            <button
                              onClick={() => setEditingTemplate(p => p && ({
                                ...p,
                                variables: p.variables.filter((_, j) => j !== i),
                              }))}
                              className="text-text-tertiary hover:text-danger p-1"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>

                      {/* Variants */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="text-text-tertiary text-xs font-medium">Taalvarianten</p>
                          <button
                            onClick={() => setEditingTemplate(p => p && ({
                              ...p,
                              variants: [...p.variants, { language: '', content_sid: '', preview: '' }],
                            }))}
                            className="flex items-center gap-1 text-xs text-accent hover:underline"
                          >
                            <Plus className="w-3 h-3" /> Variant toevoegen
                          </button>
                        </div>
                        {editingTemplate.variants.map((v, i) => (
                          <div key={i} className="bg-surface-2 rounded-lg p-3 space-y-2">
                            <div className="flex items-center gap-2">
                              <select
                                value={v.language}
                                onChange={e => setEditingTemplate(p => {
                                  if (!p) return p
                                  const variants = [...p.variants]
                                  variants[i] = { ...variants[i], language: e.target.value }
                                  return { ...p, variants }
                                })}
                                className="bg-surface-1 text-text-primary text-sm px-2 py-1.5 rounded-lg outline-none border border-border focus:border-accent"
                              >
                                <option value="">Kies taal...</option>
                                <option value="nl">Nederlands</option>
                                <option value="en">Engels</option>
                                <option value="de">Duits</option>
                                <option value="fr">Frans</option>
                                <option value="es">Spaans</option>
                                <option value="it">Italiaans</option>
                                <option value="pt">Portugees</option>
                                <option value="pl">Pools</option>
                                <option value="sv">Zweeds</option>
                                <option value="da">Deens</option>
                              </select>
                              {editingTemplate.variants.length > 1 && (
                                <button
                                  onClick={() => setEditingTemplate(p => p && ({
                                    ...p,
                                    variants: p.variants.filter((_, j) => j !== i),
                                  }))}
                                  className="ml-auto text-text-tertiary hover:text-danger p-1"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                            <label className="text-text-tertiary text-[11px] block">Content SID uit Twilio</label>
                            <input
                              value={v.content_sid}
                              onChange={e => setEditingTemplate(p => {
                                if (!p) return p
                                const variants = [...p.variants]
                                variants[i] = { ...variants[i], content_sid: e.target.value }
                                return { ...p, variants }
                              })}
                              placeholder="HX…"
                              className="w-full bg-surface-1 text-text-primary text-sm px-2 py-1.5 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary"
                            />
                            <label className="text-text-tertiary text-[11px] block">Previewtekst (alleen voor intern gebruik)</label>
                            <textarea
                              value={v.preview}
                              onChange={e => setEditingTemplate(p => {
                                if (!p) return p
                                const variants = [...p.variants]
                                variants[i] = { ...variants[i], preview: e.target.value }
                                return { ...p, variants }
                              })}
                              placeholder="Preview tekst met {{1}} placeholders"
                              rows={2}
                              className="w-full bg-surface-1 text-text-primary text-sm px-2 py-1.5 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary resize-none"
                            />
                          </div>
                        ))}
                      </div>

                      {templateError && (
                        <p className="text-danger text-xs bg-danger/10 rounded-lg px-3 py-2">{templateError}</p>
                      )}

                      <div className="flex gap-2 pt-1">
                        <button
                          onClick={async () => {
                            if (!editingTemplate.name) {
                              setTemplateError('Geef de template een naam.')
                              return
                            }
                            const incomplete = editingTemplate.variants.filter(v => !v.language || !v.content_sid)
                            if (incomplete.length > 0) {
                              setTemplateError('Elke taalvariant heeft zowel een taal als een Content SID nodig. Vul de lege variant aan of verwijder hem.')
                              return
                            }
                            setTemplateError(null)
                            setTemplateSaving(true)
                            const method = editingTemplate.id ? 'PATCH' : 'POST'
                            const url = editingTemplate.id ? `/api/templates/${editingTemplate.id}` : '/api/templates'
                            const res = await fetch(url, {
                              method,
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify(editingTemplate),
                            })
                            if (!res.ok) {
                              const data = await res.json().catch(() => ({}))
                              setTemplateError(data.error || 'Opslaan mislukt')
                              setTemplateSaving(false)
                              return
                            }
                            setTemplateError(null)
                            await fetchTemplates()
                            setEditingTemplate(null)
                            setTemplateSaving(false)
                          }}
                          disabled={templateSaving}
                          className="flex items-center gap-2 bg-accent text-white text-sm px-4 py-2 rounded-lg hover:bg-accent-hover transition-colors disabled:opacity-50"
                        >
                          {templateSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                          {editingTemplate.id ? 'Bijwerken' : 'Toevoegen'}
                        </button>
                        <button
                          onClick={() => setEditingTemplate(null)}
                          className="text-sm text-text-tertiary hover:text-text-primary px-4 py-2 rounded-lg hover:bg-surface-2 transition-colors"
                        >
                          Annuleren
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between">
                        <h3 className="text-text-primary font-medium text-sm">WhatsApp Templates</h3>
                        <button
                          onClick={() => setEditingTemplate({ ...emptyTemplate })}
                          className="h-10 -my-2 -mr-2 px-2 flex items-center gap-1.5 text-sm md:text-xs text-accent hover:underline"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Template toevoegen
                        </button>
                      </div>
                      <p className="text-text-tertiary text-[11px]">Beheer goedgekeurde WhatsApp templates voor berichten buiten het 24-uurs venster.</p>

                      {templates.length === 0 ? (
                        <div className="bg-surface-2 rounded-lg p-4 text-center">
                          <p className="text-text-tertiary text-sm">Geen templates geconfigureerd</p>
                          <button
                            onClick={() => setEditingTemplate({ ...emptyTemplate })}
                            className="mt-2 text-xs text-accent hover:underline"
                          >
                            Voeg je eerste template toe
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {templates.map(tpl => (
                            <div key={tpl.id} className="bg-surface-2 rounded-lg p-3 space-y-1">
                              <div className="flex items-center justify-between">
                                <div>
                                  <span className="text-text-primary text-sm font-medium">{tpl.name}</span>
                                  {tpl.description && <p className="text-text-tertiary text-xs">{tpl.description}</p>}
                                </div>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => setEditingTemplate({
                                      id: tpl.id,
                                      name: tpl.name,
                                      description: tpl.description || '',
                                      variables: tpl.variables,
                                      variants: tpl.variants.map((v: { language: string; content_sid: string; preview: string | null }) => ({
                                        language: v.language,
                                        content_sid: v.content_sid,
                                        preview: v.preview || '',
                                      })),
                                    })}
                                    className="w-10 h-10 flex items-center justify-center rounded-lg text-text-tertiary hover:text-text-primary hover:bg-surface-1 transition-colors"
                                    title="Bewerken"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={async () => {
                                      if (!confirm(`Template "${tpl.name}" verwijderen?`)) return
                                      await fetch(`/api/templates/${tpl.id}`, { method: 'DELETE' })
                                      await fetchTemplates()
                                    }}
                                    className="w-10 h-10 ml-3 flex items-center justify-center rounded-lg text-danger/70 hover:text-danger hover:bg-danger-subtle transition-colors"
                                    title="Verwijderen"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 text-xs text-text-tertiary">
                                <span>{tpl.variants.length} taal{tpl.variants.length !== 1 ? 'varianten' : 'variant'}</span>
                                <span>&middot;</span>
                                <span>{tpl.variants.map((v: { language: string }) => v.language.toUpperCase()).join(', ')}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}

              {/* Email tab */}
              {contentTab === 'email' && (
                <>
                  {editingAccount ? (
                    /* Account edit/create form */
                    <>
                      <div className="flex items-center gap-2">
                        <button onClick={() => { setEditingAccount(null); setShowImapPass(false); setShowSmtpPass(false) }} aria-label="Terug" className="w-10 h-10 -ml-3 -my-2 flex items-center justify-center text-text-tertiary hover:text-text-primary">
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                        <h3 className="text-text-primary font-medium text-sm">
                          {editingAccount.id ? 'Account bewerken' : 'Nieuw account'}
                        </h3>
                      </div>

                      <Field label="Naam" id="acc_name" value={editingAccount.name} onChange={v => setEditingAccount(p => p && ({ ...p, name: v }))} placeholder="Bijv. Google Workspace of Proton Mail" />
                      <Field label="Afzendernaam" id="acc_from_name" value={editingAccount.from_name} onChange={v => setEditingAccount(p => p && ({ ...p, from_name: v }))} placeholder="SpeedRope Shop" />

                      <div className="flex items-center justify-between">
                        <span className="text-text-tertiary text-xs font-medium">Actief</span>
                        <button
                          onClick={() => setEditingAccount(p => p && ({ ...p, enabled: p.enabled ? 0 : 1 }))}
                          className={`relative w-10 h-5 rounded-full transition-colors after:absolute after:-inset-3 after:content-[''] ${editingAccount.enabled ? 'bg-accent' : 'bg-border'}`}
                        >
                          <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${editingAccount.enabled ? 'left-5' : 'left-0.5'}`} />
                        </button>
                      </div>

                      <div className="space-y-3">
                        <p className="text-text-tertiary text-xs font-medium">IMAP (inkomend)</p>
                        <div className="grid grid-cols-2 gap-3">
                          <Field label="Host" id="acc_imap_host" value={editingAccount.imap_host} onChange={v => setEditingAccount(p => p && ({ ...p, imap_host: v }))} placeholder="imap.gmail.com" />
                          <Field label="Poort" id="acc_imap_port" value={String(editingAccount.imap_port)} onChange={v => setEditingAccount(p => p && ({ ...p, imap_port: parseInt(v) || 993 }))} placeholder="993" />
                        </div>
                        <Field label="Gebruiker" id="acc_imap_user" value={editingAccount.imap_user} onChange={v => setEditingAccount(p => p && ({ ...p, imap_user: v }))} placeholder="help@speedropeshop.com" />
                        <Field label="Wachtwoord" id="acc_imap_password" value={editingAccount.imap_password} onChange={v => setEditingAccount(p => p && ({ ...p, imap_password: v }))} show={showImapPass} onToggle={() => setShowImapPass(!showImapPass)} />
                        <Field label="Mappen" id="acc_imap_mailbox" value={editingAccount.imap_mailbox ?? 'INBOX'} onChange={v => setEditingAccount(p => p && ({ ...p, imap_mailbox: v }))} placeholder="Labels/Customer service, Labels/Return Request" />
                        <p className="text-text-tertiary text-xs">Alle nieuwe mail in deze mappen komt in de app. Meerdere mappen scheiden met een komma. Proton Bridge: <code>Folders/Naam</code> of <code>Labels/Naam</code>. Een nieuwe map begint vanaf nu: mail die er al in staat komt niet mee. Gebruik &quot;Test&quot; om de beschikbare mappen te zien.</p>
                        <Field label="Antwoorden van klanten uit" id="acc_reply_mailbox" value={editingAccount.reply_mailbox ?? ''} onChange={v => setEditingAccount(p => p && ({ ...p, reply_mailbox: v }))} placeholder="INBOX (leeg = uit)" />
                        <p className="text-text-tertiary text-xs">Voor antwoorden die het label niet krijgen, bijvoorbeeld omdat de klant naar een ander adres antwoordt. Uit deze map komt alleen mail van klanten met wie al een gesprek loopt. Hier wordt niets op gelezen gezet.</p>
                        <Field label="Map met orderfouten" id="acc_order_error_mailbox" value={editingAccount.order_error_mailbox ?? ''} onChange={v => setEditingAccount(p => p && ({ ...p, order_error_mailbox: v }))} placeholder="Labels/Order Error" />
                        <p className="text-text-tertiary text-xs">Foutmeldingen van het fulfilmentcentrum uit deze map verschijnen als orderfout tussen de gesprekken. Alleen lezen. Leeg = uit.</p>
                      </div>

                      <div className="space-y-3">
                        <p className="text-text-tertiary text-xs font-medium">SMTP (uitgaand)</p>
                        <div className="grid grid-cols-2 gap-3">
                          <Field label="Host" id="acc_smtp_host" value={editingAccount.smtp_host} onChange={v => setEditingAccount(p => p && ({ ...p, smtp_host: v }))} placeholder="smtp.gmail.com" />
                          <Field label="Poort" id="acc_smtp_port" value={String(editingAccount.smtp_port)} onChange={v => setEditingAccount(p => p && ({ ...p, smtp_port: parseInt(v) || 587 }))} placeholder="587" />
                        </div>
                        <Field label="Gebruiker" id="acc_smtp_user" value={editingAccount.smtp_user} onChange={v => setEditingAccount(p => p && ({ ...p, smtp_user: v }))} placeholder="help@speedropeshop.com" />
                        <Field label="Wachtwoord" id="acc_smtp_password" value={editingAccount.smtp_password} onChange={v => setEditingAccount(p => p && ({ ...p, smtp_password: v }))} show={showSmtpPass} onToggle={() => setShowSmtpPass(!showSmtpPass)} />
                      </div>

                      <SignatureEditor
                        value={editingAccount.signature_html ?? ''}
                        onChange={html => setEditingAccount(p => p && ({ ...p, signature_html: html }))}
                      />

                      <div className="flex gap-2 pt-1">
                        <button
                          onClick={async () => {
                            const method = editingAccount.id ? 'PUT' : 'POST'
                            const payload = editingAccount.id ? editingAccount : { ...editingAccount }
                            // A new account or another mail server asks for Face ID / Touch ID first
                            const res = await withStepUp(() => fetch('/api/email/accounts', {
                              method,
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify(payload),
                            }))
                            if (!res.ok) {
                              const { error } = await res.json().catch(() => ({ error: '' }))
                              alert(error === 'stepup_required' ? 'Niet bevestigd, het account is niet opgeslagen.' : (error || 'Opslaan mislukt'))
                              return
                            }
                            await fetchEmailAccounts()
                            setEditingAccount(null)
                            setShowImapPass(false)
                            setShowSmtpPass(false)
                          }}
                          className="flex items-center gap-2 bg-accent text-white text-sm px-4 py-2 rounded-lg hover:bg-accent-hover transition-colors"
                        >
                          <Save className="w-3.5 h-3.5" />
                          {editingAccount.id ? 'Bijwerken' : 'Toevoegen'}
                        </button>
                        <button
                          onClick={() => { setEditingAccount(null); setShowImapPass(false); setShowSmtpPass(false) }}
                          className="text-sm text-text-tertiary hover:text-text-primary px-4 py-2 rounded-lg hover:bg-surface-2 transition-colors"
                        >
                          Annuleren
                        </button>
                      </div>
                    </>
                  ) : (
                    /* Account list */
                    <>
                      <div className="flex items-center justify-between">
                        <h3 className="text-text-primary font-medium text-sm">Email Accounts</h3>
                        <button
                          onClick={() => setEditingAccount({ ...emptyAccount })}
                          className="h-10 -my-2 -mr-2 px-2 flex items-center gap-1.5 text-sm md:text-xs text-accent hover:underline"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Account toevoegen
                        </button>
                      </div>
                      <p className="text-text-tertiary text-[11px]">Koppel meerdere email accounts (bijv. Google Workspace en Proton Mail).</p>

                      {emailAccounts.length === 0 ? (
                        <div className="bg-surface-2 rounded-lg p-4 text-center">
                          <p className="text-text-tertiary text-sm">Geen email accounts geconfigureerd</p>
                          <button
                            onClick={() => setEditingAccount({ ...emptyAccount })}
                            className="mt-2 text-xs text-accent hover:underline"
                          >
                            Voeg je eerste account toe
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {emailAccounts.map(acc => (
                            <div key={acc.id} className="bg-surface-2 rounded-lg p-3 space-y-2">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <Mail className="w-4 h-4 text-text-tertiary" />
                                  <span className="text-text-primary text-sm font-medium">{acc.name}</span>
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${acc.enabled ? 'bg-green-500/20 text-green-400' : 'bg-border text-text-tertiary'}`}>
                                    {acc.enabled ? 'Actief' : 'Inactief'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => {
                                      setEditingAccount({ ...acc })
                                      setShowImapPass(false)
                                      setShowSmtpPass(false)
                                    }}
                                    className="w-10 h-10 flex items-center justify-center rounded-lg text-text-tertiary hover:text-text-primary hover:bg-surface-1 transition-colors"
                                    title="Bewerken"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={async () => {
                                      if (!confirm(`Account "${acc.name}" verwijderen?`)) return
                                      await fetch('/api/email/accounts', {
                                        method: 'DELETE',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ id: acc.id }),
                                      })
                                      await fetchEmailAccounts()
                                      setEmailTestResult(null)
                                    }}
                                    className="w-10 h-10 ml-3 flex items-center justify-center rounded-lg text-danger/70 hover:text-danger hover:bg-danger-subtle transition-colors"
                                    title="Verwijderen"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                              <p className="text-text-tertiary text-xs">{acc.imap_user}{acc.imap_mailbox && acc.imap_mailbox !== 'INBOX' ? ` · ${acc.imap_mailbox}` : ''}{acc.reply_mailbox ? ` · antwoorden uit ${acc.reply_mailbox}` : ''}</p>
                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  onClick={async () => {
                                    setEmailTesting(acc.id!)
                                    setEmailTestResult(null)
                                    try {
                                      const res = await fetch('/api/email/test', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ accountId: acc.id }),
                                      })
                                      const result = await res.json()
                                      setEmailTestResult({ ...result, accountId: acc.id })
                                    } catch {
                                      setEmailTestResult({ accountId: acc.id!, imap: false, smtp: false, errors: ['Test mislukt'] })
                                    }
                                    setEmailTesting(null)
                                  }}
                                  disabled={emailTesting === acc.id}
                                  className="h-10 flex items-center gap-1.5 text-sm md:text-xs bg-surface-1 text-text-primary px-4 rounded-lg hover:bg-border transition-colors disabled:opacity-50"
                                >
                                  {emailTesting === acc.id ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                                  Test
                                </button>
                                <button
                                  onClick={async () => {
                                    await fetch('/api/email/accounts', {
                                      method: 'PUT',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ id: acc.id, enabled: acc.enabled ? 0 : 1 }),
                                    })
                                    await fetchEmailAccounts()
                                  }}
                                  className="h-10 px-4 rounded-lg border border-border text-sm md:text-xs text-text-primary hover:bg-surface-1"
                                >
                                  {acc.enabled ? 'Deactiveren' : 'Activeren'}
                                </button>
                                {emailTestResult && emailTestResult.accountId === acc.id && (
                                  <div className="text-xs">
                                    <span className={emailTestResult.imap ? 'text-green-400' : 'text-danger'}>
                                      IMAP: {emailTestResult.imap ? '✓' : '✗'}
                                    </span>
                                    {' · '}
                                    <span className={emailTestResult.smtp ? 'text-green-400' : 'text-danger'}>
                                      SMTP: {emailTestResult.smtp ? '✓' : '✗'}
                                    </span>
                                    {emailTestResult.errors.length > 0 && (
                                      <span className="text-danger ml-1">{emailTestResult.errors.join(', ')}</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}

              {/* Claude tab */}
              {contentTab === 'claude' && (
                <>
                  <div className="flex items-center justify-between">
                    <h3 className="text-text-primary font-medium text-sm">Anthropic Claude</h3>
                    <a
                      href="https://console.anthropic.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 text-accent text-xs hover:underline"
                    >
                      Anthropic Console <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <Field
                    label="API Key"
                    id="anthropic_key"
                    value={settings.anthropic_api_key}
                    onChange={v => setSettings(p => ({ ...p, anthropic_api_key: v }))}
                    show={showKey}
                    onToggle={() => setShowKey(!showKey)}
                    placeholder="sk-ant-..."
                  />
                  <div className="space-y-1.5">
                    <label className="text-text-tertiary text-xs font-medium">AI Model</label>
                    <select
                      value={settings.claude_model}
                      onChange={e => setSettings(p => ({ ...p, claude_model: e.target.value }))}
                      className="w-full bg-surface-2 text-text-primary text-sm px-3 py-2 rounded-lg outline-none border border-border focus:border-accent"
                    >
                      <option value="auto">
                        Automatisch: nieuwste Opus{latestOpus ? ` (nu ${models.find(m => m.id === latestOpus)?.name || latestOpus})` : ''}
                      </option>
                      {/* Vastgezet model dat niet (meer) in de lijst staat toch tonen */}
                      {settings.claude_model !== 'auto' && !models.some(m => m.id === settings.claude_model) && (
                        <option value={settings.claude_model}>{settings.claude_model}</option>
                      )}
                      {models.map(m => (
                        <option key={m.id} value={m.id}>{m.name} (vastzetten)</option>
                      ))}
                    </select>
                    <p className="text-text-tertiary text-[11px]">
                      Automatisch schakelt vanzelf over zodra Anthropic een nieuwere Opus uitbrengt. Kies een specifiek model om het vast te zetten.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-text-tertiary text-xs font-medium">Website voor live opzoeken</label>
                    <input
                      value={settings.website_domain}
                      onChange={e => setSettings(p => ({ ...p, website_domain: e.target.value.trim() }))}
                      placeholder="speedropeshop.com"
                      className="w-full bg-surface-2 text-text-primary text-sm px-3 py-2 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary"
                    />
                    <p className="text-text-tertiary text-[11px]">
                      Claude zoekt bij het opstellen van een antwoord alleen op dit domein naar product-info, FAQ en hulpartikelen.
                    </p>
                  </div>

                  <hr className="border-border" />

                  {/* Token Usage */}
                  <h3 className="text-text-primary font-medium text-sm flex items-center gap-2">
                    <BarChart3 className="w-4 h-4" />
                    Tokengebruik
                  </h3>
                  {tokenStats && (tokenStats.total_input > 0 || tokenStats.total_output > 0) ? (
                    <>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="bg-surface-2 rounded-lg px-3 py-2 text-center">
                          <p className="text-accent text-sm font-mono font-semibold">{tokenStats.total_input.toLocaleString('nl-NL')}</p>
                          <p className="text-text-tertiary text-[11px] mt-0.5">Invoer tokens</p>
                        </div>
                        <div className="bg-surface-2 rounded-lg px-3 py-2 text-center">
                          <p className="text-accent text-sm font-mono font-semibold">{tokenStats.total_output.toLocaleString('nl-NL')}</p>
                          <p className="text-text-tertiary text-[11px] mt-0.5">Uitvoer tokens</p>
                        </div>
                        <div className="bg-surface-2 rounded-lg px-3 py-2 text-center">
                          <p className="text-accent text-sm font-mono font-semibold">{(tokenStats.total_input + tokenStats.total_output).toLocaleString('nl-NL')}</p>
                          <p className="text-text-tertiary text-[11px] mt-0.5">Totaal</p>
                        </div>
                      </div>
                      <div className="space-y-1">
                        {tokenStats.by_type.map(row => (
                          <div key={row.call_type} className="flex items-center justify-between text-xs px-1">
                            <span className="text-text-tertiary">{row.label}</span>
                            <span className="text-text-primary font-mono">
                              {(row.input_tokens + row.output_tokens).toLocaleString('nl-NL')}
                              <span className="text-text-tertiary ml-1">({row.calls}×)</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="text-text-tertiary text-xs">Nog geen tokengebruik geregistreerd.</p>
                  )}

                  <hr className="border-border" />
                  <ConfidenceOverview />
                </>
              )}

              {/* WooCommerce tab */}
              {contentTab === 'woocommerce' && (
                <>
                  <h3 className="text-text-primary font-medium text-sm">WooCommerce</h3>
                  <Field
                    label="Winkel URL"
                    id="wc_store_url"
                    value={settings.wc_store_url}
                    onChange={v => setSettings(p => ({ ...p, wc_store_url: v }))}
                    placeholder="https://jouw-winkel.nl"
                  />
                  <Field
                    label="Consumer Key"
                    id="wc_consumer_key"
                    value={settings.wc_consumer_key}
                    onChange={v => setSettings(p => ({ ...p, wc_consumer_key: v }))}
                    placeholder="ck_..."
                  />
                  <Field
                    label="Consumer Secret"
                    id="wc_consumer_secret"
                    value={settings.wc_consumer_secret}
                    onChange={v => setSettings(p => ({ ...p, wc_consumer_secret: v }))}
                    show={showWcSecret}
                    onToggle={() => setShowWcSecret(!showWcSecret)}
                    placeholder="cs_..."
                  />

                  <hr className="border-border" />

                  <div className="flex items-center justify-between">
                    <h3 className="text-text-primary font-medium text-sm flex items-center gap-2">
                      <Truck className="w-4 h-4" />
                      MyParcel
                    </h3>
                    <a
                      href="https://app.myparcel.nl/settings/general/api"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 text-accent text-xs hover:underline"
                    >
                      API keys <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <Field
                    label="API Key"
                    id="myparcel_api_key"
                    value={settings.myparcel_api_key}
                    onChange={v => setSettings(p => ({ ...p, myparcel_api_key: v }))}
                    show={showMyParcelKey}
                    onToggle={() => setShowMyParcelKey(!showMyParcelKey)}
                    placeholder="••••••••"
                  />
                  <p className="text-text-tertiary text-[11px]">Vul je MyParcel API key in om labels aan te maken vanuit de bestellingen popup.</p>

                  <hr className="border-border" />

                  <h3 className="text-text-primary font-medium text-sm flex items-center gap-2">
                    <Truck className="w-4 h-4" />
                    Fulfilment (Bee Hive)
                  </h3>
                  <Field
                    label="E-mail"
                    id="bee_hive_email"
                    value={settings.bee_hive_email}
                    onChange={v => setSettings(p => ({ ...p, bee_hive_email: v }))}
                    placeholder="naam@speedropeshop.com"
                  />
                  <Field
                    label="Wachtwoord"
                    id="bee_hive_password"
                    value={settings.bee_hive_password}
                    onChange={v => setSettings(p => ({ ...p, bee_hive_password: v }))}
                    show={showBeePassword}
                    onToggle={() => setShowBeePassword(!showBeePassword)}
                    placeholder="••••••••"
                  />
                  <p className="text-text-tertiary text-[11px]">De app kijkt elke 15 minuten in Bee Hive of er retouren zijn verwerkt (alleen lezen) en toont ze bij de klant.</p>
                </>
              )}

              {/* General tab */}
              {contentTab === 'general' && (
                <>
                  <section className="space-y-4">
                    <h3 className="text-text-primary font-medium text-sm">Meldingen</h3>
                    <NotificationsSettings />
                  </section>

                  <hr className="border-border" />

                  <section className="space-y-4">
                    <h3 className="text-text-primary font-medium text-sm">Beveiliging</h3>
                    <SecuritySettings />
                  </section>
                </>
              )}

            </div>
          </div>
        )}

        {/* Footer: on mobile Opslaan full width on top, the rest spread out below it */}
        <div className="px-5 py-3 md:py-4 border-t border-border flex flex-col-reverse gap-2 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center justify-between md:justify-start md:gap-5">
            <button
              onClick={onOpenLogs}
              className="h-10 flex items-center gap-2 text-text-tertiary hover:text-text-primary text-sm transition-colors"
            >
              <ScrollText className="w-4 h-4" />
              Logs
            </button>
            <span className="text-text-tertiary text-xs md:order-last" title="Versie en commit van deze build">
              v{process.env.NEXT_PUBLIC_APP_VERSION} · {process.env.NEXT_PUBLIC_GIT_SHA}
            </span>
            <button
              onClick={logout}
              className="h-10 flex items-center gap-2 text-text-tertiary hover:text-danger text-sm transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Uitloggen
            </button>
          </div>
          {/* Deze knop slaat alleen de instellingen op, niet het open sub-formulier.
              Zichtbaar laten staan tijdens het bewerken van een template of account
              geeft een '✓ Opgeslagen' terwijl die wijzigingen juist verloren gaan. */}
          {editingTemplate || editingAccount ? (
            <span className="hidden md:inline text-text-tertiary text-xs">
              Gebruik de knop onderaan het formulier om op te slaan
            </span>
          ) : (
            <button
              onClick={save}
              disabled={saving}
              className="h-11 md:h-auto w-full md:w-auto flex items-center justify-center gap-2 bg-accent disabled:opacity-50 text-white text-sm font-medium px-5 md:py-2 rounded-lg hover:bg-accent-hover transition-colors"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : saved ? (
                '✓ Opgeslagen'
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  Opslaan
                </>
              )}
            </button>
          )}
        </div>
    </Sheet>
  )
}
