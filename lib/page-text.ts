// The readable text of a web page the team links to, fetched without a browser. Many pages
// (carrier tracking among them) are built in the browser: then there is hardly any text, and
// the AI must be told so instead of guessing. Kept free of imports so `node --test` can run it.

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }

export function htmlToText(html: string, max = 6000): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, e => ENTITIES[e])
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** Hardly any text, or a short page asking for JavaScript: nothing on it can be used. */
export function looksEmpty(text: string): boolean {
  if (text.length < 200) return true
  return text.length < 1000 && /enable javascript|javascript (is )?(required|disabled)|requires javascript/i.test(text)
}
