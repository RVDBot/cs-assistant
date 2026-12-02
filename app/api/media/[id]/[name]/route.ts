import { NextRequest } from 'next/server'
import { serveMedia } from '@/lib/media-response'

// Same file as /api/media/<id>, with a readable file name (WhatsApp shows it for documents)
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; name: string }> }) {
  const { id, name } = await params
  return serveMedia(req, id, name)
}
