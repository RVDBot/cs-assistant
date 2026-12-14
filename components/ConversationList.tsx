'use client'

import Sheet from './Sheet'
import { useEffect, useState, useCallback, useRef } from 'react'
import { Search, MessageCircle, Settings, Menu, BookOpen, FileText, X, Bell, Mail, MessageSquare, Archive, AlertTriangle, PackageOpen, Package, MessageCirclePlus, Loader2 } from 'lucide-react'
import { formatDate, getLanguageName, formatPhone, formatContactName, parseDbDate } from '@/lib/utils'
import { useNotifications } from '@/hooks/useNotifications'
import MonsterAvatar from '@/components/MonsterAvatar'
import TodoList from '@/components/TodoList'
import { usePullToRefresh } from '@/components/usePullToRefresh'
import IosSpinner from '@/components/IosSpinner'
import { PULL_TRIGGER } from '@/lib/pull-refresh'

interface Conversation {
  id: number
  customer_phone: string | null
  customer_email: string | null
  customer_name: string | null
  detected_language: string
  updated_at: string
  last_message: string | null
  unread_count: number
  is_archived: number
  /** Why a search result was found: an order, the name/address/phone, or a message (with a snippet) */
  match?: { kind: 'order' | 'contact' | 'message'; text: string }
}

/** From this many characters the server searches all messages and orders, archive included */
const SEARCH_MIN = 3

/** An order error from the fulfilment centre, shown between the conversations */
interface OrderErrorItem {
  id: number
  title: string
  status: 'open' | 'fixed'
  order_number: string
  customer_name: string | null
  country: string | null
  occurrences: number
  last_seen: string
  seen: boolean
  reopened: boolean
  conversation_id: number | null
}

/** A return from the fulfilment portal for a customer without messages yet (others show in their chat) */
interface ReturnItem {
  id: number
  title: string
  order_number: string
  customer_name: string | null
  country: string | null
  item_count: number
  returned_at: string
  seen: boolean
  conversation_id: number | null
  has_messages: boolean
}

type ListEntry =
  | { type: 'conversation'; at: number; conv: Conversation }
  | { type: 'order-error'; at: number; item: OrderErrorItem }
  | { type: 'return'; at: number; item: ReturnItem }

interface Props {
  selectedId: number | null
  onSelect: (id: number) => void
  selectedErrorId?: number | null
  onSelectError?: (id: number, conversationId: number | null) => void
  selectedReturnId?: number | null
  onSelectReturn?: (id: number, conversationId: number | null) => void
  onOpenSettings: () => void
  onOpenContext: () => void
  onOpenKnowledge: () => void
}

