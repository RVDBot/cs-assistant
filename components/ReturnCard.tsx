'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { PackageOpen, ExternalLink, Loader2, AlertTriangle } from 'lucide-react'
import { formatDate } from '@/lib/utils'
import type { RefundPlan, ReturnStatus } from '@/lib/returns'

export interface ReturnItem {
  id: number
  title: string
  status: ReturnStatus
  order_number: string
  customer_name: string | null
  country: string | null
  item_count: number
  returned_at: string
  seen: boolean
  conversation_id: number | null
  reason: string
  damaged: boolean
  lines: { sku: string; name: string | null; quantity: number; damaged: boolean }[]
  plan: RefundPlan | null
  order_status: string | null
  payment_method_title: string | null
  refund_amount: number | null
  refunded_at: string | null
  refunding: boolean
  admin_url: string
}

const euro = (n: number) => `€ ${n.toFixed(2).replace('.', ',')}`
const round2 = (n: number) => Math.round(n * 100) / 100

function initialSelection(plan: RefundPlan | null) {
  return {
    lineIds: plan ? plan.lines.filter(l => l.checked).map(l => l.lineId) : [],
    shipping: !!plan?.shipping?.checked,
  }
}

// A return the fulfilment centre processed, in the chat with that customer. Only
// "Ja, terugbetalen" moves money, for the lines and amount shown.
export default function ReturnCard({ id, initial, onChanged, onClosed }: {
  id: number
  initial?: ReturnItem
  onChanged?: () => void
  onClosed?: () => void
}) {
  const [item, setItem] = useState<ReturnItem | null>(initial ?? null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selection, setSelection] = useState(() => initialSelection(initial?.plan ?? null))
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const markedSeen = useRef(false)

  const show = useCallback((data: ReturnItem) => {
    setItem(data)
    setSelection(initialSelection(data.plan))
  }, [])

  useEffect(() => {
    if (initial) return
    fetch(`/api/returns/${id}`)
      .then(async r => { if (!r.ok) throw new Error('Retour niet gevonden'); show(await r.json()) })
      .catch(e => setLoadError(e instanceof Error ? e.message : String(e)))
  }, [id, initial, show])

  useEffect(() => {
    if (!item || item.seen || markedSeen.current) return
    markedSeen.current = true
    fetch(`/api/returns/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seen: true }) }).catch(() => {})
  }, [id, item])

  if (loadError) return <div className="my-3 rounded-xl border border-border bg-surface-1 p-4 text-sm text-red-600">{loadError}</div>
  if (!item) return <div className="my-3 rounded-xl border border-border bg-surface-1 p-4 text-sm text-text-tertiary">Laden...</div>

  const orderLink = (
    <a href={item.admin_url} target="_blank" rel="noopener noreferrer" className="text-accent inline-flex items-center gap-1">
      {item.order_number} <ExternalLink className="w-3 h-3" />
    </a>
  )

  // Done: a one-line block that stays in the chat history
  if (item.status !== 'open') {
    return (
      <div className="my-3 flex justify-center">
        <div className="max-w-full flex items-start gap-2 rounded-2xl border border-border bg-surface-1 px-3 py-1.5 text-xs text-text-secondary">
          <PackageOpen className="w-3.5 h-3.5 mt-px text-accent shrink-0" />
          <span className="min-w-0">
            Retour ontvangen ({formatDate(item.returned_at)}) · {orderLink}
            {item.status === 'refunded' && item.refund_amount != null
              ? ` · ${euro(item.refund_amount)} terugbetaald${item.refunded_at ? ` op ${formatDate(item.refunded_at)}` : ''}`
              : ' · afgehandeld'}
          </span>
        </div>
      </div>
    )
  }

  const plan = item.plan
  const chosen = plan ? plan.lines.filter(l => !l.partOfSet && l.amount > 0 && selection.lineIds.includes(l.lineId)) : []
  const total = plan ? round2(chosen.reduce((s, l) => s + l.amount, 0) + (selection.shipping && plan.shipping ? plan.shipping.amount : 0)) : 0
  const tooMuch = !!plan && total > plan.maxRefundable + 0.001

  function toggle(lineId: number) {
    setConfirming(false)
    setSelection(s => ({ ...s, lineIds: s.lineIds.includes(lineId) ? s.lineIds.filter(x => x !== lineId) : [...s.lineIds, lineId] }))
  }

  async function refund() {
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/returns/${id}/refund`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineIds: selection.lineIds, shipping: selection.shipping, amount: total, refunded: plan?.refunded ?? 0 }),
      })
      const data = await res.json()
      if (!res.ok) {
        // Show the fresh state (refunded meanwhile, a refund still running) before trying again
        if (data.item) show(data.item)
        else fetch(`/api/returns/${id}`).then(r => (r.ok ? r.json() : null)).then(d => { if (d) setItem(d) }).catch(() => {})
        throw new Error(data.error || 'Terugbetalen mislukt')
      }
      show(data)
      onChanged?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  async function dismiss() {
    const res = await fetch(`/api/returns/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'dismissed' }) })
    if (res.ok) show(await res.json())
    onChanged?.()
    onClosed?.()
  }

  return (
    <div className="my-3 rounded-xl border border-accent/30 bg-surface-1 p-4 space-y-3 text-sm">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-full bg-accent/15 text-accent flex items-center justify-center shrink-0">
          <PackageOpen className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-text-primary font-semibold">{item.title}</p>
          <p className="text-text-tertiary text-xs mt-0.5">
            {orderLink}
            {item.customer_name ? ` · ${item.customer_name}` : ''}{item.country ? ` · ${item.country}` : ''}
            {` · verwerkt ${formatDate(item.returned_at)}`}
          </p>
          <p className="text-text-secondary text-xs mt-1">
            {item.reason}
            {item.damaged && <span className="ml-2 rounded-full bg-danger/10 text-danger px-2 py-0.5 font-medium">Beschadigd</span>}
          </p>
        </div>
      </div>

      {item.order_status === 'cancelled' && (
        <p className="flex items-start gap-1.5 text-warning text-xs font-medium">
          <AlertTriangle className="w-4 h-4 shrink-0" /> De bestelling staat op geannuleerd: controleer of er al buiten WooCommerce is terugbetaald.
        </p>
      )}
      {plan && plan.refunded > 0 && (
        <p className="flex items-start gap-1.5 text-warning text-xs font-medium">
          <AlertTriangle className="w-4 h-4 shrink-0" /> Er is al {euro(plan.refunded)} terugbetaald in WooCommerce. Er kan nog {euro(plan.maxRefundable)} terug.
        </p>
      )}
      {item.refunding && (
        <p className="flex items-start gap-1.5 text-warning text-xs font-medium">
          <AlertTriangle className="w-4 h-4 shrink-0" /> Een terugbetaling loopt of gaf geen antwoord. Controleer de bestelling in WooCommerce voordat je het opnieuw probeert.
        </p>
      )}

      {plan ? (
        <ul className="space-y-1.5">
          {plan.lines.map(l => {
            const selectable = !l.partOfSet && l.amount > 0
            return (
              <li key={l.lineId} className={l.partOfSet ? 'pl-7' : ''}>
                <label className={`flex items-start gap-2 ${selectable ? 'cursor-pointer' : ''}`}>
                  {selectable
                    ? <input type="checkbox" className="mt-0.5 w-4 h-4 accent-accent" checked={selection.lineIds.includes(l.lineId)} onChange={() => toggle(l.lineId)} disabled={busy} />
                    : !l.partOfSet && <span className="w-4 shrink-0" />}
                  <span className="flex-1 min-w-0">
                    <span className="text-text-primary">{l.qty}× {l.name}</span>
                    {l.sku && <span className="text-text-tertiary text-xs"> ({l.sku})</span>}
                    {l.note && <span className="block text-text-tertiary text-xs">{l.note}</span>}
                  </span>
                  {!l.partOfSet && <span className="text-text-secondary shrink-0">{euro(l.amount)}</span>}
                </label>
              </li>
            )
          })}
          {plan.shipping && (
            <li>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5 w-4 h-4 accent-accent" checked={selection.shipping} onChange={() => { setConfirming(false); setSelection(s => ({ ...s, shipping: !s.shipping })) }} disabled={busy} />
                <span className="flex-1 text-text-primary">Verzendkosten</span>
                <span className="text-text-secondary shrink-0">{euro(plan.shipping.amount)}</span>
              </label>
            </li>
          )}
          {plan.fullOrder && <li className="text-text-tertiary text-xs">De hele bestelling is retour.</li>}
        </ul>
      ) : (
        <div className="space-y-1">
          {item.lines.map(l => <p key={l.sku} className="text-text-primary">{l.quantity}× {l.name || l.sku}</p>)}
          <p className="text-text-tertiary text-xs">De bestelling is nog niet opgehaald uit WooCommerce; de app probeert het elk kwartier opnieuw.</p>
        </div>
      )}

      {confirming ? (
        <div className="rounded-lg border border-warning/40 bg-warning-subtle p-3 space-y-2">
          <p className="text-text-primary">
            {euro(total)} terugstorten{item.payment_method_title ? ` via ${item.payment_method_title}` : ''}{item.customer_name ? ` aan ${item.customer_name}` : ''}? Dit kan niet ongedaan worden.
          </p>
          <div className="flex flex-wrap gap-2">
            <button onClick={refund} disabled={busy} className="h-10 px-4 rounded-lg bg-accent text-white font-medium inline-flex items-center gap-2 disabled:opacity-60">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} Ja, terugbetalen
            </button>
            <button onClick={() => setConfirming(false)} disabled={busy} className="h-10 px-4 rounded-lg border border-border text-text-secondary hover:bg-surface-2">Annuleren</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {plan && (
            <button onClick={() => { setError(null); setConfirming(true) }} disabled={total <= 0 || tooMuch || busy || item.refunding} className="h-10 px-4 rounded-lg bg-accent text-white font-medium disabled:opacity-50">
              Terugbetalen {euro(total)}
            </button>
          )}
          <a href={item.admin_url} target="_blank" rel="noopener noreferrer" className="h-10 px-3 rounded-lg border border-border text-text-secondary hover:bg-surface-2 inline-flex items-center gap-1.5">
            Bestelling openen <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button onClick={dismiss} disabled={busy} className="h-10 px-3 rounded-lg border border-border text-text-secondary hover:bg-surface-2 ml-auto">Afgehandeld</button>
        </div>
      )}
      {error && <p className="text-red-600 text-xs">{error}</p>}
      {tooMuch && (
        <p className="text-warning text-xs font-medium">Dat is meer dan nog openstaat op de bestelling ({euro(plan!.maxRefundable)}). Haal een vinkje weg of betaal terug in WooCommerce.</p>
      )}
    </div>
  )
}
