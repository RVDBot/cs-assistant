import { NextRequest } from 'next/server'
import { serveMedia } from '@/lib/media-response'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return serveMedia(req, id)
}
