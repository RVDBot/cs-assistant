// Content-Security-Policy voor de app. Zonder imports, zodat de tests in tests/ dit
// bestand direct met `node --test` kunnen laden. De middleware zet een nieuwe nonce per
// verzoek; Next geeft zijn eigen scripts die nonce mee.

export function buildCsp(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    // https: so a reader can choose to load the images in an email
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/** API responses get no page policy: file routes set their own, stricter sandbox policy. */
export function setsPageCsp(pathname: string): boolean {
  return !pathname.startsWith('/api/')
}
