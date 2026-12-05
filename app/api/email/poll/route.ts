import { NextResponse } from 'next/server'
import { pollEmailsNow } from '@/lib/email'

// Pull to refresh: fetch new mail now. Waits at most 25 seconds; a slow poll goes on in
// the background and its mail shows up with the next refresh of the list.
export async function POST() {
  const done = await Promise.race([
    pollEmailsNow().then(() => true, () => true),
    new Promise<boolean>(resolve => setTimeout(() => resolve(false), 25000)),
  ])
  return NextResponse.json({ ok: true, done })
}
