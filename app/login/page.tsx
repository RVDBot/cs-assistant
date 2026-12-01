'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { startAuthentication } from '@simplewebauthn/browser'
import { Loader2, Lock, KeyRound } from 'lucide-react'

const inputClass = 'w-full bg-surface-1 text-text-primary px-4 py-3 rounded-lg outline-none border border-border focus:border-accent placeholder:text-text-tertiary text-sm'

export default function LoginPage() {
  const [password, setPassword] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [passwordRequired, setPasswordRequired] = useState(true)
  const [passkeysEnabled, setPasskeysEnabled] = useState<boolean | null>(null)
  const [useRecovery, setUseRecovery] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const router = useRouter()

  useEffect(() => {
    fetch('/api/auth')
      .then(r => r.json())
      .then(d => { setPasswordRequired(d.passwordRequired); setPasskeysEnabled(d.passkeysEnabled) })
      .catch(() => setPasskeysEnabled(false))
  }, [])

  function enterApp(path = '/') {
    router.push(path)
    router.refresh()
  }

  async function loginWithPasskey() {
    setLoading(true)
    setError('')
    try {
      const options = await fetch('/api/auth/passkey/login-options', { method: 'POST' }).then(r => r.json())
      let response
      try {
        response = await startAuthentication({ optionsJSON: options })
      } catch {
        setError('Inloggen met passkey geannuleerd')
        return
      }
      const res = await fetch('/api/auth/passkey/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response }),
      })
      if (res.ok) enterApp()
      else setError((await res.json().catch(() => null))?.error || 'Inloggen mislukt')
    } catch {
      setError('Verbindingsfout, probeer opnieuw')
    } finally {
      setLoading(false)
    }
  }

  async function loginWithPassword(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(passkeysEnabled ? { password, recoveryCode } : { password }),
      })
      const data = await res.json()
      // After a recovery code: straight to Security, to add a new passkey
      if (res.ok) enterApp(data.recovered ? '/?settings=security' : '/')
      else setError(data.error || 'Inloggen mislukt')
    } catch {
      setError('Verbindingsfout, probeer opnieuw')
    } finally {
      setLoading(false)
    }
  }

  const showPasswordForm = passkeysEnabled === false || useRecovery

  return (
    <div className="min-h-screen bg-surface-0 flex items-center justify-center">
      <div className="w-full max-w-sm">
        <div className="bg-surface-1 border border-border-subtle rounded-2xl p-8 shadow-sm">
          <div className="flex flex-col items-center mb-8">
            <div className="w-16 h-16 rounded-full bg-accent-muted flex items-center justify-center mb-4">
              <Lock className="w-7 h-7 text-accent" />
            </div>
            <h1 className="text-text-primary text-xl font-semibold">CS Assistant</h1>
            <p className="text-text-tertiary text-sm mt-1 text-center">
              {passkeysEnabled && !useRecovery
                ? 'Log in met Face ID of Touch ID'
                : useRecovery
                  ? 'Vul je wachtwoord en een herstelcode in'
                  : passwordRequired ? 'Voer het wachtwoord in om door te gaan' : 'Klik op inloggen om door te gaan'}
            </p>
          </div>

          {passkeysEnabled && !useRecovery && (
            <div className="space-y-4">
              {error && <p className="text-danger text-sm text-center">{error}</p>}
              <button
                type="button"
                onClick={loginWithPasskey}
                disabled={loading}
                autoFocus
                className="w-full flex items-center justify-center gap-2 bg-accent hover:bg-accent-hover disabled:opacity-50 text-white font-medium py-3 rounded-lg transition-colors"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><KeyRound className="w-4 h-4" /> Inloggen met passkey</>}
              </button>
              <button
                type="button"
                onClick={() => { setUseRecovery(true); setError('') }}
                className="w-full text-text-tertiary hover:text-text-primary text-xs"
              >
                Geen toegang tot je passkey?
              </button>
            </div>
          )}

          {showPasswordForm && (
            <form onSubmit={loginWithPassword} className="space-y-4">
              {passwordRequired && (
                <input
                  type="password"
                  autoComplete="current-password"
                  placeholder="Wachtwoord"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  autoFocus
                  className={inputClass}
                />
              )}
              {useRecovery && (
                <input
                  type="text"
                  autoComplete="one-time-code"
                  autoCapitalize="characters"
                  spellCheck={false}
                  placeholder="Herstelcode (XXXX-XXXX-XX)"
                  value={recoveryCode}
                  onChange={e => setRecoveryCode(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              )}

              {error && <p className="text-danger text-sm text-center">{error}</p>}

              <button
                type="submit"
                disabled={loading || (passwordRequired && !password) || (useRecovery && !recoveryCode)}
                className="w-full flex items-center justify-center gap-2 bg-accent hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium py-3 rounded-lg transition-colors"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Inloggen'}
              </button>
              {useRecovery && (
                <button
                  type="button"
                  onClick={() => { setUseRecovery(false); setError('') }}
                  className="w-full text-text-tertiary hover:text-text-primary text-xs"
                >
                  Terug naar passkey
                </button>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
