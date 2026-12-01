import { NextRequest, NextResponse } from 'next/server'
import { renamePasskey, deletePasskey } from '@/lib/auth-store'
import { hasSession, hasStepUp, unauthorized, stepUpRequired, revokeAllAndKeepThisDevice } from '@/lib/session'

type Ctx = { params: Promise<{ id: string }> }

// PATCH /api/auth/passkeys/[id] — rename
export async function PATCH(req: NextRequest, { params }: Ctx) {
  if (!(await hasSession(req))) return unauthorized()
  const { id } = await params
  const { name } = await req.json().catch(() => ({})) as { name?: string }
  const clean = (name || '').trim().slice(0, 40)
  if (!clean) return NextResponse.json({ error: 'Naam ontbreekt' }, { status: 400 })
  if (!renamePasskey(id, clean)) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
  return NextResponse.json({ ok: true })
}

// DELETE /api/auth/passkeys/[id] — remove (after the last one, the password alone works again)
export async function DELETE(req: NextRequest, { params }: Ctx) {
  if (!(await hasSession(req))) return unauthorized()
  if (!(await hasStepUp(req))) return stepUpRequired()
  const { id } = await params
  if (!deletePasskey(id)) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
  const res = NextResponse.json({ ok: true })
  await revokeAllAndKeepThisDevice(res)
  return res
}
