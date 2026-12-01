import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isPrivateAddress, safeFetch } from '../lib/ip-guard.ts'

test('internal IPv4 addresses are refused, including the Docker host where the mail bridge runs', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.17.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip)
  }
})

test('internal IPv6 addresses are refused, also IPv4 hidden inside IPv6', () => {
  for (const ip of ['::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:172.17.0.1', '::ffff:ac11:1']) {
    assert.equal(isPrivateAddress(ip), true, ip)
  }
})

test('public addresses are allowed', () => {
  for (const ip of ['93.184.216.34', '172.32.0.1', '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946']) {
    assert.equal(isPrivateAddress(ip), false, ip)
  }
})

// safeFetch with a fake DNS and a fake network, so nothing leaves the machine
const dns = (map: Record<string, string>) => async (host: string) => [{ address: map[host] ?? '93.184.216.34' }]
const net = (routes: Record<string, { status: number; location?: string }>) => {
  const calls: string[] = []
  const fetchFn = async (url: string) => {
    calls.push(url)
    const r = routes[url] ?? { status: 200 }
    return new Response(r.status === 200 ? 'ok' : null, { status: r.status, headers: r.location ? { location: r.location } : {} })
  }
  return { calls, fetchFn }
}

test('a host that resolves to an internal address is not fetched', async () => {
  const { calls, fetchFn } = net({})
  await assert.rejects(safeFetch('https://sneaky.example/', {}, { lookup: dns({ 'sneaky.example': '172.17.0.1' }), fetch: fetchFn }), /intern/i)
  assert.equal(calls.length, 0)
})

test('a redirect to an internal address is not followed', async () => {
  const { calls, fetchFn } = net({ 'https://shop.example/': { status: 302, location: 'http://inside.example:80/' } })
  await assert.rejects(safeFetch('https://shop.example/', {}, { lookup: dns({ 'inside.example': '10.0.0.5' }), fetch: fetchFn }), /intern/i)
  assert.deepEqual(calls, ['https://shop.example/'])
})

test('public redirects are followed, at most three', async () => {
  const { fetchFn } = net({
    'https://a.example/': { status: 301, location: 'https://b.example/' },
    'https://b.example/': { status: 302, location: '/c' },
  })
  const res = await safeFetch('https://a.example/', {}, { lookup: dns({}), fetch: fetchFn })
  assert.equal(await res.text(), 'ok')
  const loop = net({ 'https://l.example/': { status: 302, location: 'https://l.example/' } })
  await assert.rejects(safeFetch('https://l.example/', {}, { lookup: dns({}), fetch: loop.fetchFn }), /redirect/i)
  assert.equal(loop.calls.length, 4)
})

test('other protocols and ports are refused', async () => {
  const { fetchFn } = net({})
  await assert.rejects(safeFetch('ftp://a.example/', {}, { lookup: dns({}), fetch: fetchFn }))
  await assert.rejects(safeFetch('https://a.example:1143/', {}, { lookup: dns({}), fetch: fetchFn }))
})
