'use client'

import { useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'

/** Settings → WhatsApp: fetch inbound messages Twilio has but the app missed. */
export default function RecoverMissed() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  async function recover() {
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch('/api/twilio/recover', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setResult(data.error || 'Ophalen mislukt')
      } else if (data.stored === 0) {
        setResult('Geen gemiste berichten: alles staat al in de app.')
      } else {
        setResult(`${data.stored} gemist${data.stored === 1 ? ' bericht' : 'e berichten'} opgehaald. Je vindt ze bij de gesprekken.`)
      }
    } catch {
      setResult('Ophalen mislukt: geen verbinding')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-1.5">
      <label className="text-text-tertiary text-xs font-medium">Gemiste berichten</label>
      <button
        type="button"
        onClick={recover}
        disabled={busy}
        className="h-10 flex items-center gap-1.5 text-sm md:text-xs bg-surface-2 text-text-primary px-4 rounded-lg hover:bg-border transition-colors disabled:opacity-50"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        {busy ? 'Bezig met ophalen…' : 'Gemiste berichten ophalen'}
      </button>
      <p className="text-text-tertiary text-[11px]">
        {result ?? 'Haalt WhatsApp-berichten van de laatste 48 uur op bij Twilio die niet in de app staan.'}
      </p>
    </div>
  )
}
