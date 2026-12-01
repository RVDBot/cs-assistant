'use client'

import { startAuthentication } from '@simplewebauthn/browser'

// Sensitive changes (passkeys, password, recovery codes, mail servers) need a fresh
// confirmation. The server answers 403 { error: 'stepup_required' }; then we confirm
// with Face ID / Touch ID (or, before the first passkey, the password) and retry once.

async function isStepUpRequired(res: Response): Promise<boolean> {
  if (res.status !== 403) return false
  const body = await res.clone().json().catch(() => null)
  return body?.error === 'stepup_required'
}

/** Small password dialog, only used while no passkey exists yet. */
function askPassword(): Promise<string | null> {
  return new Promise(resolve => {
    const overlay = document.createElement('div')
    overlay.className = 'fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4'
    overlay.innerHTML = `
      <form class="w-full max-w-sm bg-surface-1 rounded-2xl p-5 space-y-3 shadow-lg">
        <p class="text-text-primary text-sm font-medium">Bevestig met je wachtwoord</p>
        <input type="password" autocomplete="current-password" class="w-full bg-surface-1 text-text-primary px-4 py-3 rounded-lg outline-none border border-border focus:border-accent text-sm" />
        <div class="flex justify-end gap-2">
          <button type="button" data-cancel class="text-sm text-text-tertiary hover:text-text-primary px-4 py-2 rounded-lg">Annuleren</button>
          <button type="submit" class="bg-accent hover:bg-accent-hover text-white text-sm px-4 py-2 rounded-lg">Bevestigen</button>
        </div>
      </form>`
    const form = overlay.querySelector('form')!
    const input = overlay.querySelector('input')!
    const done = (value: string | null) => { overlay.remove(); resolve(value) }
    form.addEventListener('submit', e => { e.preventDefault(); done(input.value) })
    overlay.querySelector('[data-cancel]')!.addEventListener('click', () => done(null))
    document.body.appendChild(overlay)
    input.focus()
  })
}

/** Confirms it is really you. Returns false when cancelled or not confirmed. */
export async function ensureStepUp(): Promise<boolean> {
  const { passkeysEnabled } = await fetch('/api/auth').then(r => r.json())
  const post = (body: unknown) => fetch('/api/auth/stepup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (passkeysEnabled) {
    const options = await post({ action: 'options' }).then(r => r.json())
    try {
      const response = await startAuthentication({ optionsJSON: options })
      return (await post({ response })).ok
    } catch {
      return false
    }
  }

  const password = await askPassword()
  if (!password) return false
  const res = await post({ password })
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({ error: '' }))
    alert(error || 'Bevestigen mislukt')
  }
  return res.ok
}

/** Runs the request; when the server asks for confirmation, confirms and runs it once more. */
export async function withStepUp(request: () => Promise<Response>): Promise<Response> {
  const res = await request()
  if (!(await isStepUpRequired(res))) return res
  if (!(await ensureStepUp())) return res
  return request()
}
