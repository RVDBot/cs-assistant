import { NextRequest, NextResponse } from 'next/server'
import { readMediaFile } from './media'
import { safeServeType, fileResponseCsp, isSafeMediaId } from './file-types'

/** Serves a stored media file; with a name, the browser and WhatsApp show that file name. */
export function serveMedia(req: NextRequest, id: string, name?: string): NextResponse {
  if (!isSafeMediaId(id)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  }
  const content = readMediaFile(id)
  if (!content) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const contentType = safeServeType(req.nextUrl.searchParams.get('type'))
  const csp = fileResponseCsp(contentType)
  const asciiName = name ? name.replace(/[^A-Za-z0-9._-]+/g, '-') : ''

  return new NextResponse(new Uint8Array(content), {
    headers: {
      'Content-Type': contentType,
      ...(csp ? { 'Content-Security-Policy': csp } : {}),
      ...(name ? { 'Content-Disposition': `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}` } : {}),
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
