'use client'

import { useEffect, useState } from 'react'
import { Check, Loader2, Printer, ShoppingCart, Sparkles, Truck } from 'lucide-react'
import Sheet from './Sheet'
import AddressFields from './AddressFields'
import LabelSheet from './LabelSheet'
import { addressProblem, LABEL_TEXT_MAX, type ShipAddress } from '@/lib/shipping'

const EMPTY_ADDRESS: ShipAddress = { name: '', address_1: '', postcode: '', city: '', country: 'NL' }

/** Tells the to-do list (and anything else) that the to-do's changed. */
export function announceTodosChanged() {
  window.dispatchEvent(new Event('todos-changed'))
}

// AI reads the whole conversation and proposes a to-do; the team member can adjust it
// and adds it to the list with OK. A shipment can also be handled straight away: make the
// WooCommerce order or print the label, and the to-do goes to the archive instead of the list.
export default function TodoSheet({ conversationId, onClose }: { conversationId: number; onClose: () => void }) {
  const [loading, setLoading] = useState(true)
  const [found, setFound] = useState(true)
  // The conversation has no messages yet: the AI had nothing to read
  const [empty, setEmpty] = useState(false)
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<null | 'save' | 'order' | 'label'>(null)
  // Handled straight away: the label window for this to-do, or the order that was made
  const [labelFor, setLabelFor] = useState<number | null>(null)
  const [orderMade, setOrderMade] = useState<{ number: string | null; url: string } | null>(null)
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
        setEmpty(!!data.empty)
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

  const payload = () => ({ conversation_id: conversationId, title, details, ship, ship_product: ship ? product : '', ship_address: ship ? address : null })

  async function post(body: object): Promise<{ id: number; admin_url?: string; number?: string | null }> {
    const res = await fetch('/api/todos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'Opslaan mislukt')
    return data
  }

  async function save() {
    if (!title.trim() || busy) return
    setBusy('save')
    setError(null)
    try {
      await post(payload())
      announceTodosChanged()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Opslaan mislukt')
      setBusy(null)
    }
  }

  // The order straight away: made with the address and customer details, then WooCommerce opens
  // to add the product. The to-do goes to the archive with it; if the order fails nothing is kept.
  async function orderNow() {
    if (!title.trim() || busy || addressProblem(address)) return
    // Opened on the tap itself, so a pop-up blocker lets it through; the order follows
    const win = window.open('', '_blank')
    try { win?.document.write('<p style="font-family:sans-serif;padding:24px">Bestelling wordt aangemaakt…</p>') } catch {}
    setBusy('order')
    setError(null)
    try {
      const data = await post({ ...payload(), then: 'order' })
      announceTodosChanged()
      if (win && !win.closed && data.admin_url) {
        win.location.href = data.admin_url
        onClose()
      } else {
        setOrderMade({ number: data.number ?? null, url: data.admin_url || '' })
      }
    } catch (e) {
      win?.close()
      setError(e instanceof Error ? e.message : 'Bestelling aanmaken mislukt')
      setBusy(null)
    }
  }

  // The label straight away: the to-do is kept and the label window opens for just this one;
  // printing there sends it to the archive. Closed without printing, it stays on the list.
  async function labelNow() {
    if (!title.trim() || busy) return
    setBusy('label')
    setError(null)
    try {
      const { id } = await post(payload())
      announceTodosChanged()
      setLabelFor(id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Opslaan mislukt')
      setBusy(null)
    }
  }

  if (labelFor) return <LabelSheet only={labelFor} finishOnPrint onClose={() => { announceTodosChanged(); onClose() }} />

  if (orderMade) {
    return (
      <Sheet onClose={onClose} desktopWidth="md:w-[480px]">
        <div className="px-5 pt-4 pb-6 flex flex-col items-center gap-4 text-center">
          <span className="w-12 h-12 rounded-full bg-success/10 flex items-center justify-center">
            <Check className="w-6 h-6 text-success" />
          </span>
          <p className="text-text-primary text-sm">
            Bestelling{orderMade.number ? ` #${orderMade.number}` : ''} staat klaar. Voeg het product toe in WooCommerce en sla hem op.
          </p>
          <a href={orderMade.url} target="_blank" rel="noopener noreferrer" onClick={onClose} className="h-12 px-6 rounded-xl bg-accent text-white font-medium flex items-center gap-2">
            <ShoppingCart className="w-4 h-4" /> Openen in WooCommerce
          </a>
          <button type="button" onClick={onClose} className="h-11 px-6 text-text-secondary text-sm">Sluiten</button>
        </div>
      </Sheet>
    )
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
              <p className="text-text-secondary text-sm">{empty
                ? 'Dit gesprek heeft nog geen berichten. Vul de to-do zelf in.'
                : 'De AI vond geen openstaande actie in dit gesprek. Je kunt er zelf een invullen.'}</p>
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

        {ship && !loading && (
          <div className="space-y-2">
            <p className="text-text-tertiary text-xs">Meteen afhandelen? Dan komt de to-do direct in het archief.</p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={orderNow}
                disabled={!!busy || !title.trim() || !!addressProblem(address)}
                title={addressProblem(address) || 'Nieuwe bestelling in WooCommerce, met dit adres'}
                className="h-12 rounded-xl bg-accent-subtle text-accent text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {busy === 'order' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingCart className="w-4 h-4" />} Bestelling aanmaken
              </button>
              <button
                type="button"
                onClick={labelNow}
                disabled={!!busy || !title.trim()}
                title="Label via MyParcel"
                className="h-12 rounded-xl bg-accent-subtle text-accent text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {busy === 'label' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />} Label printen
              </button>
            </div>
          </div>
        )}

        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 h-12 rounded-xl text-text-primary bg-surface-2 font-medium">
            Annuleren
          </button>
          <button type="submit" disabled={loading || !!busy || !title.trim()} className="flex-1 h-12 rounded-xl bg-accent text-white font-medium disabled:opacity-50">
            {busy === 'save' ? 'Toevoegen…' : ship ? 'Als to-do bewaren' : 'OK'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
