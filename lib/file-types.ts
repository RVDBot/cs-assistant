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
