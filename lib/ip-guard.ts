// Herkent interne adressen, zodat de app op verzoek geen interne diensten ophaalt (zoals
// de Proton Bridge op de Docker-host). Alleen Node-built-ins, zodat de tests in tests/
// dit bestand direct met `node --test` kunnen laden.
import { BlockList, isIPv4, isIPv6 } from 'node:net'
import { lookup as dnsLookup } from 'node:dns/promises'

const blocked = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) blocked.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(net, prefix, 'ipv6')

/** The eight 16-bit groups of an IPv6 address. */
function ipv6Groups(ip: string): number[] {
  let addr = ip
  // A trailing dotted IPv4 part (::ffff:1.2.3.4) becomes two groups
  const v4 = addr.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (v4) {
    const [a, b, c, d] = v4[1].split('.').map(Number)
    addr = addr.slice(0, -v4[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, tail] = addr.split('::')
  const h = head ? head.split(':') : []
  const t = tail !== undefined && tail ? tail.split(':') : []
  const fill = addr.includes('::') ? Array(8 - h.length - t.length).fill('0') : []
  return [...h, ...fill, ...t].map(g => parseInt(g || '0', 16))
}

/** An IPv4 address hidden in IPv6 (mapped ::ffff:a.b.c.d, or NAT64 64:ff9b::a.b.c.d). */
function embeddedIPv4(ip: string): string | null {
  const g = ipv6Groups(ip)
  const mapped = g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff
  const nat64 = g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0)
  if (!mapped && !nat64) return null
  return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join('.')
}

export function isPrivateAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '').split('%')[0]
  if (isIPv4(bare)) return blocked.check(bare, 'ipv4')
  if (isIPv6(bare)) {
    const v4 = embeddedIPv4(bare)
    if (v4) return blocked.check(v4, 'ipv4')
    return blocked.check(bare, 'ipv6')
  }
  // Not an IP address at all: refuse rather than guess
  return true
}

const MAX_REDIRECTS = 3

type Lookup = (host: string) => Promise<{ address: string }[]>
type FetchFn = (url: string, init: RequestInit) => Promise<Response>

/**
 * fetch() for addresses that come from users (links, URLs in an instruction): only http(s)
 * on the default ports, never an internal address, and redirects are followed by hand
 * (at most three) with the same checks on every hop. A DNS answer that changes between
 * this check and the connection is not covered; these routes are only reachable logged in.
 */
export async function safeFetch(
  url: string,
  init: RequestInit = {},
  deps: { lookup?: Lookup; fetch?: FetchFn } = {},
): Promise<Response> {
  const lookup: Lookup = deps.lookup ?? (host => dnsLookup(host, { all: true }))
  const doFetch: FetchFn = deps.fetch ?? ((u, i) => fetch(u, i))
  let current = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = new URL(current)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Alleen http(s)-links zijn toegestaan')
    if (u.port && u.port !== '80' && u.port !== '443') throw new Error('Alleen standaardpoorten zijn toegestaan')
    if (u.username || u.password) throw new Error('Links met inloggegevens zijn niet toegestaan')
    const host = u.hostname.replace(/^\[|\]$/g, '')
    const addresses = isIPv4(host) || isIPv6(host) ? [{ address: host }] : await lookup(host)
    if (!addresses.length || addresses.some(a => isPrivateAddress(a.address))) {
      throw new Error('Interne adressen worden niet opgehaald')
    }
    const res = await doFetch(current, { ...init, redirect: 'manual' })
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (!location) return res
    current = new URL(location, current).toString()
  }
  throw new Error('Te veel redirects')
}
