import { NextRequest, NextResponse } from 'next/server'
import { getSecret } from '@/lib/security'
import { AUTH_COOKIE, readToken, needsRefresh, signToken, authCookieOptions } from '@/lib/auth-token'
import { getSessionVersion } from '@/lib/auth-store'
import { buildCsp, setsPageCsp } from '@/lib/csp'
import { verifyMediaSignature } from '@/lib/media-signature'

export const runtime = 'nodejs'

const PUBLIC_PATHS = ['/login', '/api/auth']
const PUBLIC_EXACT = ['/api/twilio/webhook', '/api/twilio/status']

export async function middleware(req: NextRequest) {
  const { pathname, searchParams } = req.nextUrl

  // Fresh nonce per request; Next reads the policy from the request headers and gives
  // its own scripts the nonce
  const nonce = btoa(crypto.randomUUID())
  const csp = buildCsp(nonce, process.env.NODE_ENV !== 'production')
  const requestHeaders = new Headers(req.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('content-security-policy', csp)
  const pass = () => {
    const res = NextResponse.next({ request: { headers: requestHeaders } })
    if (setsPageCsp(pathname)) res.headers.set('Content-Security-Policy', csp)
    return res
  }

  // Login page, auth API and the Twilio webhooks (those check Twilio's signature)
  if (PUBLIC_PATHS.some(p => pathname.startsWith(p)) || PUBLIC_EXACT.includes(pathname)) {
    return pass()
  }

  // Media links signed for Twilio open without a session
  if (pathname.startsWith('/api/media/') && searchParams.has('sig')) {
    const id = decodeURIComponent(pathname.slice('/api/media/'.length))
    if (await verifyMediaSignature(id, searchParams.get('exp'), searchParams.get('sig'), getSecret())) {
      return pass()
    }
  }

  const token = req.cookies.get(AUTH_COOKIE)?.value
  const session = token ? await readToken(token, getSecret()) : null
  // The version is read from the database on every request: raising it ends all sessions
  const version = session ? getSessionVersion() : null
  if (session && session.version === version) {
    const res = pass()
    // Sliding session: while the app is in use, re-issue the cookie (at most daily),
    // so you are only logged out after 30 days without opening it
    if (needsRefresh(session.issuedAt)) {
      res.cookies.set(AUTH_COOKIE, await signToken(getSecret(), version), authCookieOptions())
    }
    return res
  }

  const url = req.nextUrl.clone()
  url.pathname = '/login'
  url.search = ''
  return NextResponse.redirect(url)
}

export const config = {
  // Static files only; everything else (including /api/media) goes through the checks above
  matcher: ['/((?!_next/static|_next/image|favicon.ico|favicon-|apple-touch-icon.png|sw.js|manifest.json).*)'],
}
