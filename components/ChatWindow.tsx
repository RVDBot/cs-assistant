'use client'

import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { Send, Languages, ChevronDown, User, Check, CheckCheck, Loader2, ArrowLeft, BookOpen, FileText, Settings as SettingsIcon, Package, Mail, MessageSquare, Merge, Paperclip, Archive, FileStack, AlertTriangle, Download, X, Sparkles, MoreVertical, ListPlus, Clock, Smile, Reply } from 'lucide-react'
import { statusInfo, statusErrorText } from '@/lib/message-status'
import { parseDbDate } from '@/lib/utils'
import OrdersModal from '@/components/OrdersModal'
import Sheet from '@/components/Sheet'
import TodoSheet from '@/components/TodoSheet'
import MonsterAvatar from '@/components/MonsterAvatar'
import PhotoAlbum from '@/components/PhotoAlbum'
import Lightbox, { type LightboxItem } from '@/components/Lightbox'
import { safeServeType, UPLOAD_TYPES, UPLOAD_ACCEPT } from '@/lib/file-types'
import dynamic from 'next/dynamic'
import { albumRoles, imageItems, isPhotoLabel, isFileLabel } from '@/lib/album'
import EmailFrame from '@/components/EmailFrame'
import ReturnCard, { type ReturnItem } from '@/components/ReturnCard'
import { formatTime, getLanguageName, formatPhone, formatContactName, formatFileSize } from '@/lib/utils'

// pdf.js is big: only loaded when a pdf is opened in the app
const PdfViewer = dynamic(() => import('@/components/PdfViewer'), { ssr: false })

/** Installed as an app (no browser bar): a pdf opened as a page could not be closed there. */
function runsAsApp(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

interface Message {
  id: number
  conversation_id: number
  direction: 'inbound' | 'outbound'
  content: string
  content_dutch: string | null
  content_customer_lang: string | null
  language: string | null
  sent_at: string
  status: string
  reactions: string
  channel?: 'whatsapp' | 'email'
  email_subject?: string | null
  email_html?: string | null
  email_cc?: string | null
  email_attachments?: string | null
  media_url?: string | null
  template_id?: number | null
  status_at?: string | null
  status_error?: string | null
  twilio_sid?: string | null
  reply_to?: string | null
  /** A message held for its 20 seconds (status 'held'): how long it can still be taken back */
  send_in_ms?: number
}

interface Conversation {
  id: number
  customer_phone: string | null
  customer_email: string | null
  customer_name: string | null
  detected_language: string
  unread_count: number
  is_archived: number
  last_inbound_at: string | null
}

interface Template {
  id: number
  name: string
  description: string | null
  /** source: a data point filled in from the customer's newest order (Meta templates) */
  variables: { key: string; label: string; source?: string | null }[]
  variants: { language: string; content_sid: string; preview: string | null; button?: string | null }[]
}

/** A sent or received file (a pdf, say) in a bubble: icon, name and kind, opens on click. */
function FileCard({ href, name, contentType, outbound, onOpen }: {
  href: string; name: string; contentType: string; outbound: boolean; onOpen?: (e: React.MouseEvent) => void
}) {
  const kind = contentType === 'application/pdf' ? 'PDF' : (name.includes('.') ? name.split('.').pop()!.toUpperCase().slice(0, 5) : 'Bestand')
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={onOpen} title={`${name} openen`}
      className={`flex items-center gap-3 rounded-lg p-2 pr-3 min-w-[220px] max-w-full no-underline transition-colors ${outbound ? 'bg-white/15 hover:bg-white/25' : 'bg-surface-2 hover:bg-border'}`}>
      <span className={`w-10 h-10 shrink-0 rounded-md flex items-center justify-center ${outbound ? 'bg-white/20 text-white' : 'bg-danger-subtle text-danger'}`}>
        <FileText className="w-5 h-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block text-sm font-medium truncate ${outbound ? 'text-white' : 'text-text-primary'}`}>{name}</span>
        <span className={`block text-[11px] ${outbound ? 'text-white/70' : 'text-text-tertiary'}`}>{kind} · Openen</span>
      </span>
    </a>
  )
}

function EmailCc({ cc }: { cc: Array<{ address: string; name: string }> }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="text-[11px] text-text-tertiary">
      <button onClick={() => setOpen(!open)} className="flex items-center gap-1 hover:text-text-primary">
        CC: {cc.length} ontvanger{cc.length > 1 ? 's' : ''}
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-0.5 pl-1">
          {cc.map((c, i) => (
            <div key={i}>{c.name ? `${c.name} <${c.address}>` : c.address}</div>
          ))}
        </div>
      )}
    </div>
  )
}

export interface StoredMedia {
  id: string
  contentType: string
  name: string
}

const NO_MEDIA: StoredMedia[] = []

interface Props {
  conversationId: number | null
  onConversationLoad?: (conv: Conversation) => void
  onMessageSent?: () => void
  /** Stored attachments (the invoice pdf) for this conversation; kept by the page so the AI panel sends them too */
  attachedMedia?: StoredMedia[]
  onAttachedMediaChange?: (update: (prev: StoredMedia[]) => StoredMedia[]) => void
  onChannelChange?: (channel: 'whatsapp' | 'email') => void
  onBack?: () => void
  onOpenSettings?: () => void
  onOpenContext?: () => void
  onOpenKnowledge?: () => void
  /** Called after archiving, so the page can offer an undo */
  onArchived?: (conversationId: number) => void
  /** Mobile: open the AI assistant sheet */
  onOpenAI?: () => void
  /** Shown above the messages, e.g. the order-error card */
  header?: React.ReactNode
  /** An AI answer taken back within its 20 seconds: back into the AI panel */
  onRestoreAnswer?: (answer: { dutch: string; customerLang: string }) => void
}

