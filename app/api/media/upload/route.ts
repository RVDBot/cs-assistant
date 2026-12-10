import { NextRequest, NextResponse } from 'next/server'
import path from 'path'
import fs from 'fs'
import { UPLOAD_TYPES, uploadExtension } from '@/lib/file-types'

const MEDIA_DIR = path.join(
  path.dirname(process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'cs-assistant.db')),
  'media'
)

export async function POST(req: NextRequest) {
  const formData = await req.formData()
  const file = formData.get('file') as File | null

  if (!file) {
    return NextResponse.json({ error: 'No file provided' }, { status: 400 })
  }

  // Only photos, videos and pdfs WhatsApp can carry; no svg (it can contain scripts)
  if (!UPLOAD_TYPES.has(file.type)) {
    return NextResponse.json({ error: "Alleen foto's, video's en pdf's" }, { status: 400 })
  }

  // 20MB limit
  if (file.size > 20 * 1024 * 1024) {
    return NextResponse.json({ error: 'File too large (max 20MB)' }, { status: 400 })
  }

  if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true })
  }

  const ext = uploadExtension(file.type)
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`
  const buffer = Buffer.from(await file.arrayBuffer())

  fs.writeFileSync(path.join(MEDIA_DIR, id), buffer)

  // The name goes along: the customer sees it on a pdf in WhatsApp and on an e-mail attachment
  return NextResponse.json({ id, contentType: file.type, name: file.name || undefined })
}
