// Welke bestandstypes /api/media en /api/attachments mogen tonen. Zonder imports, zodat
// de tests in tests/ dit bestand direct met `node --test` kunnen laden.

const INLINE_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'video/mp4', 'video/3gpp',
  'audio/ogg', 'audio/mpeg', 'audio/amr',
  'application/pdf',
])

/** Types the app may upload to send over WhatsApp. No svg: it can carry scripts. */
export const UPLOAD_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/3gpp'])

/** Every file response runs sandboxed: even a disguised html file cannot run in the app. */
export const FILE_RESPONSE_CSP = "sandbox; default-src 'none'"

/** The requested type when it is safe to show inline, otherwise a plain download. */
export function safeServeType(requested: string | null): string {
  const t = (requested || '').toLowerCase().split(';')[0].trim()
  return INLINE_TYPES.has(t) ? t : 'application/octet-stream'
}

/**
 * The policy for a file response, or null for pdfs: browsers do not show a pdf in a
 * sandboxed document. A pdf keeps its pinned type and nosniff, so it is never run as a page.
 */
export function fileResponseCsp(type: string): string | null {
  return type === 'application/pdf' ? null : FILE_RESPONSE_CSP
}

/** A media id is a plain file name in the media folder: nothing that reaches another file. */
export function isSafeMediaId(id: string): boolean {
  return !!id && id !== '.' && id !== '..' && !/[\\/]/.test(id) && !id.includes('..')
}

export interface StoredMedia {
  id: string
  contentType: string
  name?: string
}

/** Attachments already stored on the server, from a request body: [] without any, null when one is unsafe or malformed. */
export function validStoredMedia(input: unknown): StoredMedia[] | null {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) return null
  const out: StoredMedia[] = []
  for (const m of input) {
    if (!m || typeof m !== 'object') return null
    const { id, contentType, name } = m as Record<string, unknown>
    if (typeof id !== 'string' || !isSafeMediaId(id) || typeof contentType !== 'string') return null
    out.push({ id, contentType, ...(typeof name === 'string' ? { name } : {}) })
  }
  return out
}