export default function ChatWindow({ conversationId, onConversationLoad, onMessageSent, attachedMedia = NO_MEDIA, onAttachedMediaChange, onChannelChange, onBack, onOpenSettings, onOpenContext, onOpenKnowledge, onArchived, onOpenAI, header, onRestoreAnswer }: Props) {
  const [messages, setMessages] = useState<Message[]>([])
  const [conversation, setConversation] = useState<Conversation | null>(null)
  const [loading, setLoading] = useState(false)
  const [showTranslation, setShowTranslation] = useState<Record<number, boolean>>({})
  const [editingName, setEditingName] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [manualText, setManualText] = useState('')
  const [sending, setSending] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const [showOrders, setShowOrders] = useState(false)
  // WhatsApp via Meta: reactions, replying to a specific message, blue ticks and "typt…"
  const [provider, setProvider] = useState<'twilio' | 'meta'>('twilio')
  const [replyTo, setReplyTo] = useState<{ sid: string; text: string } | null>(null)
  const [reactPickerFor, setReactPickerFor] = useState<number | null>(null)
  const lastTypingAt = useRef(0)
  const [showTodo, setShowTodo] = useState(false)
  const [orderCount, setOrderCount] = useState<number>(0)
  const [sendChannel, setSendChannel] = useState<'whatsapp' | 'email'>('whatsapp')
  const [showMerge, setShowMerge] = useState(false)
  const [mergeList, setMergeList] = useState<Conversation[]>([])
  const [mergeSearch, setMergeSearch] = useState('')
  const [merging, setMerging] = useState(false)
  const [mergeConfirmId, setMergeConfirmId] = useState<number | null>(null)
  const [templates, setTemplates] = useState<Template[]>([])
  const [selectedTemplate, setSelectedTemplate] = useState<Template | null>(null)
  const [templateVars, setTemplateVars] = useState<Record<string, string>>({})
  // Where each filled-in value came from ("Uit bestelling COM123"), or why it is empty
  const [templateNotes, setTemplateNotes] = useState<Record<string, string>>({})
  const [loadingTemplateValues, setLoadingTemplateValues] = useState(false)
  const pickedTemplateId = useRef<number | null>(null)
  const [sendingTemplate, setSendingTemplate] = useState(false)
  const [windowTimeLeft, setWindowTimeLeft] = useState<number | null>(null)
  const [lightbox, setLightbox] = useState<{ items: LightboxItem[]; start: number } | null>(null)
  const [pdfView, setPdfView] = useState<{ src: string; filename: string } | null>(null)
  // In the app a pdf opens in the in-app viewer (with a close button); in a browser in a
  // new tab, with the browser's own viewer (search, print)
  const openPdf = (e: React.MouseEvent, src: string, filename: string) => {
    if (!runsAsApp()) return
    e.preventDefault()
    setPdfView({ src, filename })
  }
  // Files being uploaded: a dropped or picked file is stored right away, so the AI panel sees it
  // (and reads a pdf) and sends it with its answer, just like the reply box
  const [uploads, setUploads] = useState<{ key: string; name: string }[]>([])
  const currentConvId = useRef(conversationId)
  currentConvId.current = conversationId
  // Files that cannot be sent (a Word file, an iPhone HEIC photo): said, not silently dropped
  const [attachNote, setAttachNote] = useState<string | null>(null)
  // Attachments already stored on the server (the invoice pdf), sent along as media
  const setAttachedMedia = (update: StoredMedia[] | ((prev: StoredMedia[]) => StoredMedia[])) =>
    onAttachedMediaChange?.(typeof update === 'function' ? update : () => update)
  const [dragging, setDragging] = useState(false)
  // Held messages: when each really goes out (local clock, from the server's time left), a clock
  // that ticks while one waits, and a note when taking back came too late
  const holdDeadlines = useRef<Record<number, number>>({})
  const [now, setNow] = useState(() => Date.now())
  const [undoing, setUndoing] = useState<number | null>(null)
  const [undoNote, setUndoNote] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const prevMessagesLength = useRef(0)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  async function toggleArchive() {
    if (!conversation) return
    const archive = !conversation.is_archived
    await fetch(`/api/conversations/${conversation.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_archived: archive }),
    })
    onMessageSent?.()
    if (archive) {
      onArchived?.(conversation.id)
      onBack?.()
    }
  }
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Calculate WhatsApp 24h window remaining time
  useEffect(() => {
    function calcWindow() {
      if (!conversation?.customer_phone || !conversation.last_inbound_at) {
        setWindowTimeLeft(null)
        return
      }
      const lastInbound = new Date(conversation.last_inbound_at + 'Z').getTime()
      const windowEnd = lastInbound + 24 * 60 * 60 * 1000
      const remaining = windowEnd - Date.now()
      setWindowTimeLeft(remaining)
    }
    calcWindow()
    const interval = setInterval(calcWindow, 60_000)
    return () => clearInterval(interval)
  }, [conversation?.id, conversation?.last_inbound_at, conversation?.customer_phone])

  // Fetch templates when window is expired or warning
  useEffect(() => {
    if (windowTimeLeft !== null && windowTimeLeft < 2 * 60 * 60 * 1000) {
      fetch('/api/templates').then(r => r.json()).then(setTemplates).catch(() => {})
    }
  }, [windowTimeLeft !== null && windowTimeLeft < 2 * 60 * 60 * 1000])

  const windowExpired = windowTimeLeft !== null && windowTimeLeft <= 0
  const windowWarning = windowTimeLeft !== null && windowTimeLeft > 0 && windowTimeLeft < 2 * 60 * 60 * 1000

  function formatTimeRemaining(ms: number) {
    const totalMinutes = Math.ceil(ms / 60_000)
    const h = Math.floor(totalMinutes / 60)
    const m = totalMinutes % 60
    if (h > 0) return `${h}u ${m}m`
    return `${m}m`
  }

  /** Picks a template; variables that stand for a data point are filled in from the newest order. */
  async function pickTemplate(tpl: Template | null) {
    setSelectedTemplate(tpl)
    setTemplateVars({})
    setTemplateNotes({})
    pickedTemplateId.current = tpl?.id ?? null
    if (!tpl || !conversation || !tpl.variables.some(v => v.source)) return
    setLoadingTemplateValues(true)
    try {
      const res = await fetch(`/api/meta-templates/${tpl.id}/values?conversation_id=${conversation.id}`)
      const data = await res.json().catch(() => ({}))
      // Another template picked meanwhile: these values are not for it
      if (pickedTemplateId.current !== tpl.id || !res.ok) return
      // What the team already typed stays
      setTemplateVars(prev => ({ ...(data.values || {}), ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v.trim())) }))
      setTemplateNotes(data.notes || {})
    } catch {
      // No values: the team types them
    } finally {
      if (pickedTemplateId.current === tpl.id) setLoadingTemplateValues(false)
    }
  }

  async function sendTemplate() {
    if (!conversation || !selectedTemplate || sendingTemplate) return
    setSendingTemplate(true)
    try {
      const res = await fetch('/api/messages/template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: conversation.id,
          template_id: selectedTemplate.id,
          variables: templateVars,
        }),
      })
      if (res.ok) {
        pickTemplate(null)
        onMessageSent?.()
        await load()
      } else {
        const data = await res.json().catch(() => ({}))
        alert(`Template versturen mislukt: ${data.error || 'Onbekende fout'}`)
      }
    } catch (e) {
      alert(`Template versturen mislukt: ${e instanceof Error ? e.message : 'Netwerkfout'}`)
    }
    setSendingTemplate(false)
  }

  const load = useCallback(async () => {
    if (!conversationId) return
    try {
      const res = await fetch(`/api/conversations/${conversationId}`)
      if (!res.ok) return
      const data = await res.json()
      setConversation(data.conversation)
      const deadlines: Record<number, number> = {}
      for (const m of data.messages as Message[]) {
        if (m.status === 'held' && typeof m.send_in_ms === 'number') deadlines[m.id] = Date.now() + m.send_in_ms
      }
      holdDeadlines.current = deadlines
      setNow(Date.now())
      setMessages(data.messages)
      setProvider(data.provider === 'meta' ? 'meta' : 'twilio')
      onConversationLoad?.(data.conversation)
      // The owner is looking at it: blue ticks for the customer (the server sends them once per message)
      if (data.provider === 'meta' && document.visibilityState === 'visible') {
        fetch('/api/whatsapp/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversation_id: data.conversation.id }) }).catch(() => {})
      }
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }, [conversationId, onConversationLoad])

  const [returns, setReturns] = useState<ReturnItem[]>([])
  const loadReturns = useCallback(() => {
    if (!conversationId) return
    fetch(`/api/returns?conversation=${conversationId}`)
      .then(r => (r.ok ? r.json() : []))
      .then((data: ReturnItem[]) => setReturns(data))
      .catch(() => {})
  }, [conversationId])
  useEffect(() => {
    setReturns([])
    loadReturns()
  }, [loadReturns])

  // Set default channel when conversation changes
  useEffect(() => {
    if (!conversation) return
    let ch: 'whatsapp' | 'email'
    if (conversation.customer_phone && conversation.customer_email) {
      ch = 'whatsapp' // Rubens voorkeur
    } else if (conversation.customer_email) {
      ch = 'email'
    } else {
      ch = 'whatsapp'
    }
    setSendChannel(ch)
    onChannelChange?.(ch)
  }, [conversation?.id])

  useEffect(() => {
    if (!conversationId) return
    setLoading(true)
    setMessages([])
    setConversation(null)
    setOrderCount(0)
    setShowMerge(false)
    pickTemplate(null)
    setReplyTo(null)
    setReactPickerFor(null)
    load()
    // Fetch order count from DB (no WC API call)
    fetch(`/api/orders?conversation_id=${conversationId}&count=1`)
      .then(r => r.json())
      .then(d => setOrderCount(d.count || 0))
      .catch(() => {})
    const interval = setInterval(load, 3000)
    return () => clearInterval(interval)
  }, [conversationId, load])

  useEffect(() => {
    if (messages.length > prevMessagesLength.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    prevMessagesLength.current = messages.length
  }, [messages])

  async function saveName() {
    if (!conversation || !nameInput.trim()) return
    await fetch(`/api/conversations/${conversation.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer_name: nameInput.trim() }),
    })
    setEditingName(false)
    load()
  }

  function toggleTranslation(id: number) {
    setShowTranslation(prev => ({ ...prev, [id]: !prev[id] }))
  }

  async function openMerge() {
    try {
      const res = await fetch('/api/conversations')
      const all: Conversation[] = await res.json()
      setMergeList(all.filter(c => c.id !== conversationId))
      setMergeSearch('')
      setShowMerge(true)
    } catch {}
  }

  async function doMerge(mergeId: number) {
    if (!conversationId || merging) return
    setMerging(true)
    try {
      const res = await fetch('/api/conversations/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keep_id: conversationId, merge_id: mergeId }),
      })
      if (res.ok) {
        setShowMerge(false)
        setMergeSearch('')
        setMergeConfirmId(null)
        onMessageSent?.()
        await load()
      } else {
        const data = await res.json().catch(() => ({}))
        alert(`Samenvoegen mislukt: ${data.error || 'Onbekende fout'}`)
      }
    } catch (e) {
      alert(`Samenvoegen mislukt: ${e instanceof Error ? e.message : 'Netwerkfout'}`)
    }
    setMerging(false)
  }

  function addFiles(files: FileList | File[]) {
    const all = Array.from(files)
    const allowed = all.filter(f => UPLOAD_TYPES.has(f.type))
    const refused = all.filter(f => !UPLOAD_TYPES.has(f.type))
    setAttachNote(refused.length
      ? `${refused.map(f => f.name || 'Bestand').join(', ')} kan niet mee: alleen foto's (jpg, png, gif, webp), video's (mp4) en pdf's.`
      : null)
    for (const file of allowed) uploadFile(file)
  }

  /** Stores one file on the server and adds it to this conversation's attachments. */
  async function uploadFile(file: File) {
    const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const name = file.name || 'Bestand'
    const forConv = currentConvId.current
    setUploads(prev => [...prev, { key, name }])
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/media/upload', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.id) throw new Error(data?.error || 'uploaden mislukt')
      // Another conversation opened meanwhile: the file is not for that one
      if (currentConvId.current !== forConv) return
      setAttachedMedia(prev => [...prev, { id: data.id, contentType: data.contentType, name: data.name || name }])
    } catch (e) {
      if (currentConvId.current === forConv) setAttachNote(`${name}: ${e instanceof Error ? e.message : 'uploaden mislukt'}`)
    } finally {
      setUploads(prev => prev.filter(u => u.key !== key))
    }
  }

  /** "Factuur toevoegen" in the order details: pdf + line in the reply box, via the customer's channel */
  function attachInvoice(invoice: { media: { id: string; contentType: string; name: string }; text: string }) {
    setAttachedMedia(prev => [...prev.filter(m => m.id !== invoice.media.id), invoice.media])
    setManualText(prev => (prev.trim() ? prev : invoice.text))
    const lastInbound = [...messages].reverse().find(m => m.direction === 'inbound')
    const ch = lastInbound?.channel
    if ((ch === 'email' && conversation?.customer_email) || (ch === 'whatsapp' && conversation?.customer_phone)) {
      setSendChannel(ch)
      onChannelChange?.(ch)
    }
    setShowOrders(false)
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

  /** React to a customer's message; the same emoji again takes it back. */
  async function react(msg: Message, emoji: string) {
    const current: string[] = (() => { try { return JSON.parse(msg.reactions || '[]') } catch { return [] } })()
    setReactPickerFor(null)
    const res = await fetch('/api/whatsapp/react', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_id: msg.id, emoji: current.includes(emoji) ? '' : emoji }),
    }).catch(() => null)
    if (!res?.ok) {
      const data = await res?.json().catch(() => ({}))
      alert(`Reageren mislukt: ${data?.error || 'geen verbinding'}`)
    }
    await load()
  }

  // The countdown of a held message ticks every half second while one waits
  const hasHeld = messages.some(m => m.status === 'held')
  useEffect(() => {
    if (!hasHeld) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [hasHeld])

  /** Takes a held message back and puts its text where it came from: the reply box or the AI panel. */
  async function undoSend(msg: Message) {
    if (undoing !== null) return
    setUndoing(msg.id)
    setUndoNote(null)
    try {
      const res = await fetch(`/api/messages/${msg.id}/undo`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setUndoNote(data.error || 'Intrekken mislukt')
        return
      }
      const media: StoredMedia[] = (data.media || []).map((m: { id: string; contentType: string; name?: string }) => ({ ...m, name: m.name || 'Bijlage' }))
      if (media.length) setAttachedMedia(prev => [...prev.filter(p => !media.some(m => m.id === p.id)), ...media])
      if (data.channel === 'whatsapp' || data.channel === 'email') {
        setSendChannel(data.channel)
        onChannelChange?.(data.channel)
      }
      if (data.kind === 'template') {
        // The template comes back with what was typed in, ready to change and send again
        const tpl = templates.find(t => t.id === data.templateId) || null
        if (tpl) {
          pickedTemplateId.current = tpl.id
          setSelectedTemplate(tpl)
          setTemplateVars(data.templateValues || {})
          setTemplateNotes({})
        }
      } else if (data.kind === 'ai') {
        onRestoreAnswer?.({ dutch: data.content, customerLang: data.customerText })
      } else {
        setManualText(data.sendText || '')
        if (data.replyTo) {
          const quoted = messages.find(m => m.twilio_sid === data.replyTo)
          setReplyTo({ sid: data.replyTo, text: quoted ? (quoted.content_customer_lang || quoted.content) : '' })
        }
        inputRef.current?.focus()
      }
    } catch {
      setUndoNote('Intrekken mislukt: geen verbinding')
    } finally {
      setUndoing(null)
      await load()
    }
  }

  async function sendManual() {
    if (!conversation || (!manualText.trim() && !attachedMedia.length) || sending || uploads.length) return
    setSending(true)
    try {
      // The attachments are already on the server (uploaded when added)
      const media = attachedMedia

      const res = await fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: conversation.id,
          content: manualText.trim(),
          channel: sendChannel,
          ...(media?.length ? { media } : {}),
          ...(replyTo && sendChannel === 'whatsapp' ? { reply_to: replyTo.sid } : {}),
        }),
      })
      if (res.ok) {
        setManualText('')
        setAttachedMedia([])
        setAttachNote(null)
        setReplyTo(null)
        onMessageSent?.()
        await load()
      }
    } catch (e) {
      console.error(e)
    } finally {
      setSending(false)
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendManual()
    }
  }

  // The latest outgoing message shows its status in words: "did the customer get it?"
  const lastOutboundId = [...messages].reverse().find(m => m.direction === 'outbound')?.id
  // Photos sent together (Meta delivers an album as separate messages) show as one album
  const albums = useMemo(() => albumRoles(messages), [messages])
  const messagesById = useMemo(() => new Map(messages.map(m => [m.id, m])), [messages])
  // Returns from the fulfilment centre show as a block at the moment they were processed:
  // before the first (visible) message that came later, or after the last message
  const returnsPlaced = useMemo(() => {
    const before = new Map<number, ReturnItem[]>()
    const after: ReturnItem[] = []
    for (const r of returns) {
      const at = parseDbDate(r.returned_at).getTime()
      const next = messages.find(m => {
        const album = albums.get(m.id)
        return !(album && album.role !== 'lead') && parseDbDate(m.sent_at).getTime() > at
      })
      if (next) before.set(next.id, [...(before.get(next.id) || []), r])
      else after.push(r)
    }
    return { before, after }
  }, [returns, messages, albums])
  const returnCard = (r: ReturnItem) => <ReturnCard key={`${r.id}-${r.status}`} id={r.id} initial={r} onChanged={loadReturns} />

  if (!conversationId && header) {
    return (
      <div className="flex-1 overflow-y-auto min-h-0 px-3 md:px-6 py-4 bg-surface-0 safe-top md:pt-4">
        {onBack && (
          <button onClick={onBack} aria-label="Terug" className="md:hidden mb-3 -ml-1 p-2 rounded-full hover:bg-surface-2 text-text-secondary">
            <ArrowLeft className="w-5 h-5" />
          </button>
        )}
        {header}
        <div className="text-center text-text-tertiary text-sm py-8">Nog geen contact met deze klant</div>
      </div>
    )
  }

  if (!conversationId) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-surface-0">
        <div className="text-center text-text-tertiary">
          <div className="w-20 h-20 rounded-full bg-surface-2 flex items-center justify-center mx-auto mb-4">
            <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
            </svg>
          </div>
          <h2 className="text-text-primary text-lg font-medium mb-1">CS Assistant</h2>
          <p className="text-sm">Selecteer een gesprek om te starten</p>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-surface-0">
        <div className="text-text-tertiary text-sm">Laden...</div>
      </div>
    )
  }

  // A file can be dropped anywhere on the conversation, not only on the reply box; not while
  // only a template can go out (the WhatsApp window closed)
  const canDropFiles = !(windowExpired && sendChannel === 'whatsapp')
  const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-surface-0"
      onDragOver={e => { if (!canDropFiles || !isFileDrag(e)) return; e.preventDefault(); setDragging(true) }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={e => {
        if (!canDropFiles || !isFileDrag(e)) return
        e.preventDefault(); setDragging(false)
        if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files)
      }}>
      {/* Header */}
      <div className="safe-top md:pt-0 bg-surface-1 border-b border-border shrink-0">
      <div className="flex items-center gap-2 md:gap-3 px-4 py-2 md:py-3">
        {onBack && (
          <button onClick={onBack} aria-label="Terug" className="md:hidden w-11 h-11 -ml-3 flex items-center justify-center text-text-tertiary hover:text-text-primary transition-colors">
            <ArrowLeft className="w-5 h-5" />
          </button>
        )}
        <MonsterAvatar identifier={conversation?.customer_phone || conversation?.customer_email || ''} size={40} className="shrink-0" />
        <div className="flex-1 min-w-0">
          <button
            onClick={() => { setNameInput(conversation?.customer_name || ''); setEditingName(true) }}
            className="text-left group block max-w-full min-w-0"
            title="Naam wijzigen"
          >
            <div className="text-text-primary font-medium text-sm flex items-center gap-1 min-w-0">
              <span className="truncate">
                {formatContactName(conversation?.customer_name ?? null, conversation?.customer_phone ?? '', conversation?.customer_email)}
              </span>
              <User className="w-3 h-3 shrink-0 opacity-0 group-hover:opacity-50 transition-opacity" />
            </div>
          </button>
          <div className="text-text-tertiary text-xs flex items-center gap-1.5 whitespace-nowrap overflow-hidden md:flex-wrap md:whitespace-normal">
            {(() => {
              // Contact details, separated by dots. On mobile the phone is already in the
              // name line; the email is skipped when the name line already is the email.
              const name = formatContactName(conversation?.customer_name ?? null, conversation?.customer_phone ?? '', conversation?.customer_email)
              const parts: { key: string; node: React.ReactNode; className: string }[] = []
              if (conversation?.customer_phone) {
                parts.push({ key: 'phone', node: formatPhone(conversation.customer_phone), className: conversation.customer_email ? 'hidden md:inline' : 'truncate min-w-0' })
              }
              if (conversation?.customer_email && name !== conversation.customer_email) {
                parts.push({ key: 'email', node: conversation.customer_email, className: 'truncate min-w-0' })
              }
              parts.push({ key: 'lang', node: getLanguageName(conversation?.detected_language || 'en'), className: 'shrink-0' })
              const visible = (p: { className: string }) => !p.className.includes('hidden')
              return parts.map((p, i) => {
                // Dot before every part except the first one that is visible on mobile
                const firstMobile = parts.findIndex(visible) === i
                const dot = i === 0 ? null : (
                  <span className={`shrink-0 ${firstMobile ? 'hidden md:inline' : ''}`}>&middot;</span>
                )
                return <span key={p.key} className={`contents`}>{dot}<span className={p.className}>{p.node}</span></span>
              })
            })()}
            {/* Desktop: inline actions, archive kept apart from the rest */}
            <button
              onClick={() => setShowOrders(true)}
              className="hidden md:inline-flex items-center gap-1 text-accent hover:underline"
            >
              <Package className="w-3 h-3" />
              Bestellingen{orderCount > 0 ? ` (${orderCount})` : ''}
            </button>
            <button
              onClick={openMerge}
              className="hidden md:inline-flex items-center gap-1 text-accent hover:underline"
            >
              <Merge className="w-3 h-3" />
              Samenvoegen
            </button>
            <button
              onClick={() => setShowTodo(true)}
              className="hidden md:inline-flex items-center gap-1 text-accent hover:underline"
            >
              <ListPlus className="w-3 h-3" />
              To-do
            </button>
            <button
              onClick={toggleArchive}
              className="hidden md:inline-flex items-center gap-1 text-text-tertiary hover:text-text-primary hover:underline ml-3"
            >
              <Archive className="w-3 h-3" />
              {conversation?.is_archived ? 'Terughalen' : 'Archiveren'}
            </button>
          </div>
        </div>

        {/* Mobile: to-do and orders as real buttons, everything else in the menu sheet */}
        <button
          onClick={() => setShowTodo(true)}
          aria-label="To-do maken"
          className="md:hidden w-11 h-11 flex items-center justify-center text-accent shrink-0"
        >
          <ListPlus className="w-5 h-5" />
        </button>
        <button
          onClick={() => setShowOrders(true)}
          aria-label="Bestellingen"
          className="md:hidden relative w-11 h-11 flex items-center justify-center text-accent shrink-0"
        >
          <Package className="w-5 h-5" />
          {orderCount > 0 && (
            <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-accent text-white text-[10px] font-bold flex items-center justify-center">
              {orderCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setShowMenu(true)}
          aria-label="Meer"
          className="md:hidden w-11 h-11 -mr-3 flex items-center justify-center text-text-tertiary hover:text-text-primary transition-colors shrink-0"
        >
          <MoreVertical className="w-5 h-5" />
        </button>
      </div>
      </div>

      {editingName && (
        <Sheet onClose={() => setEditingName(false)} desktopWidth="md:w-[400px]" closeOnBackdrop={false}>
          <form
            onSubmit={e => { e.preventDefault(); saveName() }}
            className="px-5 pt-2 pb-5 space-y-4"
          >
            <h3 className="text-text-primary font-semibold">Naam wijzigen</h3>
            <input
              autoFocus
              value={nameInput}
              onChange={e => setNameInput(e.target.value)}
              placeholder="Naam van de klant"
              autoCapitalize="words"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              className="w-full h-12 bg-surface-2 text-text-primary text-base px-4 rounded-xl outline-none border border-border focus:border-accent"
            />
            <div className="flex gap-3">
              <button type="button" onClick={() => setEditingName(false)} className="flex-1 h-12 rounded-xl text-text-primary bg-surface-2 font-medium">
                Annuleren
              </button>
              <button type="submit" disabled={!nameInput.trim()} className="flex-1 h-12 rounded-xl bg-accent text-white font-medium disabled:opacity-50">
                Opslaan
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {showMenu && (
        <Sheet onClose={() => setShowMenu(false)}>
          <div className="py-1">
            {onOpenKnowledge && (
              <button onClick={() => { setShowMenu(false); onOpenKnowledge() }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
                <BookOpen className="w-5 h-5 text-text-tertiary" /> Kennisbank
              </button>
            )}
            {onOpenContext && (
              <button onClick={() => { setShowMenu(false); onOpenContext() }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
                <FileText className="w-5 h-5 text-text-tertiary" /> Context
              </button>
            )}
            {onOpenSettings && (
              <button onClick={() => { setShowMenu(false); onOpenSettings() }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
                <SettingsIcon className="w-5 h-5 text-text-tertiary" /> Instellingen
              </button>
            )}
            {/* Conversation actions, set apart from navigation */}
            <div className="h-px bg-border my-1 mx-5" />
            <button onClick={() => { setShowMenu(false); setNameInput(conversation?.customer_name || ''); setEditingName(true) }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
              <User className="w-5 h-5 text-text-tertiary" /> Naam wijzigen
            </button>
            <button onClick={() => { setShowMenu(false); openMerge() }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
              <Merge className="w-5 h-5 text-text-tertiary" /> Samenvoegen met…
            </button>
            <button onClick={() => { setShowMenu(false); toggleArchive() }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
              <Archive className="w-5 h-5 text-text-tertiary" /> {conversation?.is_archived ? 'Terughalen uit archief' : 'Archiveren'}
            </button>
          </div>
        </Sheet>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto min-h-0 px-3 md:px-6 py-4 space-y-1">
        {header}
        {messages.length === 0 && (
          <>
            {returnsPlaced.after.map(returnCard)}
            <div className="text-center text-text-tertiary text-sm py-8">{header || returns.length ? 'Nog geen contact met deze klant' : 'Geen berichten'}</div>
          </>
        )}
        {messages.map((msg, i) => {
          // Photos sent together show as one album in the first one's bubble
          const album = albums.get(msg.id)
          if (album && album.role !== 'lead') return null
          const members = album?.role === 'lead' ? album.memberIds.map(id => messagesById.get(id)!).filter(Boolean) : [msg]
          const tail = members[members.length - 1]
          const isInbound = msg.direction === 'inbound'
          const status = isInbound ? null : statusInfo(tail.status, tail.channel || 'whatsapp')
          const showDate = i === 0 || parseDbDate(messages[i - 1].sent_at).toDateString() !== parseDbDate(msg.sent_at).toDateString()
          const reactions: string[] = [...new Set(members.flatMap(m => { try { return JSON.parse(m.reactions || '[]') as string[] } catch { return [] } }))]
          const photos: LightboxItem[] = members.flatMap(m => (imageItems(m.media_url) || []).map((p, n) => ({
            src: p.id ? `/api/media/${p.id}?type=${encodeURIComponent(p.contentType)}` : p.url || '',
            filename: p.id || `foto-${m.id}-${n}`,
          })))

          // For outbound messages: show content_customer_lang (what was sent to customer)
          // Fall back to content if not available
          const outboundText = msg.content_customer_lang || msg.content
          // Show Dutch toggle for outbound if different from what was sent
          const outboundHasDutch = !isInbound && msg.content && msg.content !== outboundText
          // A photo without caption needs no "📷 Afbeelding" under it; without a quote above it
          // the bubble hugs the photo
          const photoLabel = photos.length > 0 && isPhotoLabel(isInbound ? msg.content : outboundText)
          // A file sent without text: the card says it all, no "📎 name" under it
          const fileLabel = photos.length === 0 && isFileLabel(isInbound ? msg.content : outboundText, msg.media_url)
          const hideLabel = photoLabel || fileLabel
          const photoOnly = photoLabel && !msg.reply_to

          return (
            <div key={msg.id} className="fade-in">
              {returnsPlaced.before.get(msg.id)?.map(returnCard)}
              {showDate && (
                <div className="flex justify-center my-3">
                  <span className="bg-surface-2 text-text-tertiary text-xs px-3 py-1 rounded-full">
                    {parseDbDate(msg.sent_at).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' })}
                  </span>
                </div>
              )}
              <div className={`group flex ${isInbound ? 'justify-start' : 'justify-end'} mb-1`}>
                {/* An email in its frame cannot size the bubble to its text, so it gets the full width */}
                <div className={`max-w-[85%] md:max-w-[70%] min-w-[80px] ${isInbound && msg.channel === 'email' && msg.email_html ? 'w-full' : ''} ${isInbound ? 'bubble-inbound' : 'bubble-outbound'} ${status?.kind === 'held' ? 'opacity-70' : ''} ${photoOnly ? 'p-1' : 'px-3 py-2'} rounded-lg`}>
                  {/* A reply to a specific message: show what it refers to */}
                  {msg.reply_to && (() => {
                    const quoted = messages.find(m => m.twilio_sid === msg.reply_to)
                    return (
                      <div className={`mb-1.5 border-l-2 pl-2 text-xs line-clamp-2 ${isInbound ? 'border-accent text-text-secondary' : 'border-white/60 text-white/80'}`}>
                        {quoted ? (quoted.content_customer_lang || quoted.content) : 'Antwoord op een eerder bericht'}
                      </div>
                    )
                  })()}
                  {/* Outbound: show Dutch toggle (internal note for CS) */}
                  {outboundHasDutch && (
                    <div className="mb-1">
                      <button
                        onClick={() => toggleTranslation(msg.id)}
                        className="flex items-center gap-1 text-white/70 text-[11px] hover:underline mb-1"
                      >
                        <Languages className="w-3 h-3" />
                        {showTranslation[msg.id] ? 'Verstuurd bericht tonen' : 'NL-concept tonen'}
                        <ChevronDown className={`w-3 h-3 transition-transform ${showTranslation[msg.id] ? 'rotate-180' : ''}`} />
                      </button>
                      {showTranslation[msg.id] && (
                        <div className="text-white/80 text-xs bg-white/15 rounded px-2 py-1 mb-1 italic">
                          🇳🇱 {msg.content}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Email header: subject, CC, attachments */}
                  {isInbound && msg.channel === 'email' && (
                    <div className="mb-2 space-y-1.5">
                      {msg.email_subject && (
                        <div className="text-xs font-semibold text-text-primary/90 border-b border-border-subtle pb-1">
                          {msg.email_subject}
                        </div>
                      )}
                      {msg.email_cc && (() => {
                        try {
                          const cc = JSON.parse(msg.email_cc) as Array<{ address: string; name: string }>
                          if (cc.length === 0) return null
                          return <EmailCc cc={cc} />
                        } catch { return null }
                      })()}
                      {msg.email_attachments && (() => {
                        try {
                          const atts = JSON.parse(msg.email_attachments) as Array<{ id?: string; filename: string; size: number; contentType: string; allowed: boolean }>
                          if (atts.length === 0) return null
                          const url = (a: { id?: string; filename: string; contentType: string }) =>
                            `/api/attachments/${a.id}?type=${encodeURIComponent(a.contentType)}&name=${encodeURIComponent(a.filename)}`
                          // Photos open in the viewer (in the app, also on a phone); a pdf, video or
                          // audio in a new tab; anything else is saved straight away
                          const viewable = (a: { contentType: string }) => safeServeType(a.contentType) !== 'application/octet-stream'
                          const isPhoto = (a: { contentType: string }) => viewable(a) && safeServeType(a.contentType).startsWith('image/')
                          const photoAtts = atts.filter(a => a.id && a.allowed && isPhoto(a))
                          const photoItems: LightboxItem[] = photoAtts.map(a => ({ src: url(a), filename: a.filename }))
                          const chip = 'text-[11px] px-1.5 py-0.5 rounded bg-accent-subtle text-accent hover:text-accent-hover underline cursor-pointer transition-colors'
                          return (
                            <div className="flex flex-wrap gap-1 items-center">
                              <Paperclip className="w-3 h-3 text-text-tertiary shrink-0" />
                              {atts.map((a, i) => {
                                const label = `${a.filename} (${formatFileSize(a.size)})`
                                if (!a.id || !a.allowed) {
                                  return <span key={i} className="text-[11px] px-1.5 py-0.5 rounded bg-danger/20 text-danger">{label}</span>
                                }
                                if (isPhoto(a)) {
                                  const start = photoAtts.indexOf(a)
                                  return <button key={i} type="button" onClick={() => setLightbox({ items: photoItems, start })} className={chip}>{label}</button>
                                }
                                const isPdf = safeServeType(a.contentType) === 'application/pdf'
                                return viewable(a)
                                  ? <a key={i} href={url(a)} target="_blank" rel="noopener noreferrer" onClick={isPdf ? e => openPdf(e, url(a), a.filename) : undefined} className={chip}>{label}</a>
                                  : <a key={i} href={url(a)} download={a.filename} className={chip}>{label}</a>
                              })}
                            </div>
                          )
                        } catch { return null }
                      })()}
                    </div>
                  )}

                  {/* Several photos (an album, or one message with more): one block */}
                  {photos.length > 1 && (
                    <div className={hideLabel ? '' : 'mb-2'}>
                      <PhotoAlbum items={photos} onOpen={start => setLightbox({ items: photos, start })} />
                    </div>
                  )}

                  {/* WhatsApp media (images, videos, audio) */}
                  {msg.media_url && photos.length < 2 && (() => {
                    try {
                      const items = JSON.parse(msg.media_url) as Array<{ id?: string; url?: string; contentType: string; name?: string }>
                      return (
                        <div className={`${hideLabel ? '' : 'mb-2'} space-y-2`}>
                          {items.map((m, i) => {
                            const src = m.id ? `/api/media/${m.id}?type=${encodeURIComponent(m.contentType)}` : m.url || ''
                            const filename = m.id || `media-${i}`
                            if (m.contentType.startsWith('image/')) {
                              return (
                                <div key={i} className="relative group inline-block">
                                  <img
                                    src={src}
                                    alt="Afbeelding"
                                    className="max-w-full rounded max-h-64 object-contain cursor-pointer"
                                    onClick={() => setLightbox({ items: [{ src, filename }], start: 0 })}
                                  />
                                  <a
                                    href={src}
                                    download={filename}
                                    onClick={e => e.stopPropagation()}
                                    className="touch-visible absolute top-1.5 right-1.5 p-2 bg-black/60 rounded-full text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-black/80"
                                    title="Download"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </a>
                                </div>
                              )
                            }
                            if (m.contentType.startsWith('video/')) {
                              return <video key={i} src={src} controls className="max-w-full rounded max-h-64" />
                            }
                            if (m.contentType.startsWith('audio/')) {
                              return <audio key={i} src={src} controls className="w-full" />
                            }
                            return (
                              <FileCard
                                key={i}
                                href={src}
                                name={m.name || 'Bijlage'}
                                contentType={m.contentType}
                                outbound={!isInbound}
                                onOpen={safeServeType(m.contentType) === 'application/pdf' ? e => openPdf(e, src, m.name || 'document.pdf') : undefined}
                              />
                            )
                          })}
                        </div>
                      )
                    } catch { return null }
                  })()}

                  {/* Message content: HTML for emails, plain text for others */}
                  {isInbound && msg.channel === 'email' && msg.email_html ? (
                    <EmailFrame html={msg.email_html} />
                  ) : hideLabel ? null : (
                    <p className={`${isInbound ? 'text-text-primary' : 'text-white'} text-sm leading-relaxed whitespace-pre-wrap break-words`}>
                      {isInbound ? msg.content : outboundText}
                    </p>
                  )}

                  {/* Inbound: dutch translation always shown below message */}
                  {isInbound && msg.content_dutch && msg.content_dutch !== msg.content && (
                    <div className="mt-1.5">
                      <div className="text-text-secondary text-xs bg-surface-2 rounded px-2 py-1 italic whitespace-pre-wrap break-words">
                        🇳🇱 {msg.content_dutch}
                      </div>
                    </div>
                  )}

                  <div className={`flex items-center gap-1 ${photoOnly ? 'px-1.5 pt-1 pb-0.5' : 'mt-1'} ${isInbound ? 'justify-start' : 'justify-end'}`}>
                    {msg.template_id && (
                      <span title="Template bericht"><FileStack className={`w-2.5 h-2.5 ${isInbound ? 'text-accent' : 'text-white/60'}`} /></span>
                    )}
                    {msg.channel === 'email' ? (
                      <Mail className={`w-2.5 h-2.5 ${isInbound ? 'text-text-tertiary' : 'text-white/60'}`} />
                    ) : (
                      <MessageSquare className={`w-2.5 h-2.5 ${isInbound ? 'text-text-tertiary' : 'text-white/60'}`} />
                    )}
                    <span className={`text-[10px] ${isInbound ? 'text-text-tertiary' : 'text-white/60'}`}>{formatTime(tail.sent_at)}</span>
                    {status && (
                      <span title={status.label} aria-label={status.label}>
                        {status.kind === 'read' ? <CheckCheck className="w-3.5 h-3.5 text-emerald-300" /> :
                          status.kind === 'delivered' ? <CheckCheck className="w-3 h-3 text-white/70" /> :
                          status.kind === 'pending' || status.kind === 'held' ? <Clock className="w-3 h-3 text-white/60" /> :
                          status.kind === 'failed' ? <AlertTriangle className="w-3 h-3 text-red-200" /> :
                          status.kind === 'notSent' ? <AlertTriangle className="w-3 h-3 text-yellow-300" /> :
                          <Check className="w-3 h-3 text-white/70" />}
                      </span>
                    )}
                  </div>

                  {/* Reactions */}
                  {reactions.length > 0 && (
                    <div className={`flex flex-wrap gap-1 mt-1.5 ${photoOnly ? 'px-1.5 pb-0.5' : ''} ${isInbound ? 'justify-start' : 'justify-end'}`}>
                      {reactions.map((emoji, idx) => (
                        <span key={idx} className="text-base leading-none">{emoji}</span>
                      ))}
                    </div>
                  )}
                </div>
                {provider === 'meta' && msg.channel !== 'email' && msg.twilio_sid?.startsWith('wamid.') && (
                  <div className={`relative flex items-center self-center px-1 ${isInbound ? '' : 'order-first'}`}>
                    {isInbound && (
                      <button
                        onClick={() => setReactPickerFor(reactPickerFor === msg.id ? null : msg.id)}
                        aria-label="Reageren" title="Reageren"
                        className="touch-visible w-9 h-9 flex items-center justify-center rounded-full text-text-tertiary hover:text-text-primary hover:bg-surface-2 opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <Smile className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      onClick={() => { setReplyTo({ sid: msg.twilio_sid!, text: (isInbound ? msg.content : outboundText) || '' }); inputRef.current?.focus() }}
                      aria-label="Beantwoorden" title="Beantwoorden"
                      className="touch-visible w-9 h-9 flex items-center justify-center rounded-full text-text-tertiary hover:text-text-primary hover:bg-surface-2 opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <Reply className="w-4 h-4" />
                    </button>
                    {reactPickerFor === msg.id && (
                      <div className="absolute bottom-full mb-1 left-0 z-20 flex gap-0.5 bg-surface-1 border border-border rounded-full shadow-lg px-1.5 py-1">
                        {REACTIONS.map(e => (
                          <button key={e} onClick={() => react(msg, e)} aria-label={`Reageer met ${e}`}
                            className={`text-lg w-9 h-9 rounded-full hover:bg-surface-2 ${reactions.includes(e) ? 'bg-accent-subtle' : ''}`}>
                            {e}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {status && (status.kind === 'failed' || status.kind === 'notSent') && (
                <div className="flex justify-end -mt-0.5 mb-1.5">
                  <span className={`text-[11px] ${status.kind === 'failed' ? 'text-danger' : 'text-warning'}`}>
                    {status.label}{status.kind === 'failed' && tail.status_error ? `: ${statusErrorText(tail.status_error)}` : ''}
                  </span>
                </div>
              )}
              {status?.kind === 'held' && (() => {
                const left = Math.max(0, Math.ceil(((holdDeadlines.current[tail.id] ?? now) - now) / 1000))
                return (
                  <div className="flex justify-end items-center gap-2 -mt-0.5 mb-1.5">
                    <span className="text-[11px] text-text-tertiary tabular-nums">
                      {left > 0 ? `Wordt over ${left} s verstuurd` : 'Wordt verstuurd…'}
                    </span>
                    {left > 0 && (
                      <button
                        onClick={() => undoSend(tail)}
                        disabled={undoing !== null}
                        className="h-8 px-3 rounded-md border border-border bg-surface-1 text-xs font-medium text-text-primary hover:bg-surface-2 disabled:opacity-50 flex items-center gap-1.5"
                      >
                        {undoing === tail.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                        Intrekken
                      </button>
                    )}
                  </div>
                )
              })()}
              {status && status.kind !== 'failed' && status.kind !== 'notSent' && status.kind !== 'held' && tail.id === lastOutboundId && (
                <div className="flex justify-end -mt-0.5 mb-1.5">
                  <span className={`text-[11px] ${status.kind === 'read' ? 'text-success font-medium' : 'text-text-tertiary'}`}>
                    {status.label}{(status.kind === 'read' || status.kind === 'delivered') && tail.status_at ? ` · ${formatTime(tail.status_at)}` : ''}
                  </span>
                </div>
              )}
            </div>
          )
        })}
        {messages.length > 0 && returnsPlaced.after.map(returnCard)}
        <div ref={bottomRef} />
      </div>

      {/* Window warning banner */}
      {windowWarning && sendChannel === 'whatsapp' && (
        <div className="px-4 py-2 bg-yellow-500/15 border-t border-yellow-500/30 flex items-center gap-2 shrink-0">
          <AlertTriangle className="w-4 h-4 text-yellow-400 shrink-0" />
          <span className="text-yellow-300 text-xs">
            WhatsApp-venster sluit over {formatTimeRemaining(windowTimeLeft!)}. Daarna alleen templates.
          </span>
        </div>
      )}

      {/* Template picker (when WhatsApp window expired) */}
      {windowExpired && sendChannel === 'whatsapp' ? (
        <div className="border-t border-border shrink-0 bg-surface-1">
          {selectedTemplate ? (
            /* Variable form */
            <div className="px-4 py-3 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-text-primary text-sm font-medium">{selectedTemplate.name}</h4>
                <button onClick={() => pickTemplate(null)} className="h-10 -my-2 -mr-2 px-3 rounded-lg text-text-tertiary hover:text-text-primary text-sm">
                  Andere template
                </button>
              </div>
              {/* Preview */}
              {(() => {
                const nlVariant = selectedTemplate.variants.find(v => v.language === 'nl') || selectedTemplate.variants[0]
                return nlVariant?.preview ? (
                  <div className="space-y-1">
                    <div className="text-text-primary/70 text-xs bg-surface-2 rounded px-3 py-2 italic whitespace-pre-wrap">
                      {nlVariant.preview}
                    </div>
                    {nlVariant.button && (
                      <div className="text-accent text-xs bg-surface-2 rounded px-3 py-1.5 flex items-center justify-center gap-1.5" title="Tikt de klant hierop, dan gaat het venster weer open">
                        <Reply className="w-3 h-3" aria-hidden /> {nlVariant.button}
                      </div>
                    )}
                  </div>
                ) : null
              })()}
              {/* Variable inputs */}
              {selectedTemplate.variables.map(v => (
                <div key={v.key} className="space-y-1">
                  <label className="text-text-tertiary text-xs">{v.label || `Variabele {{${v.key}}}`}</label>
                  <input
                    value={templateVars[v.key] || ''}
                    onChange={e => setTemplateVars(p => ({ ...p, [v.key]: e.target.value }))}
                    className="w-full bg-surface-2 text-text-primary text-sm px-3 py-2 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary"
                    placeholder={v.source && loadingTemplateValues ? 'Ophalen uit bestelling…' : v.label}
                  />
                  {v.source && templateNotes[v.key] && !loadingTemplateValues && (
                    <p className={`text-[11px] ${templateVars[v.key]?.trim() ? 'text-text-tertiary' : 'text-warning'}`}>{templateNotes[v.key]}</p>
                  )}
                </div>
              ))}
              {/* Language info */}
              <div className="text-text-tertiary text-[11px] flex items-center gap-1">
                Wordt verstuurd in {conversation?.detected_language?.toUpperCase() || '?'}
                {(() => {
                  const hasExact = selectedTemplate.variants.some(v => v.language === conversation?.detected_language)
                  if (!hasExact) {
                    const fallback = selectedTemplate.variants.find(v => v.language === 'en') || selectedTemplate.variants[0]
                    return (
                      <span className="text-yellow-400 ml-1">
                        (fallback: {fallback?.language.toUpperCase()})
                      </span>
                    )
                  }
                  return null
                })()}
              </div>
              <button
                onClick={sendTemplate}
                disabled={sendingTemplate || selectedTemplate.variables.some(v => !templateVars[v.key]?.trim())}
                className="w-full flex items-center justify-center gap-2 bg-accent disabled:opacity-40 text-white text-sm font-medium py-2.5 rounded-lg hover:bg-accent-hover transition-colors"
              >
                {sendingTemplate ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Verstuur template
              </button>
            </div>
          ) : (
            /* Template cards */
            <div className="px-4 py-3 space-y-2">
              <div className="flex items-center gap-2">
                <FileStack className="w-4 h-4 text-accent shrink-0" />
                <span className="text-text-tertiary text-xs">Het 24-uurs venster is verlopen. Gebruik een template.</span>
              </div>
              {templates.length === 0 ? (
                <p className="text-text-tertiary text-xs py-2">Geen templates beschikbaar. Voeg templates toe in Instellingen.</p>
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
                  {templates.map(tpl => (
                    <button
                      key={tpl.id}
                      onClick={() => pickTemplate(tpl)}
                      className="shrink-0 bg-surface-2 hover:bg-border rounded-lg p-3 text-left transition-colors min-w-[160px] max-w-[200px]"
                    >
                      <p className="text-text-primary text-sm font-medium truncate">{tpl.name}</p>
                      {tpl.description && <p className="text-text-tertiary text-xs mt-0.5 line-clamp-2">{tpl.description}</p>}
                      <p className="text-text-tertiary text-[10px] mt-1">
                        {tpl.variants.map(v => v.language.toUpperCase()).join(', ')}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* Still allow switching to email if available */}
          {conversation?.customer_email && (
            <div className="px-4 pb-3">
              <button
                onClick={() => { setSendChannel('email'); onChannelChange?.('email') }}
                className="text-xs text-accent hover:underline flex items-center gap-1"
              >
                <Mail className="w-3 h-3" /> Stuur via email
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Normal manual send input */
        <div
          className={`bg-surface-1 border-t shrink-0 transition-colors ${dragging ? 'border-accent bg-accent-subtle' : 'border-border'}`}
        >
          {/* Replying to a specific message */}
          {replyTo && sendChannel === 'whatsapp' && (
            <div className="px-4 pt-3">
              <div className="flex items-center gap-2 border-l-2 border-accent bg-surface-2 rounded-r-lg pl-3 pr-1 text-xs text-text-secondary">
                <Reply className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate flex-1">{replyTo.text}</span>
                <button onClick={() => setReplyTo(null)} aria-label="Niet meer beantwoorden" className="w-9 h-9 flex items-center justify-center text-text-tertiary hover:text-text-primary">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
          {/* Attached files: photos as a thumbnail, other files by name; uploading ones with a spinner */}
          {(uploads.length > 0 || attachedMedia.length > 0) && (
            <div className="px-4 pt-3 flex gap-2 flex-wrap items-center">
              {attachedMedia.map(m => m.contentType.startsWith('image/') ? (
                <div key={m.id} className="relative group">
                  <img src={`/api/media/${m.id}?type=${encodeURIComponent(m.contentType)}`} alt={m.name || 'Foto'} className="w-16 h-16 object-cover rounded-lg border border-border" />
                  <button
                    onClick={() => setAttachedMedia(prev => prev.filter(x => x.id !== m.id))}
                    aria-label="Bijlage verwijderen"
                    className="touch-visible absolute -top-2 -right-2 w-7 h-7 md:w-5 md:h-5 bg-danger rounded-full flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <div key={m.id} className="h-10 flex items-center gap-1.5 pl-3 pr-1 rounded-lg border border-border bg-surface-2 text-xs text-text-primary">
                  <FileText className="w-4 h-4 text-text-tertiary shrink-0" />
                  <span className="truncate max-w-[180px]">{m.name || 'Bijlage'}</span>
                  <button
                    onClick={() => setAttachedMedia(prev => prev.filter(x => x.id !== m.id))}
                    aria-label="Bijlage verwijderen"
                    className="w-8 h-8 flex items-center justify-center text-text-tertiary hover:text-danger"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {uploads.map(u => (
                <div key={u.key} className="h-10 flex items-center gap-1.5 px-3 rounded-lg border border-border bg-surface-2 text-xs text-text-secondary">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span className="truncate max-w-[180px]">{u.name}</span>
                </div>
              ))}
            </div>
          )}
          {undoNote && (
            <div className="px-4 pt-3 flex items-start gap-2 text-[11px] text-warning">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
              <span className="flex-1">{undoNote}</span>
              <button onClick={() => setUndoNote(null)} aria-label="Melding sluiten" className="w-6 h-6 -m-1 flex items-center justify-center text-text-tertiary hover:text-text-primary">
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          {attachNote && (
            <div className="px-4 pt-3 flex items-start gap-2 text-[11px] text-warning">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
              <span className="flex-1">{attachNote}</span>
              <button onClick={() => setAttachNote(null)} aria-label="Melding sluiten" className="w-6 h-6 -m-1 flex items-center justify-center text-text-tertiary hover:text-text-primary">
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          <div className="px-3 md:px-4 py-3 flex items-end gap-1.5 md:gap-2">
            <select
              value={sendChannel}
              onChange={e => { const ch = e.target.value as 'whatsapp' | 'email'; setSendChannel(ch); onChannelChange?.(ch) }}
              className="h-10 max-w-[92px] md:max-w-none bg-surface-2 text-text-primary text-xs px-1.5 md:px-2 rounded-lg border border-border focus:border-accent outline-none shrink-0"
            >
              {conversation?.customer_phone && <option value="whatsapp">WhatsApp</option>}
              {conversation?.customer_email && <option value="email">Email</option>}
            </select>
            <input
              ref={fileInputRef}
              type="file"
              accept={UPLOAD_ACCEPT}
              multiple
              className="hidden"
              onChange={e => { if (e.target.files?.length) { addFiles(e.target.files); e.target.value = '' } }}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="w-10 h-10 flex items-center justify-center text-text-tertiary hover:text-text-primary transition-colors shrink-0"
              title="Bijlage toevoegen (foto, video of pdf)"
              aria-label="Bijlage toevoegen"
            >
              <Paperclip className="w-5 h-5" />
            </button>
            <textarea
              ref={inputRef}
              value={manualText}
              onChange={e => {
                setManualText(e.target.value)
                // "typt…" for the customer, at most every 20 seconds
                if (provider === 'meta' && sendChannel === 'whatsapp' && e.target.value && conversation && Date.now() - lastTypingAt.current > 20_000) {
                  lastTypingAt.current = Date.now()
                  fetch('/api/whatsapp/typing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversation_id: conversation.id }) }).catch(() => {})
                }
              }}
              onKeyDown={handleKeyDown}
              onPaste={e => {
                const files = Array.from(e.clipboardData.items)
                  .filter(item => item.kind === 'file')
                  .map(item => item.getAsFile())
                  .filter((f): f is File => f !== null)
                if (files.length) { addFiles(files); e.preventDefault() }
              }}
              placeholder={dragging ? 'Laat je bestand hier los…' : 'Bericht…'}
              rows={1}
              className="flex-1 bg-surface-2 text-text-primary text-sm px-3 py-2 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary resize-none max-h-32"
              style={{ height: 'auto' }}
              onInput={e => {
                const t = e.currentTarget
                t.style.height = 'auto'
                t.style.height = `${Math.min(t.scrollHeight, 128)}px`
              }}
            />
            {onOpenAI && (
              <button
                onClick={onOpenAI}
                aria-label="AI-assistent"
                className="md:hidden w-10 h-10 flex items-center justify-center rounded-full bg-accent-subtle text-accent shrink-0"
              >
                <Sparkles className="w-5 h-5" />
              </button>
            )}
            <button
              onClick={sendManual}
              disabled={sending || uploads.length > 0 || (!manualText.trim() && !attachedMedia.length)}
              aria-label="Versturen"
              className="w-10 h-10 flex items-center justify-center bg-accent disabled:opacity-40 text-white rounded-full hover:bg-accent-hover transition-colors shrink-0"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}

      {/* Keep the composer clear of the iPhone home indicator */}
      <div className="safe-bottom bg-surface-1 shrink-0 md:hidden" />

      {/* Merge modal */}
      {showMerge && (
        <Sheet onClose={() => setShowMerge(false)} desktopWidth="md:w-[400px]" tall>
            <div className="flex items-center justify-between px-4 py-2 border-b border-border shrink-0">
              <h3 className="text-text-primary font-semibold text-sm">Samenvoegen met...</h3>
              <button onClick={() => setShowMerge(false)} aria-label="Sluiten" className="w-11 h-11 -mr-3 flex items-center justify-center text-text-tertiary hover:text-text-primary">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-4 py-2 border-b border-border">
              <input
                type="text"
                value={mergeSearch}
                onChange={e => setMergeSearch(e.target.value)}
                placeholder="Zoek op naam, telefoon of email..."
                className="w-full bg-surface-2 text-text-primary text-sm px-3 py-2 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary"
                autoFocus
              />
            </div>
            <div className="flex-1 overflow-y-auto">
              {mergeList.length === 0 && (
                <div className="text-text-tertiary text-sm text-center py-8">Geen andere conversaties</div>
              )}
              {mergeList.filter(c => {
                if (!mergeSearch.trim()) return true
                const q = mergeSearch.toLowerCase()
                return (c.customer_name || '').toLowerCase().includes(q)
                  || (c.customer_phone || '').toLowerCase().includes(q)
                  || (c.customer_email || '').toLowerCase().includes(q)
              }).map(c => (
                <div key={c.id} className="border-b border-border/30">
                  <button
                    onClick={() => setMergeConfirmId(mergeConfirmId === c.id ? null : c.id)}
                    disabled={merging}
                    className="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors text-left disabled:opacity-50"
                  >
                    <MonsterAvatar identifier={c.customer_phone || c.customer_email || ''} size={36} className="shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-text-primary text-sm truncate">
                        {formatContactName(c.customer_name, c.customer_phone || '', c.customer_email)}
                      </div>
                      <div className="text-text-tertiary text-xs flex items-center gap-1">
                        {c.customer_phone && <MessageSquare className="w-3 h-3" />}
                        {c.customer_email && <Mail className="w-3 h-3" />}
                      </div>
                    </div>
                  </button>
                  {mergeConfirmId === c.id && (
                    <div className="px-4 py-2 bg-surface-2 flex items-center justify-between">
                      <span className="text-text-tertiary text-xs">Samenvoegen? Dit kan niet ongedaan worden.</span>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setMergeConfirmId(null)}
                          className="h-10 text-sm text-text-tertiary hover:text-text-primary px-3"
                        >
                          Annuleren
                        </button>
                        <button
                          onClick={() => doMerge(c.id)}
                          disabled={merging}
                          className="h-10 text-sm bg-danger text-white px-4 rounded-lg hover:opacity-90 disabled:opacity-50"
                        >
                          {merging ? 'Bezig...' : 'Bevestigen'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
        </Sheet>
      )}

      {/* Orders modal */}
      {showTodo && conversation && (
        <TodoSheet conversationId={conversation.id} onClose={() => setShowTodo(false)} />
      )}

      {showOrders && conversation && (
        <OrdersModal
          conversationId={conversation.id}
          onClose={() => setShowOrders(false)}
          onOrderCountChange={setOrderCount}
          onAttachInvoice={attachInvoice}
        />
      )}

      {/* Photo full screen; an album can be browsed */}
      {lightbox && <Lightbox items={lightbox.items} start={lightbox.start} onClose={() => setLightbox(null)} />}
      {pdfView && <PdfViewer src={pdfView.src} filename={pdfView.filename} onClose={() => setPdfView(null)} />}
    </div>
  )
}
