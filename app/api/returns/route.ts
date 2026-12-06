import { NextRequest, NextResponse } from 'next/server'
import { listOpenReturns, returnsForConversation } from '@/lib/returns-store'
import { listItem, fullItem } from '@/lib/return-view'

/** Open returns for the list; with ?conversation=<id> all returns of that conversation (blocks in the chat). */
export async function GET(req: NextRequest) {
  const conv = req.nextUrl.searchParams.get('conversation')
  if (conv !== null) {
    const id = Number(conv)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Ongeldig gesprek' }, { status: 400 })
    return NextResponse.json(returnsForConversation(id).map(fullItem))
  }
  return NextResponse.json(listOpenReturns().map(listItem))
}
