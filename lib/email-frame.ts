// Builds the document for the sandboxed frame that shows an email's HTML. Without
// imports, so tests/ can load this file directly with `node --test`.
//
// The frame (see components/EmailFrame.tsx) has no 'allow-scripts', so nothing in the
// email can run. The policy below additionally blocks every outside request (fonts,
// stylesheets, tracking pixels) unless the reader asks to load remote images.

const STYLE = `
html, body { margin: 0; padding: 0; background: transparent; }
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 14px; line-height: 1.625; color: #1a1d21; overflow-wrap: break-word; word-break: break-word; }
a { color: #006fff; text-decoration: underline; }
table { border-collapse: collapse; max-width: 100%; }
td, th { padding: 4px 8px; }
blockquote { border-left: 3px solid #e0e2e6; padding-left: 8px; margin: 4px 0; color: #8b9098; }
p { margin: 0.25em 0; }
h1, h2, h3 { font-size: 1em; font-weight: 600; margin: 0.5em 0 0.25em; }
img { max-width: 100%; height: auto; }
hr { border: none; border-top: 1px solid #eceef1; margin: 8px 0; }
`

export function buildEmailSrcDoc(html: string, opts: { loadRemoteImages: boolean }): string {
  const img = opts.loadRemoteImages ? 'img-src data: cid: https:' : 'img-src data: cid:'
  const csp = `default-src 'none'; style-src 'unsafe-inline'; ${img}`
  return `<!doctype html><html><head><meta charset="utf-8">`
    + `<meta http-equiv="Content-Security-Policy" content="${csp}">`
    + `<base target="_blank">`
    + `<style>${STYLE}</style></head><body>${html}</body></html>`
}

/** Whether the email would load images from the internet (img tags or css backgrounds). */
export function hasRemoteImages(html: string): boolean {
  return /<img\b[^>]*\bsrc\s*=\s*["']?https?:/i.test(html) || /url\(\s*["']?https?:/i.test(html)
}
