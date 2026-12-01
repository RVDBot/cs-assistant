import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { hasSession, unauthorized } from '@/lib/session'

// DELETE /api/auth/devices/[id] — stop push notifications to one device
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasSession(req))) return unauthorized()
  const { id } = await params
  const removed = getDb().prepare('DELETE FROM push_subscriptions WHERE id = ?').run(Number(id)).changes > 0
  return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
}
