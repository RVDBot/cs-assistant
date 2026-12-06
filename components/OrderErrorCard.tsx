'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, ExternalLink, Loader2, Check } from 'lucide-react'
import { formatDate } from '@/lib/utils'
import type { OrderErrorKind, OrderErrorStatus, OrderErrorSuggestion, ShippingFields } from '@/lib/order-error'

interface Item {
  id: number
  title: string
  kind: OrderErrorKind
  status: OrderErrorStatus
  order_number: string
  customer_name: string | null
  country: string | null
  occurrences: number
  first_seen: string
  last_seen: string
  reopened: boolean
  message: string
  skus: string[]
  suggestion: OrderErrorSuggestion | null
  fixed_address: ShippingFields | null
  current: ShippingFields | null
  admin_url: string
}

const input = 'h-10 bg-surface-1 text-text-primary text-base md:text-sm px-3 rounded-lg outline-none border border-border focus:border-accent'
const EMPTY: ShippingFields = { address_1: '', address_2: '', postcode: '', city: '', country: '' }

function addressLines(a: ShippingFields): string[] {
  return [a.address_1, a.address_2, `${a.postcode} ${a.city}`.trim(), a.country].filter(s => s && s.trim())
}

// The problem with an order, above the chat with that customer: what the fulfilment centre
// reported and the proposed fix. Only "Adres aanpassen" changes the order.
export default function OrderErrorCard({ id, onChanged, onClosed }: { id: number; onChanged?: () => void; onClosed?: () => void }) {
  const [item, setItem] = useState<Item | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [address, setAddress] = useState<ShippingFields>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [showMessage, setShowMessage] = useState(false)
  const markedSeen = useRef<number | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/order-errors/${id}`)
      if (!res.ok) throw new Error('Orderfout niet gevonden')
      const data: Item = await res.json()
      setItem(data)
      const proposal = data.status === 'fixed' && data.fixed_address
        ? data.fixed_address
        : data.suggestion?.type === 'address' ? data.suggestion.address : data.current
      setAddress(proposal || EMPTY)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [id])

  useEffect(() => {
    setItem(null); setError(null); setSaveError(null); setShowMessage(false)
    load()
    if (markedSeen.current !== id) {
      markedSeen.current = id
      fetch(`/api/order-errors/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seen: true }) })
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, load])

  async function fixAddress() {
    setSaving(true); setSaveError(null)
    try {
      const res = await fetch(`/api/order-errors/${id}/fix-address`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(address),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Aanpassen mislukt')
      setItem(data)
      if (data.fixed_address) setAddress(data.fixed_address)
      onChanged?.()
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  async function dismiss() {
    await fetch(`/api/order-errors/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'dismissed' }) })
    onChanged?.()
    onClosed?.()
  }

  if (error) return <div className="mb-4 rounded-xl border border-border bg-surface-1 p-4 text-sm text-red-600">{error}</div>
  if (!item) return <div className="mb-4 rounded-xl border border-border bg-surface-1 p-4 text-sm text-text-tertiary">Laden...</div>

  const set = (key: keyof ShippingFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setAddress(a => ({ ...a, [key]: key === 'country' ? e.target.value.toUpperCase() : e.target.value }))
  const fixed = item.status === 'fixed'
  const suggestion = item.suggestion

  return (
    <div className="mb-4 rounded-xl border border-warning/30 bg-warning-subtle p-4 space-y-3 text-sm">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-full bg-warning/15 text-warning flex items-center justify-center shrink-0">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-text-primary font-semibold">{item.title}</p>
          <p className="text-text-tertiary text-xs mt-0.5">
            <a href={item.admin_url} target="_blank" rel="noopener noreferrer" className="text-accent inline-flex items-center gap-1">
              {item.order_number} <ExternalLink className="w-3 h-3" />
            </a>
            {item.customer_name ? ` · ${item.customer_name}` : ''}{item.country ? ` · ${item.country}` : ''}
            {` · ${item.occurrences}× gemeld · eerste ${formatDate(item.first_seen)}, laatste ${formatDate(item.last_seen)}`}
          </p>
          {item.reopened && item.status === 'open' && (
            <p className="text-warning text-xs font-medium mt-1">Komt terug na aanpassing</p>
          )}
        </div>
      </div>

      <button onClick={() => setShowMessage(v => !v)} className="flex items-center gap-1 text-text-tertiary text-xs">
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showMessage ? 'rotate-180' : ''}`} /> Melding van het fulfilmentcentrum
      </button>
      {showMessage && <p className="text-text-secondary text-xs bg-surface-1 rounded-lg p-2 break-words">{item.message}</p>}

      {item.kind === 'address' && (
        <div className="space-y-3">
          {item.current && (
            <div>
              <p className="text-text-tertiary text-xs font-medium mb-1">Nu in de bestelling</p>
              <p className="text-text-primary">{addressLines(item.current).join(', ')}</p>
            </div>
          )}
          <div className="space-y-2">
            <p className="text-text-tertiary text-xs font-medium">{fixed ? 'Aangepast adres' : 'Voorstel'}</p>
            <input aria-label="Straat en huisnummer" placeholder="Straat en huisnummer" value={address.address_1} onChange={set('address_1')} disabled={fixed} className={`${input} w-full`} />
            <input aria-label="Adresregel 2" placeholder="Adresregel 2 (verdieping, appartement)" value={address.address_2} onChange={set('address_2')} disabled={fixed} className={`${input} w-full`} />
            <div className="flex gap-2">
              <input aria-label="Postcode" placeholder="Postcode" value={address.postcode} onChange={set('postcode')} disabled={fixed} className={`${input} w-28 shrink-0`} />
              <input aria-label="Plaats" placeholder="Plaats" value={address.city} onChange={set('city')} disabled={fixed} className={`${input} flex-1 min-w-0`} />
              <input aria-label="Land" placeholder="DE" maxLength={2} value={address.country} onChange={set('country')} disabled={fixed} className={`${input} w-14 shrink-0 text-center`} />
            </div>
            {suggestion?.type === 'address' && suggestion.explanation && !fixed && (
              <p className="text-text-secondary text-xs">{suggestion.explanation}</p>
            )}
            {!suggestion && !fixed && <p className="text-text-tertiary text-xs">Geen voorstel; pas het adres zelf aan of neem contact op met de klant.</p>}
          </div>
          {fixed ? (
            <p className="flex items-center gap-1.5 text-success text-xs font-medium"><Check className="w-4 h-4" /> Aangepast — wacht op fulfilment</p>
          ) : (
            <button onClick={fixAddress} disabled={saving} className="h-10 px-4 rounded-lg bg-accent text-white font-medium inline-flex items-center gap-2 disabled:opacity-60">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />} Adres aanpassen
            </button>
          )}
          {saveError && <p className="text-red-600 text-xs">{saveError}</p>}
        </div>
      )}

      {item.kind === 'stock' && (
        <div className="space-y-3">
          {suggestion?.type === 'stock' ? suggestion.items.map(line => (
            <div key={line.sku} className="space-y-1">
              <p className="text-text-primary">
                <span className="font-medium">Uitverkocht:</span> {line.name}{line.variant ? ` – ${line.variant}` : ''} <span className="text-text-tertiary">({line.sku}){line.quantity ? ` · ${line.quantity}×` : ''}</span>
              </p>
              {line.alternatives.length ? (
                <ul className="space-y-0.5">
                  <li className="text-text-tertiary text-xs font-medium">Op voorraad als alternatief</li>
                  {line.alternatives.map(a => (
                    <li key={a.sku} className="text-text-secondary">
                      {a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer" className="text-accent">{a.name}{a.variant ? ` – ${a.variant}` : ''}</a> : `${a.name}${a.variant ? ` – ${a.variant}` : ''}`}
                      <span className="text-text-tertiary"> ({a.sku}{a.stock !== null ? ` · ${a.stock} op voorraad` : ''})</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-text-tertiary">Geen alternatief op voorraad</p>}
            </div>
          )) : <p className="text-text-primary"><span className="font-medium">Uitverkocht:</span> {item.skus.join(', ') || 'onbekend artikel'} <span className="text-text-tertiary">(geen productgegevens gevonden)</span></p>}
        </div>
      )}

      <div className="flex justify-end">
        <button onClick={dismiss} className="h-9 px-3 rounded-lg border border-border text-text-secondary hover:bg-surface-2">Afgehandeld</button>
      </div>
    </div>
  )
}
