'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, History, ChevronDown, ListTodo, Printer, ShoppingCart, Loader2 } from 'lucide-react'
import TodoArchive from './TodoArchive'
import LabelSheet from './LabelSheet'
import { formatContactName } from '@/lib/utils'
import { findNameInTitle } from '@/lib/shipping'

interface Todo {
  id: number
  conversation_id: number | null
  title: string
  details: string | null
  customer_name: string | null
  customer_phone: string | null
  customer_email: string | null
  ship: boolean
  label_printed_at: string | null
  wc_order_number: string | null
  order_url: string | null
}

// The title with the customer's name in it shown as a link (the whole line opens the conversation)
function TitleWithName({ title, name }: { title: string; name: string | null }) {
  const at = findNameInTitle(title, name)
  if (!at) return <>{title}</>
  return (
    <>
      {title.slice(0, at.start)}
      <span className="text-accent font-medium">{title.slice(at.start, at.end)}</span>
      {title.slice(at.end)}
    </>
  )
}

const COLLAPSED_KEY = 'todos-collapsed'
const DONE_DELAY = 1500 // ms a ticked item stays visible, so a mis-tap can be undone

// Open to-do's at the top of the conversation list. Ticking one off marks it done;
// tapping the text opens the conversation it came from.
export default function TodoList({ onSelect }: { onSelect: (conversationId: number) => void }) {
  const [todos, setTodos] = useState<Todo[]>([])
  const [doneCount, setDoneCount] = useState(0)
  const [showArchive, setShowArchive] = useState(false)
  // null = closed; { only } = opened from one to-do's own button
  const [labels, setLabels] = useState<{ only?: number } | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [ticked, setTicked] = useState<Set<number>>(new Set())
  const [ordering, setOrdering] = useState<number | null>(null)
  // A failed or blocked order under its to-do
  const [orderNote, setOrderNote] = useState<{ id: number; text: string; error: boolean } | null>(null)
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())

  useEffect(() => {
    try { setCollapsed(localStorage.getItem(COLLAPSED_KEY) === '1') } catch {}
  }, [])

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/todos')
      if (!res.ok) return
      const data = await res.json()
      setTodos(data.open)
      setDoneCount(data.done_count)
    } catch {}
  }, [])

  useEffect(() => {
    load()
    const interval = setInterval(load, 15000)
    window.addEventListener('todos-changed', load)
    return () => { clearInterval(interval); window.removeEventListener('todos-changed', load) }
  }, [load])

  useEffect(() => () => { timers.current.forEach(clearTimeout) }, [])

  function toggleCollapsed() {
    setCollapsed(c => {
      try { localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1') } catch {}
      return !c
    })
  }

  function tick(id: number) {
    const pending = timers.current.get(id)
    if (pending) {
      // Second tap within the delay: undo
      clearTimeout(pending)
      timers.current.delete(id)
      setTicked(s => { const n = new Set(s); n.delete(id); return n })
      return
    }
    setTicked(s => new Set(s).add(id))
    timers.current.set(id, setTimeout(async () => {
      timers.current.delete(id)
      await fetch(`/api/todos/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: true }),
      }).catch(() => {})
      setTodos(t => t.filter(x => x.id !== id))
      setDoneCount(n => n + 1)
      setTicked(s => { const n = new Set(s); n.delete(id); return n })
    }, DONE_DELAY))
  }

  // Makes the WooCommerce order for a to-do (or reopens the one it has) in a new tab. The tab
  // opens on the tap itself, so a popup blocker lets it through, and gets the address after.
  async function openOrder(t: Todo) {
    setOrderNote(null)
    if (t.order_url) { window.open(t.order_url, '_blank', 'noopener,noreferrer'); return }
    if (ordering) return
    const win = window.open('', '_blank')
    setOrdering(t.id)
    try {
      const res = await fetch(`/api/todos/${t.id}/order`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Bestelling aanmaken mislukt')
      if (win && !win.closed) win.location.href = data.admin_url
      else setOrderNote({ id: t.id, text: `Bestelling #${data.number} staat klaar. Tik nog eens op de winkelwagen om hem te openen.`, error: false })
      load()
    } catch (e) {
      win?.close()
      setOrderNote({ id: t.id, text: e instanceof Error ? e.message : 'Bestelling aanmaken mislukt', error: true })
    } finally {
      setOrdering(null)
    }
  }

  // Hidden until there is anything at all; with only finished ones the header stays for the archive
  if (!todos.length && !doneCount) return null

  const shipTodos = todos.filter(t => t.ship)
  const toPrint = shipTodos.filter(t => !t.label_printed_at).length

  return (
    <div className="border-b border-border bg-surface-1">
      <div className="flex items-center">
        <button
          onClick={toggleCollapsed}
          disabled={!todos.length}
          className="flex-1 min-w-0 flex items-center gap-2 pl-4 h-10 text-left"
          aria-expanded={!collapsed}
        >
          <ListTodo className="w-4 h-4 text-accent" />
          <span className="text-text-primary text-sm font-medium flex-1">
            To-do&apos;s{!todos.length && <span className="text-text-tertiary font-normal"> · alles gedaan</span>}
          </span>
          {todos.length > 0 && (
            <>
              <span className="text-[10px] font-bold text-white bg-accent rounded-full min-w-5 h-5 px-1.5 flex items-center justify-center">
                {todos.length}
              </span>
              <ChevronDown className={`w-4 h-4 text-text-tertiary transition-transform ${collapsed ? '-rotate-90' : ''}`} />
            </>
          )}
        </button>
        {shipTodos.length > 0 && (
          <button
            onClick={() => setLabels({})}
            aria-label="Labels printen"
            title="Labels printen via MyParcel"
            className="h-10 px-2 shrink-0 flex items-center gap-1 text-text-tertiary hover:text-text-primary"
          >
            <Printer className="w-4 h-4" />
            {toPrint > 0 && <span className="text-xs font-medium text-accent">{toPrint}</span>}
          </button>
        )}
        <button
          onClick={() => setShowArchive(true)}
          aria-label="Archief van to-do's"
          title="Afgeronde to-do's"
          className="w-11 h-10 mr-1 shrink-0 flex items-center justify-center text-text-tertiary hover:text-text-primary"
        >
          <History className="w-4 h-4" />
        </button>
      </div>

      {showArchive && <TodoArchive onClose={() => setShowArchive(false)} onSelect={onSelect} />}
      {labels && <LabelSheet only={labels.only} onClose={() => { setLabels(null); load() }} />}

      {!collapsed && todos.length > 0 && (
        <ul className="pb-1">
          {todos.map(t => {
            const done = ticked.has(t.id)
            const nameInTitle = !!t.conversation_id && !!findNameInTitle(t.title, t.customer_name)
            const who = t.conversation_id && !nameInTitle
              ? formatContactName(t.customer_name, t.customer_phone || '', t.customer_email)
              : null
            return (
              <li key={t.id} className="flex items-start">
                <button
                  onClick={() => tick(t.id)}
                  aria-label={done ? 'Ongedaan maken' : 'Afvinken'}
                  className="w-11 h-11 shrink-0 flex items-center justify-center"
                >
                  <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${done ? 'bg-accent border-accent' : 'border-text-tertiary/50'}`}>
                    {done && <Check className="w-3 h-3 text-white" strokeWidth={3} />}
                  </span>
                </button>
                <button
                  onClick={() => t.conversation_id && onSelect(t.conversation_id)}
                  disabled={!t.conversation_id}
                  className={`flex-1 min-w-0 text-left py-2.5 ${t.ship ? 'pr-1' : 'pr-4'}`}
                >
                  <div className={`text-sm transition-colors ${done ? 'line-through text-text-tertiary' : 'text-text-primary'}`}>
                    {t.conversation_id ? <TitleWithName title={t.title} name={t.customer_name} /> : t.title}
                  </div>
                  {t.details && (
                    <div className="text-xs text-text-tertiary whitespace-pre-line line-clamp-2">{t.details}</div>
                  )}
                  {who && <div className="text-[11px] text-accent mt-0.5 truncate">{who}</div>}
                  {t.label_printed_at && (
                    <div className="text-[11px] text-success mt-0.5 flex items-center gap-1"><Check className="w-3 h-3" /> Label geprint</div>
                  )}
                  {t.wc_order_number && (
                    <div className="text-[11px] text-success mt-0.5 flex items-center gap-1"><ShoppingCart className="w-3 h-3" /> Bestelling #{t.wc_order_number}</div>
                  )}
                  {orderNote?.id === t.id && (
                    <div className={`text-[11px] mt-0.5 ${orderNote.error ? 'text-danger' : 'text-text-secondary'}`}>{orderNote.text}</div>
                  )}
                </button>
                {t.ship && (
                  <div className="flex shrink-0 mr-1">
                    <button
                      onClick={() => setLabels({ only: t.id })}
                      aria-label="Label printen"
                      title="Label printen via MyParcel"
                      className="w-10 h-11 flex items-center justify-center text-text-tertiary hover:text-accent"
                    >
                      <Printer className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => openOrder(t)}
                      disabled={ordering === t.id}
                      aria-label={t.order_url ? `Bestelling #${t.wc_order_number} openen` : 'Bestelling aanmaken in WooCommerce'}
                      title={t.order_url ? `Bestelling #${t.wc_order_number} openen in WooCommerce` : 'Bestelling aanmaken in WooCommerce (voor de fulfilmentpartij)'}
                      className="w-10 h-11 flex items-center justify-center text-text-tertiary hover:text-accent disabled:opacity-60"
                    >
                      {ordering === t.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingCart className="w-4 h-4" />}
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
