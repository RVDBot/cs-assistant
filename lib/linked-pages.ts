// Links the team puts in an instruction to the AI (a tracking link, a product page): fetched
// without a browser and passed along as text. A page that cannot be read is passed along as
// such, so the AI never fills in what it could not see.
import { validateExternalUrl } from '@/lib/security'
import { safeFetch } from '@/lib/ip-guard'
import { htmlToText, looksEmpty, usableTrackingPage } from '@/lib/page-text'

const EMPTY_PAGE = '(No readable content: this page is built in the browser, so its text could not be read here. State nothing from it.)'
const FAILED_PAGE = '(This page could not be opened. State nothing from it.)'

async function fetchPageText(url: string): Promise<string> {
  // H3 fix: validate URL before fetching
  if (!validateExternalUrl(url).valid) return FAILED_PAGE
  try {
    const res = await safeFetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CS-Assistant/1.0)' },
      signal: AbortSignal.timeout(10000),
    })
    const text = htmlToText(await res.text())
    return looksEmpty(text) ? EMPTY_PAGE : text
  } catch {
    return FAILED_PAGE
  }
}

/** Every link in the text (at most 3), with what could be read from it. */
export async function fetchLinkedPages(text: string): Promise<{ url: string; content: string }[]> {
  const urls = [...new Set(text.match(/https?:\/\/[^\s]+/g) || [])].slice(0, 3)
  return Promise.all(urls.map(async url => ({ url, content: await fetchPageText(url) })))
}

/**
 * The text of a parcel's tracking page, for a carrier we do not read directly (Colis Privé shows
 * the status in the page itself). Null when the page is built in the browser, lands on the home
 * page or does not open.
 */
export async function readTrackingPage(url: string): Promise<string | null> {
  if (!url || !validateExternalUrl(url).valid) return null
  try {
    const res = await safeFetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CS-Assistant/1.0)' },
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return null
    const text = htmlToText(await res.text(), 3000)
    return usableTrackingPage(text, url, res.url || url) ? text : null
  } catch {
    return null
  }
}
