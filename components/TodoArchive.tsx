'use client'

import { useEffect, useState } from 'react'
import { History, Printer, RotateCcw, ShoppingCart, Trash2 } from 'lucide-react'
import Sheet from './Sheet'
import { announceTodosChanged } from './TodoSheet'
import { formatContactName, formatDate } from '@/lib/utils'

interface DoneTodo {
  id: number
  conversation_id: number | null
  title: string
  details: string | null
  done_at: string | null
  customer_name: string | null
  customer_phone: string | null
  customer_email: string | null
  wc_order_number: string | null
  order_url: string | null
  label_url: string | null
}

// Finished to-do's, newest first. Can be put back on the list or deleted for good.
export default function TodoArchive({ onClose, onSelect }: { onClose: () => void; onSelect: (conversationId: number) => void }) {
  const [todos, setTodos] = useState<DoneTodo[] | null>(null)
  const [search, setSearch] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)

  useEffect(() => {
    fetch('/api/todos?done=1').then(r => r.json()).then(setTodos).catch(() => setTodos([]))
  }, [])

  async function restore(id: number) {
    await fetch(`/api/todos/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ done: false }),
    })
    setTodos(t => t?.filter(x => x.id !== id) ?? null)
    announceTodosChanged()
  }

  async function remove(id: number) {
    await fetch(`/api/todos/${id}`, { method: 'DELETE' })
    setTodos(t => t?.filter(x => x.id !== id) ?? null)
    setConfirmDelete(null)
    announceTodosChanged()
  }

  const q = search.trim().toLowerCase()
  const shown = (todos || []).filter(t => !q || [t.title, t.details, t.customer_name, t.customer_email, t.customer_phone]
    .some(v => (v || '').toLowerCase().includes(q)))

  return (
    <Sheet onClose={onClose} desktopWidth="md:w-[520px]" tall>
      <div className="px-5 pt-2 pb-3 shrink-0 space-y-3">
        <h3 className="text-text-primary font-semibold flex items-center gap-2">
          <History className="w-4 h-4 text-text-tertiary" /> Afgeronde to-do&apos;s
        </h3>
        <input
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Zoeken"
          className="w-full h-10 bg-surface-2 text-text-primary text-base md:text-sm px-3 rounded-lg outline-none"
        />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto pb-3">
        {todos === null && <div className="text-text-tertiary text-sm text-center py-8">Laden…</div>}
        {todos !== null && shown.length === 0 && (
          <div className="text-text-tertiary text-sm text-center py-8">{q ? 'Niets gevonden' : 'Nog geen afgeronde to-do\'s'}</div>
        )}
        <ul>
          {shown.map(t => {
            const who = t.conversation_id ? formatContactName(t.customer_name, t.customer_phone || '', t.customer_email) : null
            return (
              <li key={t.id} className="flex items-start border-b border-border/40 last:border-0">
                <div className="flex-1 min-w-0">
                <button
                  onClick={() => { if (t.conversation_id) { onSelect(t.conversation_id); onClose() } }}
                  disabled={!t.conversation_id}
                  className={`w-full text-left pl-5 pt-3 ${t.order_url || t.label_url ? 'pb-1' : 'pb-3'}`}
                >
                  <div className="text-sm text-text-secondary">{t.title}</div>
                  {t.details && <div className="text-xs text-text-tertiary whitespace-pre-line line-clamp-2">{t.details}</div>}
                  <div className="text-[11px] text-text-tertiary mt-0.5 flex gap-1 min-w-0">
                    {who && <span className="text-accent truncate min-w-0">{who}</span>}
                    {who && t.done_at && <span className="shrink-0">·</span>}
                    {t.done_at && <span className="shrink-0">afgerond {formatDate(t.done_at.replace(' ', 'T') + 'Z').toLowerCase()}</span>}
                  </div>
                </button>
                {/* What was sent: the WooCommerce order or the MyParcel label */}
                {(t.order_url || t.label_url) && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 pl-5 pb-3 text-xs">
                    {t.order_url && (
                      <a href={t.order_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-success hover:underline">
                        <ShoppingCart className="w-3.5 h-3.5" /> Bestelling{t.wc_order_number ? ` #${t.wc_order_number}` : ''}
                      </a>
                    )}
                    {t.label_url && (
                      <a href={t.label_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                        <Printer className="w-3.5 h-3.5" /> Label
                      </a>
                    )}
                  </div>
                )}
                </div>
                <button onClick={() => restore(t.id)} aria-label="Terugzetten" title="Terugzetten op de lijst" className="w-11 h-11 mt-1 shrink-0 flex items-center justify-center text-text-tertiary hover:text-accent">
                  <RotateCcw className="w-4 h-4" />
                </button>
                {/* Delete kept apart and confirmed, it can't be undone */}
                {confirmDelete === t.id ? (
                  <button onClick={() => remove(t.id)} className="h-9 mt-2 mr-3 ml-1 px-3 shrink-0 rounded-lg bg-danger text-white text-xs font-medium">
                    Verwijderen
                  </button>
                ) : (
                  <button onClick={() => setConfirmDelete(t.id)} aria-label="Verwijderen" title="Verwijderen" className="w-11 h-11 mt-1 mr-2 ml-2 shrink-0 flex items-center justify-center text-text-tertiary hover:text-danger">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </Sheet>
  )
}
