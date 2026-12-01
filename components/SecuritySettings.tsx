'use client'

import { useCallback, useEffect, useState } from 'react'
import { startRegistration } from '@simplewebauthn/browser'
import { KeyRound, Plus, Pencil, Trash2, Copy, Check, LogOut, Loader2 } from 'lucide-react'
import { withStepUp } from './stepUp'

interface SecurityData {
  passkeys: { id: string; name: string; createdAt: number; lastUsedAt: number | null }[]
  recoveryCodesLeft: number
}

const day = (ms: number | null) => ms ? new Date(ms).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }) : null

const json = (method: string, body?: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

async function errorOf(res: Response, fallback: string) {
  const body = await res.json().catch(() => null)
  return body?.error && body.error !== 'stepup_required' ? body.error : fallback
}

// Settings → Algemeen → Beveiliging: passkeys, recovery codes, password and logging out
// everywhere. Devices with push notifications are listed under Meldingen.
export default function SecuritySettings() {
  const [data, setData] = useState<SecurityData | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [newCodes, setNewCodes] = useState<string[] | null>(null)
  const [copied, setCopied] = useState(false)
  const [newPassword, setNewPassword] = useState('')

  const load = useCallback(async () => {
    const res = await fetch('/api/auth/passkeys')
    if (res.ok) setData(await res.json())
  }, [])

  useEffect(() => { load() }, [load])

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key)
    setMessage(null)
    try {
      await action()
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'Er ging iets mis', error: true })
    } finally {
      setBusy(null)
      load()
    }
  }

  const addPasskey = () => run('add', async () => {
    const optionsRes = await withStepUp(() => fetch('/api/auth/passkeys/register-options', json('POST')))
    if (!optionsRes.ok) throw new Error(await errorOf(optionsRes, 'Niet bevestigd'))
    let response
    try {
      response = await startRegistration({ optionsJSON: await optionsRes.json() })
    } catch {
      throw new Error('Passkey aanmaken geannuleerd')
    }
    const res = await fetch('/api/auth/passkeys/register-verify', json('POST', { response }))
    if (!res.ok) throw new Error(await errorOf(res, 'Passkey toevoegen mislukt'))
    const { recoveryCodes } = await res.json()
    if (recoveryCodes) setNewCodes(recoveryCodes)
    setMessage({ text: 'Passkey toegevoegd. Andere apparaten zijn uitgelogd.' })
  })

  const rename = (id: string, current: string) => run(`rename-${id}`, async () => {
    const name = prompt('Naam van deze passkey', current)?.trim()
    if (!name || name === current) return
    const res = await fetch(`/api/auth/passkeys/${encodeURIComponent(id)}`, json('PATCH', { name }))
    if (!res.ok) throw new Error(await errorOf(res, 'Hernoemen mislukt'))
  })

  const removePasskey = (id: string, name: string) => run(`remove-${id}`, async () => {
    const last = data?.passkeys.length === 1
    const question = last
      ? `"${name}" is je laatste passkey. Daarna kun je weer met alleen je wachtwoord inloggen. Weet je het zeker?`
      : `Passkey "${name}" verwijderen?`
    if (!confirm(question)) return
    const res = await withStepUp(() => fetch(`/api/auth/passkeys/${encodeURIComponent(id)}`, json('DELETE')))
    if (!res.ok) throw new Error(await errorOf(res, 'Verwijderen mislukt'))
    setMessage({ text: 'Passkey verwijderd. Andere apparaten zijn uitgelogd.' })
  })

  const regenerateCodes = () => run('codes', async () => {
    if (!confirm('Nieuwe herstelcodes maken? De oude werken daarna niet meer.')) return
    const res = await withStepUp(() => fetch('/api/auth/recovery-codes', json('POST')))
    if (!res.ok) throw new Error(await errorOf(res, 'Niet gelukt'))
    setNewCodes((await res.json()).recoveryCodes)
  })

  const changePassword = () => run('password', async () => {
    const res = await withStepUp(() => fetch('/api/auth/password', json('POST', { password: newPassword })))
    if (!res.ok) throw new Error(await errorOf(res, 'Wachtwoord wijzigen mislukt'))
    setNewPassword('')
    setMessage({ text: 'Wachtwoord gewijzigd. Andere apparaten zijn uitgelogd.' })
  })

  const logoutAll = () => run('logout-all', async () => {
    if (!confirm('Alle andere apparaten uitloggen? Pushmeldingen blijven gewoon binnenkomen.')) return
    const res = await fetch('/api/auth/logout-all', json('POST'))
    if (!res.ok) throw new Error(await errorOf(res, 'Niet gelukt'))
    setMessage({ text: 'Alle andere apparaten zijn uitgelogd.' })
  })

  const copyCodes = async () => {
    if (!newCodes) return
    await navigator.clipboard.writeText(newCodes.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  if (!data) return <Loader2 className="w-4 h-4 animate-spin text-accent" />

  const hasPasskeys = data.passkeys.length > 0
  const button = 'h-10 flex items-center gap-1.5 text-sm md:text-xs bg-surface-2 text-text-primary px-4 rounded-lg hover:bg-border transition-colors disabled:opacity-50'
  const iconButton = 'w-10 h-10 flex items-center justify-center rounded-lg text-text-tertiary hover:text-text-primary hover:bg-surface-2 transition-colors'

  return (
    <div className="space-y-5">
      {message && <p className={`text-xs ${message.error ? 'text-danger' : 'text-text-secondary'}`}>{message.text}</p>}

      {newCodes && (
        <div className="rounded-lg border border-border p-4 space-y-3">
          <p className="text-text-primary text-sm font-medium">Je herstelcodes</p>
          <p className="text-text-tertiary text-xs">
            Bewaar ze nu in Proton Pass. Je ziet ze maar één keer. Met je wachtwoord plus één code kom je erin als je passkey onbereikbaar is; elke code werkt één keer.
          </p>
          <div className="grid grid-cols-2 gap-1 font-mono text-sm text-text-primary">
            {newCodes.map(c => <span key={c}>{c}</span>)}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={copyCodes} className={button}>
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Gekopieerd' : 'Kopiëren'}
            </button>
            <button type="button" onClick={() => setNewCodes(null)} className="h-10 text-sm md:text-xs bg-accent text-white px-4 rounded-lg hover:bg-accent-hover">
              Ik heb ze bewaard
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-text-tertiary text-xs font-medium">Passkeys</p>
        {!hasPasskeys && (
          <p className="text-text-tertiary text-xs">
            Voeg een passkey toe zodat inloggen Face ID of Touch ID vraagt, en je wachtwoord alleen niet meer genoeg is. Via iCloud-sleutelhanger staat hij meteen op je Mac en iPhone.
          </p>
        )}
        {data.passkeys.map(p => (
          <div key={p.id} className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound className="w-4 h-4 text-text-tertiary shrink-0" />
              <div className="min-w-0">
                <p className="text-text-primary text-sm truncate">{p.name}</p>
                <p className="text-text-tertiary text-[11px]">
                  toegevoegd {day(p.createdAt)}{p.lastUsedAt ? ` · laatst gebruikt ${day(p.lastUsedAt)}` : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center shrink-0">
              <button type="button" onClick={() => rename(p.id, p.name)} disabled={!!busy} className={iconButton} title="Hernoemen">
                <Pencil className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => removePasskey(p.id, p.name)} disabled={!!busy} className={iconButton} title="Verwijderen">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
        <button type="button" onClick={addPasskey} disabled={!!busy} className={button}>
          {busy === 'add' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Passkey toevoegen
        </button>
      </div>

      {hasPasskeys && (
        <div className="space-y-2">
          <p className="text-text-tertiary text-xs font-medium">Herstelcodes</p>
          <p className={`text-xs ${data.recoveryCodesLeft <= 2 ? 'text-danger' : 'text-text-secondary'}`}>
            {data.recoveryCodesLeft} van 10 over{data.recoveryCodesLeft <= 2 ? '. Maak nieuwe codes, anders kun je jezelf buitensluiten.' : ''}
          </p>
          <button type="button" onClick={regenerateCodes} disabled={!!busy} className={button}>Nieuwe codes maken</button>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-text-tertiary text-xs font-medium">Wachtwoord</p>
        {hasPasskeys && <p className="text-text-tertiary text-xs">Werkt alleen nog samen met een herstelcode.</p>}
        <div className="flex gap-2">
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Nieuw wachtwoord (min. 8 tekens)"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            className="flex-1 min-w-0 bg-surface-1 text-text-primary px-3 py-2 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary text-sm"
          />
          <button type="button" onClick={changePassword} disabled={!!busy || newPassword.length < 8} className={button}>Wijzigen</button>
        </div>
      </div>

      <button type="button" onClick={logoutAll} disabled={!!busy} className={button}>
        <LogOut className="w-3.5 h-3.5" /> Overal uitloggen
      </button>
    </div>
  )
}
