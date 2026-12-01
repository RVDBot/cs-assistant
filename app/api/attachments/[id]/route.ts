import { NextRequest, NextResponse } from 'next/server'
import path from 'path'
import fs from 'fs'
import { safeServeType, FILE_RESPONSE_CSP } from '@/lib/file-types'

const ATTACHMENTS_DIR = path.join(
  path.dirname(process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'cs-assistant.db')),
  'attachments'
)

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  // Prevent path traversal
  if (id.includes('/') || id.includes('\\') || id.includes('..')) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  }

  const filePath = path.join(ATTACHMENTS_DIR, id)

  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const content = fs.readFileSync(filePath)

  // Type comes from the frontend, so only known-safe types are kept
  const contentType = safeServeType(_req.nextUrl.searchParams.get('type'))
  const filename = _req.nextUrl.searchParams.get('name') || 'attachment'
  const asciiName = filename.replace(/[^\x20-\x7e]|["\\]/g, '_')

  return new NextResponse(content, {
    headers: {
      'Content-Type': contentType,
      'Content-Security-Policy': FILE_RESPONSE_CSP,
      'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Content-Length': content.length.toString(),
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
