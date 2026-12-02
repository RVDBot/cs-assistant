import { NextResponse } from 'next/server'
import { syncTemplates } from '@/lib/meta-templates'

// "Vernieuwen": every template's status from Meta
export async function POST() {
  try {
    return NextResponse.json(await syncTemplates())
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
