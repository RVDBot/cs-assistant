'use client'

import { useEffect, useState } from 'react'
import { Check, Loader2, Printer, Pencil } from 'lucide-react'
import Sheet from './Sheet'
import AddressFields from './AddressFields'
import { announceTodosChanged } from './TodoSheet'
import { addressProblem, LABEL_TEXT_MAX, LABEL_TYPES, type ShipAddress } from '@/lib/shipping'
import { parseDbTime } from '@/lib/conversation-context'

interface LabelTodo {
  id: number
  title: string
  customer_name: string | null
  product: string
  address: ShipAddress | null
  source: 'todo' | 'order' | null
  order_number: string | null
  label_printed_at: string | null
  label_url: string | null
}

const TYPE_KEY = 'label-package-type'

function rememberedType(): string {
  try {
    const v = localStorage.getItem(TYPE_KEY)
    if (v && LABEL_TYPES.some(t => t.id === v)) return v
  } catch {}
  return LABEL_TYPES[0].id
}

function oneLine(a: ShipAddress): string {
  return [a.address_1, `${a.postcode} ${a.city}`.trim(), a.country].filter(Boolean).join(', ')
}

function printedOn(value: string): string {
  return parseDbTime(value).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', timeZone: 'Europe/Amsterdam' })
}

// Shipping to-do's with address and package type; the chosen ones become MyParcel labels
// in one go, as one A4 PDF (4 per sheet). `only` = opened from one to-do's own button.
// `finishOnPrint`: handled straight away from the to-do window, so printing sends it to the archive.
export default function LabelSheet({ only, finishOnPrint = false, onClose }: { only?: number; finishOnPrint?: boolean; onClose: () => void }) {
  const [todos, setTodos] = useState<LabelTodo[]>([])
  const [loading, setLoading] = useState(true)
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [addresses, setAddresses] = useState<Record<number, ShipAddress>>({})
  const [types, setTypes] = useState<Record<number, string>>({})
  const [products, setProducts] = useState<Record<number, string>>({})
  const [editing, setEditing] = useState<Set<number>>(new Set())
  const [start, setStart] = useState(1)
  const [printing, setPrinting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('/api/todos/labels')
        const data = await res.json()
        if (cancelled) return
        if (!res.ok) throw new Error(data.error || 'Laden mislukt')
        const list: LabelTodo[] = data.todos
        const type = rememberedType()
        const addr: Record<number, ShipAddress> = {}
        for (const t of list) {
          addr[t.id] = t.address ?? { name: t.customer_name || '', address_1: '', postcode: '', city: '', country: 'NL' }
        }
        setTodos(list)
        setAddresses(addr)
        setTypes(Object.fromEntries(list.map(t => [t.id, type])))
        setProducts(Object.fromEntries(list.map(t => [t.id, t.product || ''])))
        // Already printed ones stay unticked: a new label is a new (paid) shipment; "Opnieuw openen" shows the old one
        const pick = list.filter(t => !t.label_printed_at && (!only || t.id === only))
        setChecked(new Set(pick.map(t => t.id)))
        // An address that cannot get a label yet opens for editing straight away
        setEditing(new Set(pick.filter(t => addressProblem(addr[t.id])).map(t => t.id)))
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Laden mislukt')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [only])

  const ready = todos.filter(t => checked.has(t.id) && !addressProblem(addresses[t.id]))

  function toggle(set: Set<number>, id: number): Set<number> {
    const n = new Set(set)
    if (n.has(id)) n.delete(id); else n.add(id)
    return n
  }

  function setType(id: number, type: string) {
    setTypes(t => ({ ...t, [id]: type }))
    try { localStorage.setItem(TYPE_KEY, type) } catch {}
  }

  async function print() {
    if (!ready.length) return
    // Opened on the tap itself, so a pop-up blocker lets it through; the PDF follows
    const win = window.open('', '_blank')
    try { win?.document.write('<p style="font-family:sans-serif;padding:24px">Labels worden gemaakt…</p>') } catch {}
    setPrinting(true)
    setError(null)
    try {
      const res = await fetch('/api/todos/labels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: ready.map(t => ({ id: t.id, address: addresses[t.id], package_type: types[t.id], product: products[t.id] })),
          start,
          done: finishOnPrint,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Labels aanmaken mislukt')
      setPdfUrl(data.pdf_url)
      if (win && !win.closed) win.location.href = data.pdf_url
      announceTodosChanged()
    } catch (e) {
      win?.close()
      setError(e instanceof Error ? e.message : 'Labels aanmaken mislukt')
    } finally {
      setPrinting(false)
    }
  }

  return (
    <Sheet onClose={onClose} desktopWidth="md:w-[560px]" closeOnBackdrop={false} tall>
      <div className="flex items-center gap-2 px-5 py-3 border-b border-border shrink-0">
        <Printer className="w-4 h-4 text-accent" />
        <h3 className="text-text-primary font-semibold flex-1">Labels printen</h3>
      </div>

      {pdfUrl ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 px-5 py-10 text-center">
          <span className="w-12 h-12 rounded-full bg-success/10 flex items-center justify-center">
            <Check className="w-6 h-6 text-success" />
          </span>
          <p className="text-text-primary text-sm">
            {finishOnPrint ? 'Label aangemaakt in MyParcel. De to-do staat in het archief.' : 'Labels aangemaakt in MyParcel.'}
          </p>
          <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="h-12 px-6 rounded-xl bg-accent text-white font-medium flex items-center gap-2">
            <Printer className="w-4 h-4" /> Labels openen
          </a>
          <button onClick={onClose} className="h-11 px-6 text-text-secondary text-sm">Sluiten</button>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex items-center gap-2 text-text-tertiary text-sm py-10 justify-center">
                <Loader2 className="w-4 h-4 animate-spin" /> Laden…
              </div>
            ) : !todos.length ? (
              <p className="text-text-tertiary text-sm text-center py-10 px-5">Geen open to-do&apos;s om te versturen.</p>
            ) : (
              <ul className="divide-y divide-border">
                {todos.map(t => {
                  const address = addresses[t.id]
                  const problem = addressProblem(address)
                  const on = checked.has(t.id) && !problem
                  const open = editing.has(t.id)
                  return (
                    <li key={t.id} className="flex items-start gap-1 py-2 pr-4">
                      <button
                        onClick={() => setChecked(c => toggle(c, t.id))}
                        disabled={!!problem}
                        aria-label={on ? 'Niet printen' : 'Printen'}
                        aria-pressed={on}
                        className="w-11 h-11 shrink-0 flex items-center justify-center disabled:opacity-40"
                      >
                        <span className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-colors ${on ? 'bg-accent border-accent' : 'border-text-tertiary/50'}`}>
                          {on && <Check className="w-3 h-3 text-white" strokeWidth={3} />}
                        </span>
                      </button>
                      <div className="flex-1 min-w-0 pt-2.5 space-y-1.5">
                        <div className="text-sm text-text-primary">{t.title}</div>
                        {t.label_printed_at && (
                          <div className="text-[11px] text-success flex items-center gap-1">
                            <Check className="w-3 h-3" /> Label geprint op {printedOn(t.label_printed_at)}
                            {t.label_url && (
                              <> · <a href={t.label_url} target="_blank" rel="noopener noreferrer" className="text-accent underline">Opnieuw openen</a></>
                            )}
                          </div>
                        )}
                        {open ? (
                          <AddressFields value={address} onChange={a => setAddresses(s => ({ ...s, [t.id]: a }))} />
                        ) : (
                          <div className="flex items-start gap-2">
                            <div className="flex-1 min-w-0 text-xs text-text-secondary">
                              {address.name && <span className="text-text-primary">{address.name}</span>}
                              {address.address_1 && <div>{oneLine(address)}</div>}
                              <div className="text-text-tertiary text-[11px]">
                                {t.source === 'todo' ? 'Adres van de to-do' : t.source === 'order' ? `Adres uit bestelling #${t.order_number}` : 'Geen adres gevonden'}
                              </div>
                            </div>
                            <button
                              onClick={() => setEditing(s => toggle(s, t.id))}
                              className="h-8 px-2 -mt-1 shrink-0 flex items-center gap-1 text-xs text-accent"
                            >
                              <Pencil className="w-3 h-3" /> Wijzig
                            </button>
                          </div>
                        )}
                        {problem && <p className="text-danger text-xs">{problem}</p>}
                        <input
                          value={products[t.id] ?? ''}
                          onChange={e => setProducts(s => ({ ...s, [t.id]: e.target.value }))}
                          maxLength={LABEL_TEXT_MAX}
                          aria-label="Product op het label"
                          placeholder="Product op het label"
                          className="w-full h-9 bg-surface-2 text-text-primary text-base md:text-sm px-2 rounded-lg border border-border outline-none focus:border-accent"
                        />
                        <select
                          value={types[t.id]}
                          onChange={e => setType(t.id, e.target.value)}
                          aria-label="Pakkettype"
                          className="h-9 bg-surface-2 text-text-primary text-sm px-2 rounded-lg border border-border outline-none focus:border-accent"
                        >
                          {LABEL_TYPES.map(lt => <option key={lt.id} value={lt.id}>{lt.label}</option>)}
                        </select>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-border px-5 py-3 space-y-3 shrink-0">
            {error && <p className="text-danger text-sm">{error}</p>}
            <label className="flex items-center gap-2 text-sm text-text-secondary">
              Begin op vak
              <select
                value={start}
                onChange={e => setStart(Number(e.target.value))}
                className="h-9 bg-surface-2 text-text-primary px-2 rounded-lg border border-border outline-none focus:border-accent"
              >
                <option value={1}>1 · linksboven</option>
                <option value={2}>2 · rechtsboven</option>
                <option value={3}>3 · linksonder</option>
                <option value={4}>4 · rechtsonder</option>
              </select>
            </label>
            <div className="flex gap-3">
              <button type="button" onClick={onClose} className="flex-1 h-12 rounded-xl text-text-primary bg-surface-2 font-medium">
                Annuleren
              </button>
              <button
                type="button"
                onClick={print}
                disabled={printing || !ready.length}
                className="flex-1 h-12 rounded-xl bg-accent text-white font-medium disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {printing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                {printing ? 'Bezig…' : ready.length === 1 ? 'Print 1 label' : `Print ${ready.length} labels`}
              </button>
            </div>
          </div>
        </>
      )}
    </Sheet>
  )
}
