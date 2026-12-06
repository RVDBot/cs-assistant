import { NextResponse } from 'next/server'
import { listActiveOrderErrors } from '@/lib/order-errors'
import { listItem } from '@/lib/order-error-view'

export async function GET() {
  return NextResponse.json(listActiveOrderErrors().map(listItem))
}
