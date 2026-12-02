'use client'

import { useEffect, useState } from 'react'
import { Loader2, Sparkles, Truck } from 'lucide-react'
import Sheet from './Sheet'
import AddressFields from './AddressFields'
import { addressProblem, LABEL_TEXT_MAX, type ShipAddress } from '@/lib/shipping'

const EMPTY_ADDRESS: ShipAddress = { name: '', address_1: '', postcode: '', city: '', country: 'NL' }

/** Tells the to-do list (and anything else) that the to-do's changed. */
export function announceTodosChanged() {
  window.dispatchEvent(new Event('todos-changed'))
}

// AI reads the whole conversation and proposes a to-do; the team member can adjust it
// and adds it to the list with OK.
export default function TodoSheet({ conversationId, onClose }: { conversationId: number; onClose: () => void }) {
  const [loading, setLoading] = useState(true)
  const [found, setFound] = useState(true)
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [ship, setShip] = useState(false)
  const [product, setProduct] = useState('')
  const [address, setAddress] = useState<ShipAddress>(EMPTY_ADDRESS)
  // Where the address came from, shown above the fields: 'gesprek', 'bestelling #1234' or none
  const [addressSource, setAddressSource] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('/api/todos/suggest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversation_id: conversationId }),
        })
        const data = await res.json()
        if (cancelled) return
        if (!res.ok) throw new Error(data.error || 'Voorstel mislukt')
        setFound(data.found)
        setTitle(data.title || '')
        setDetails(data.details || '')
        setShip(!!data.ship)
        setProduct(data.product || '')
        // The customer's own (new) address from the conversation wins over the order's
        if (data.address) {
          setAddress(data.address)
          setAddressSource('Adres uit het gesprek')
        } else if (data.order_address) {
          setAddress(data.order_address)
          setAddressSource(`Adres uit bestelling #${data.order_number}`)
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Voorstel mislukt')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [conversationId])

  async function save() {
    if (!title.trim()) return
    setSaving(true)
    try {
      const res = await fetch('/api/todos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversation_id: conversationId, title, details, ship, ship_product: ship ? product : '', ship_address: ship ? address : null }),
      })
      if (!res.ok) throw new Error((await res.json()).error || 'Opslaan mislukt')
      announceTodosChanged()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Opslaan mislukt')
      setSaving(false)
    }
  }

  return (
    <Sheet onClose={onClose} desktopWidth="md:w-[480px]" closeOnBackdrop={false}>
      <form onSubmit={e => { e.preventDefault(); save() }} className="px-5 pt-2 pb-5 space-y-4 overflow-y-auto">
        <h3 className="text-text-primary font-semibold flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-accent" /> To-do uit dit gesprek
        </h3>

        {loading ? (
          <div className="flex items-center gap-2 text-text-tertiary text-sm py-8 justify-center">
            <Loader2 className="w-4 h-4 animate-spin" /> AI leest het gesprek…
          </div>
        ) : (
          <>
            {!found && !error && (
              <p className="text-text-secondary text-sm">De AI vond geen openstaande actie in dit gesprek. Je kunt er zelf een invullen.</p>
            )}
            {error && <p className="text-danger text-sm">{error}</p>}
            <label className="block space-y-1.5">
              <span className="text-text-tertiary text-xs">To-do</span>
              <input
                autoFocus={!found}
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="Bijv. vervangend handvat opsturen"
                className="w-full h-12 bg-surface-2 text-text-primary text-base px-4 rounded-xl outline-none border border-border focus:border-accent"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-text-tertiary text-xs">Details</span>
              <textarea
                value={details}
                onChange={e => setDetails(e.target.value)}
                rows={4}
                placeholder="Product, maat, adres, bestelnummer…"
                className="w-full bg-surface-2 text-text-primary text-base md:text-sm px-4 py-3 rounded-xl outline-none border border-border focus:border-accent resize-none"
              />
            </label>
            <label className="flex items-center gap-3 min-h-11 cursor-pointer">
              <input type="checkbox" checked={ship} onChange={e => setShip(e.target.checked)} className="w-5 h-5 accent-accent" />
              <Truck className="w-4 h-4 text-text-tertiary" />
              <span className="text-text-primary text-sm">Verzenden <span className="text-text-tertiary">· label via MyParcel</span></span>
            </label>
            {ship && (
              <div className="space-y-2">
                <label className="block space-y-1.5">
                  <span className="text-text-tertiary text-xs">Product op het label</span>
                  <input
                    value={product}
                    onChange={e => setProduct(e.target.value)}
                    maxLength={LABEL_TEXT_MAX}
                    placeholder="Bijv. Uncoated kabel 3 m"
                    className="w-full h-11 bg-surface-2 text-text-primary text-base md:text-sm px-3 rounded-lg outline-none border border-border focus:border-accent"
                  />
                </label>
                <p className="text-text-tertiary text-xs">{addressSource || 'Geen adres gevonden. Vul het in, of later bij het printen.'}</p>
                <AddressFields value={address} onChange={setAddress} />
                {addressProblem(address) && <p className="text-warning text-xs">{addressProblem(address)}</p>}
              </div>
            )}
          </>
        )}

        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 h-12 rounded-xl text-text-primary bg-surface-2 font-medium">
            Annuleren
          </button>
          <button type="submit" disabled={loading || saving || !title.trim()} className="flex-1 h-12 rounded-xl bg-accent text-white font-medium disabled:opacity-50">
            {saving ? 'Toevoegen…' : 'OK'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