export default function ConversationList({ selectedId, onSelect, selectedErrorId = null, onSelectError, selectedReturnId = null, onSelectReturn, onOpenSettings, onOpenContext, onOpenKnowledge }: Props) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [orderErrors, setOrderErrors] = useState<OrderErrorItem[]>([])
  const [returns, setReturns] = useState<ReturnItem[]>([])
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState<Conversation[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchNote, setSearchNote] = useState<string | null>(null)
  // An order whose customer has no conversation yet: the team can start one from the search
  const [unmatchedOrder, setUnmatchedOrder] = useState<{ number: string; name: string } | null>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [bannerDismissed, setBannerDismissed] = useState(false)
  const prevUnreads = useRef<Map<number, number>>(new Map())
  const initialLoadDone = useRef(false)
  const selectedIdRef = useRef(selectedId)
  const { permission, requestPermission, notify } = useNotifications()

  selectedIdRef.current = selectedId

  // Check if banner was dismissed previously
  useEffect(() => {
    if (typeof window !== 'undefined' && localStorage.getItem('notif-dismissed') === '1') {
      setBannerDismissed(true)
    }
  }, [])

  // Update document title with unread count
  useEffect(() => {
    const total = conversations.reduce((sum, c) => sum + c.unread_count, 0)
    document.title = total > 0 ? `(${total}) CS Assistant` : 'CS Assistant'
    // Unread count on the app icon when installed as a web app (Dock / home screen).
    // Only from the active list: the archive view would show the wrong total.
    if (!showArchived && 'setAppBadge' in navigator) {
      const p = total > 0 ? navigator.setAppBadge(total) : navigator.clearAppBadge()
      p?.catch(() => {})
    }
  }, [conversations, showArchived])

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/conversations${showArchived ? '?archived=1' : ''}`)
      const data: Conversation[] = await res.json()

      // Detect new messages and send notifications
      if (initialLoadDone.current) {
        for (const conv of data) {
          const prev = prevUnreads.current.get(conv.id) || 0
          if (conv.unread_count > prev && conv.id !== selectedIdRef.current) {
            const name = formatContactName(conv.customer_name, conv.customer_phone || '', conv.customer_email)
            const body = conv.last_message || 'Nieuw bericht'
            notify(name, body, () => onSelect(conv.id))
          }
        }
      }
      initialLoadDone.current = true
      prevUnreads.current = new Map(data.map(c => [c.id, c.unread_count]))

      setConversations(data)
      if (!showArchived) {
        const errRes = await fetch('/api/order-errors')
        if (errRes.ok) setOrderErrors(await errRes.json())
        const retRes = await fetch('/api/returns')
        if (retRes.ok) setReturns(await retRes.json())
      }
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }, [notify, onSelect, showArchived])

  useEffect(() => {
    load()
    const interval = setInterval(load, 5000)
    return () => clearInterval(interval)
  }, [load])

  // Pull down to refresh: fetch new mail now (WhatsApp comes in by itself), then reload
  // the list and the to-do's. At least a moment, so the spinner does not just flash.
  const scrollRef = useRef<HTMLDivElement>(null)
  const refresh = useCallback(async () => {
    const minimum = new Promise(resolve => setTimeout(resolve, 600))
    try { await fetch('/api/email/poll', { method: 'POST' }) } catch { /* the list reloads anyway */ }
    window.dispatchEvent(new Event('todos-changed'))
    await Promise.all([load(), minimum])
  }, [load])
  const { pull, dragging, armed, refreshing } = usePullToRefresh(scrollRef, refresh)
  const settle = dragging ? '' : 'transition-[transform,opacity] duration-300 ease-out'

  // Search on the server (every message, the orders, the archive), shortly after typing stops
  useEffect(() => {
    const q = search.trim()
    if (q.length < SEARCH_MIN) {
      setSearchResults(null)
      setSearching(false)
      setSearchNote(null)
      setUnmatchedOrder(null)
      return
    }
    const ctrl = new AbortController()
    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/conversations/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        const data = await res.json() as {
          results?: Conversation[]; orderLookupError?: string; unmatchedOrder?: { number: string; name: string }
        }
        setSearchResults(data.results || [])
        setUnmatchedOrder(data.unmatchedOrder || null)
        setStartError(null)
        setSearchNote(data.unmatchedOrder
          ? `${data.unmatchedOrder.number} is van ${data.unmatchedOrder.name || 'een klant'}, die hier nog geen gesprek heeft`
          : data.orderLookupError ? `Bestelling opzoeken in de webshop lukte niet: ${data.orderLookupError}` : null)
      } catch (e) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) setSearchResults(null)
      } finally {
        if (!ctrl.signal.aborted) setSearching(false)
      }
    }, 300)
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [search])

  async function startConversation(orderNumber: string) {
    setStarting(true)
    setStartError(null)
    try {
      const res = await fetch('/api/conversations/from-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_number: orderNumber }),
      })
      const data = await res.json().catch(() => ({})) as { id?: number; error?: string }
      if (!res.ok || !data.id) {
        setStartError(data.error || 'Gesprek starten mislukt')
        return
      }
      setSearch('')
      await load()
      onSelect(data.id)
    } catch {
      setStartError('Gesprek starten mislukt: geen verbinding')
    } finally {
      setStarting(false)
    }
  }

  const filtered = conversations.filter(c => {
    const q = search.toLowerCase()
    return (
      formatContactName(c.customer_name, c.customer_phone || '', c.customer_email).toLowerCase().includes(q) ||
      (c.last_message || '').toLowerCase().includes(q) ||
      (c.customer_email || '').toLowerCase().includes(q)
    )
  })

  // Search results from the server, with the live row (unread count, last message) where the list has it
  const live = new Map(conversations.map(c => [c.id, c]))
  const shownConversations = searchResults && search.trim().length >= SEARCH_MIN
    ? [
        ...searchResults.map(r => ({ ...(live.get(r.id) || r), match: r.match })),
        ...filtered.filter(c => !searchResults.some(r => r.id === c.id)),
      ]
    : filtered

  const q = search.toLowerCase()
  const shownErrors = showArchived ? [] : orderErrors.filter(e =>
    !q || e.title.toLowerCase().includes(q) || (e.customer_name || '').toLowerCase().includes(q))
  const shownReturns = showArchived ? [] : returns.filter(r => !r.has_messages &&
    (!q || r.title.toLowerCase().includes(q) || (r.customer_name || '').toLowerCase().includes(q)))
  const entries: ListEntry[] = [
    ...shownConversations.map(conv => ({ type: 'conversation' as const, at: parseDbDate(conv.updated_at).getTime(), conv })),
    ...shownErrors.map(item => ({ type: 'order-error' as const, at: parseDbDate(item.last_seen).getTime(), item })),
    ...shownReturns.map(item => ({ type: 'return' as const, at: parseDbDate(item.returned_at).getTime(), item })),
  ].sort((a, b) => b.at - a.at)

  return (
    <div className="flex flex-col h-full w-full md:w-[360px] md:min-w-[300px] border-r border-border bg-surface-1">
      {/* Header (padded below the status bar in the installed web app) */}
      <div className="safe-top md:pt-0 border-b border-border">
      <div className="flex items-center justify-between px-4 py-2 md:py-3">
        <h1 className="text-text-primary font-semibold text-lg">CS Assistant</h1>

        {/* Desktop: individual icon buttons */}
        <div className="hidden md:flex gap-2">
          <button onClick={onOpenKnowledge} className="p-2 rounded-full hover:bg-surface-2 text-text-tertiary hover:text-text-primary transition-colors" title="Kennisbank">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
            </svg>
          </button>
          <button onClick={onOpenContext} className="p-2 rounded-full hover:bg-surface-2 text-text-tertiary hover:text-text-primary transition-colors" title="Context">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </button>
          <button onClick={onOpenSettings} className="p-2 rounded-full hover:bg-surface-2 text-text-tertiary hover:text-text-primary transition-colors" title="Instellingen">
            <Settings className="w-5 h-5" />
          </button>
        </div>

        {/* Mobile: menu opens as a bottom sheet */}
        <button
          onClick={() => setMenuOpen(true)}
          aria-label="Menu"
          className="md:hidden w-11 h-11 -mr-3 flex items-center justify-center rounded-full text-text-tertiary hover:text-text-primary transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>
      </div>
      </div>

      {menuOpen && (
        <Sheet onClose={() => setMenuOpen(false)}>
          <div className="py-1">
            <button onClick={() => { setMenuOpen(false); onOpenKnowledge() }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
              <BookOpen className="w-5 h-5 text-accent" /> Kennisbank
            </button>
            <button onClick={() => { setMenuOpen(false); onOpenContext() }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
              <FileText className="w-5 h-5 text-accent" /> Context
            </button>
            <button onClick={() => { setMenuOpen(false); onOpenSettings() }} className="w-full flex items-center gap-3 px-5 py-3.5 text-base text-text-primary active:bg-surface-2">
              <Settings className="w-5 h-5 text-accent" /> Instellingen
            </button>
          </div>
        </Sheet>
      )}

      {/* Notification permission banner */}
      {permission === 'default' && !bannerDismissed && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-accent-subtle border-b border-border">
          <Bell className="w-4 h-4 text-accent shrink-0" />
          <span className="text-text-primary text-xs flex-1">Meldingen voor nieuwe berichten?</span>
          <button
            onClick={requestPermission}
            className="h-10 text-xs bg-accent text-white px-3 rounded-lg hover:bg-accent-hover transition-colors shrink-0"
          >
            Inschakelen
          </button>
          <button
            onClick={() => { setBannerDismissed(true); localStorage.setItem('notif-dismissed', '1') }}
            aria-label="Sluiten"
            className="w-10 h-10 -mr-2 flex items-center justify-center text-text-tertiary hover:text-text-primary transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search + Archive toggle */}
      <div className="px-3 py-2 flex items-center gap-2">
        {/* The whole grey pill focuses the field, not just the text line */}
        <label className="flex items-center gap-2 bg-surface-2 rounded-lg px-3 flex-1 h-10 cursor-text">
          <Search className="w-4 h-4 text-text-tertiary shrink-0" />
          <input
            type="search"
            placeholder="Zoeken of nieuw gesprek"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="bg-transparent text-text-primary text-sm w-full h-full outline-none placeholder:text-text-tertiary"
          />
        </label>
        <button
          onClick={() => setShowArchived(v => !v)}
          aria-label={showArchived ? 'Toon actieve gesprekken' : 'Toon gearchiveerde gesprekken'}
          className={`w-10 h-10 flex items-center justify-center rounded-lg transition-colors shrink-0 ${showArchived ? 'bg-accent-muted text-accent' : 'text-text-tertiary hover:text-text-primary hover:bg-surface-2'}`}
          title={showArchived ? 'Toon actieve gesprekken' : 'Toon gearchiveerde gesprekken'}
        >
          <Archive className="w-4 h-4" />
        </button>
      </div>

      {/* Conversations */}
      <div ref={scrollRef} className="relative flex-1 overflow-y-auto overscroll-y-none min-h-0">
        {/* Pull to refresh, as on iOS: the list comes down and the spinner sits in the gap above it */}
        <span className="sr-only" role="status">{refreshing ? 'Verversen…' : ''}</span>
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 flex justify-center text-text-tertiary ${settle}`}
          style={{ transform: `translateY(${Math.min(pull, PULL_TRIGGER) / 2 - 14}px)`, opacity: pull > 0 ? 1 : 0 }}
        >
          <IosSpinner progress={pull / PULL_TRIGGER} spinning={armed || refreshing} />
        </div>
        <div className={`relative bg-surface-1 ${settle}`} style={{ transform: pull > 0 ? `translateY(${pull}px)` : undefined }}>
        {!showArchived && !search && <TodoList onSelect={onSelect} />}
        {loading && (
          <div className="flex items-center justify-center h-20 text-text-tertiary text-sm">Laden...</div>
        )}
        {search.trim().length >= SEARCH_MIN && (searching || searchNote) && (
          <div className="px-4 py-2 text-xs text-text-tertiary border-b border-border/30">
            {searching ? 'Zoeken in berichten en bestellingen…' : searchNote}
            {!searching && unmatchedOrder && (
              <div className="mt-2 flex flex-col items-start gap-1">
                <button
                  onClick={() => startConversation(unmatchedOrder.number)}
                  disabled={starting}
                  className="h-8 px-3 rounded-lg bg-accent text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-accent-hover transition-colors disabled:opacity-60"
                >
                  {starting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MessageCirclePlus className="w-3.5 h-3.5" />}
                  Gesprek starten
                </button>
                {startError && <span className="text-danger">{startError}</span>}
              </div>
            )}
          </div>
        )}
        {!loading && entries.length === 0 && search.trim() && !searching && (
          <div className="flex flex-col items-center justify-center h-40 text-text-tertiary text-sm gap-2">
            <Search className="w-10 h-10 opacity-30" />
            <span>Niets gevonden</span>
          </div>
        )}
        {!loading && entries.length === 0 && !search.trim() && (
          <div className="flex flex-col items-center justify-center h-40 text-text-tertiary text-sm gap-2">
            {showArchived ? <Archive className="w-10 h-10 opacity-30" /> : <MessageCircle className="w-10 h-10 opacity-30" />}
            <span>{showArchived ? 'Geen gearchiveerde gesprekken' : 'Geen gesprekken'}</span>
            {!showArchived && <span className="text-xs opacity-60">Berichten komen binnen via WhatsApp</span>}
          </div>
        )}
        {entries.map(entry => entry.type === 'return' ? (
          <button
            key={`return-${entry.item.id}`}
            onClick={() => onSelectReturn?.(entry.item.id, entry.item.conversation_id)}
            className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors border-b border-border/30 text-left ${selectedReturnId === entry.item.id ? 'bg-surface-2' : ''}`}
          >
            <div className="w-12 h-12 rounded-full bg-accent/15 text-accent flex items-center justify-center shrink-0">
              <PackageOpen className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between mb-0.5">
                <span className={`text-text-primary text-sm line-clamp-2 ${entry.item.seen ? 'font-medium' : 'font-bold'}`}>{entry.item.title}</span>
                <span className="text-text-tertiary text-xs shrink-0 ml-2">{formatDate(entry.item.returned_at)}</span>
              </div>
              <span className="text-text-tertiary text-xs truncate block">
                {[entry.item.customer_name, entry.item.country, `${entry.item.item_count} ${entry.item.item_count === 1 ? 'artikel' : 'artikelen'}`].filter(Boolean).join(' · ')}
              </span>
            </div>
          </button>
        ) : entry.type === 'order-error' ? (
          <button
            key={`order-error-${entry.item.id}`}
            onClick={() => onSelectError?.(entry.item.id, entry.item.conversation_id)}
            className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors border-b border-border/30 text-left ${selectedErrorId === entry.item.id ? 'bg-surface-2' : ''}`}
          >
            <div className="w-12 h-12 rounded-full bg-warning/15 text-warning flex items-center justify-center shrink-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between mb-0.5">
                <span className={`text-text-primary text-sm line-clamp-2 ${entry.item.seen ? 'font-medium' : 'font-bold'}`}>{entry.item.title}</span>
                <span className="text-text-tertiary text-xs shrink-0 ml-2">{formatDate(entry.item.last_seen)}</span>
              </div>
              <span className={`text-xs truncate block ${entry.item.reopened && entry.item.status === 'open' ? 'text-warning' : 'text-text-tertiary'}`}>
                {entry.item.status === 'fixed'
                  ? 'Aangepast, wacht op fulfilment'
                  : entry.item.reopened
                    ? 'Komt terug na aanpassing'
                    : [entry.item.customer_name, entry.item.country, `${entry.item.occurrences}× gemeld`].filter(Boolean).join(' · ')}
              </span>
            </div>
          </button>
        ) : (() => { const conv = entry.conv; return (
          <button
            key={conv.id}
            onClick={() => onSelect(conv.id)}
            className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors border-b border-border/30 text-left ${selectedErrorId === null && selectedId === conv.id ? 'bg-surface-2' : ''}`}
          >
            <MonsterAvatar identifier={conv.customer_phone || conv.customer_email || ''} size={48} className="shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-text-primary font-medium text-sm truncate">
                  {formatContactName(conv.customer_name, conv.customer_phone || '', conv.customer_email)}
                </span>
                <span className="text-text-tertiary text-xs shrink-0 ml-2">{formatDate(conv.updated_at)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                {conv.match && conv.match.kind !== 'contact' ? (
                  <span className="text-text-secondary text-xs truncate flex items-center gap-1 min-w-0">
                    {conv.match.kind === 'order' && <Package className="w-3 h-3 shrink-0 text-accent" />}
                    <span className="truncate">{conv.match.text}</span>
                  </span>
                ) : (
                  <span className="text-text-tertiary text-xs truncate">{conv.last_message || 'Nieuw gesprek'}</span>
                )}
                <div className="flex items-center gap-1 shrink-0">
                  {!!conv.is_archived && !showArchived && (
                    <span className="text-[10px] text-text-tertiary bg-surface-2 px-1.5 py-0.5 rounded-full">Gearchiveerd</span>
                  )}
                  {conv.customer_phone && <MessageSquare className="w-3 h-3 text-text-tertiary" />}
                  {conv.customer_email && <Mail className="w-3 h-3 text-text-tertiary" />}
                  <span className="text-[10px] text-text-tertiary bg-surface-2 px-1.5 py-0.5 rounded-full">
                    {getLanguageName(conv.detected_language)}
                  </span>
                  {conv.unread_count > 0 && (
                    <span className="bg-accent text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center">
                      {conv.unread_count > 9 ? '9+' : conv.unread_count}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </button>
        ) })())}
        </div>
      </div>
    </div>
  )
}
