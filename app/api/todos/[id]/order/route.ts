import { NextRequest, NextResponse } from 'next/server'
import { createOrderForTodo } from '@/lib/todo-order'

// Makes a pending WooCommerce order for a shipping to-do (see lib/todo-order.ts).
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
  const result = await createOrderForTodo(id)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ admin_url: result.admin_url, number: result.number, existing: result.existing })
}
