import test from 'node:test'
import assert from 'node:assert/strict'
import { catalogRates } from '../src/rates.ts'
import { fetchMirror, mirrorUrl, parseMirror } from '../worker/mirror.ts'
import { feed } from '../worker/validation.ts'
const now = Date.parse('2026-12-27T12:00:00Z')
function fixture() {
  const codes = catalogRates.map(({ code }) => code)
  return {
    source: 'Taiwan Bank (臺灣銀行牌告匯率)', sourceUrl: 'https://rate.bot.com.tw/xrt', base: 'TWD',
    sourcePublishedAt: '2026-12-26T01:25:00.000Z', fetchedAt: '2026-12-26T01:25:33.319Z',
    sourceQuotes: Object.fromEntries(codes.map(code => [code, { cash: { buy: code === 'ZAR' ? '0.00000' : '1.01234', sell: '99.99' } }])),
    details: Object.fromEntries(codes.map(code => [code, { cash: { buy: code === 'ZAR' ? null : 1.01234 } }])),
  }
}
test('Mirror preserves bank posting time, cash buying and unavailable currencies; stale cannot be live', () => {
  const value = parseMirror(fixture(), now)
  assert.equal(value.observedAt, '2026-12-26T01:25:00.000Z')
  assert.equal(value.cashBuy.ZAR, null)
  assert.equal(value.cashBuy.USD, '1.01234')
  assert.throws(() => feed(value, now))
  assert.equal(feed(value, Date.parse(value.fetchedAt)).rates.USD, '1.01234')
})
test('Mirror rejects changed source, missing currency, future or mismatched cash amount', () => {
  const variants = [fixture(), fixture(), fixture(), fixture(), fixture()]
  variants[0].source = 'other'
  delete variants[1].sourceQuotes.USD
  variants[2].sourcePublishedAt = '2026-12-28T01:25:00.000Z'
  variants[3].sourceQuotes.USD.cash.buy = '2.0000'
  variants[4].sourceQuotes.ZAR.cash.buy = '0.00001'
  for (const item of variants) assert.throws(() => parseMirror(item, now), /mirror_format/)
})
test('Mirror tries independent second endpoint when first is stale', async t => {
  const newer = fixture()
  newer.sourcePublishedAt = '2026-12-27T11:30:00.000Z'
  newer.fetchedAt = '2026-12-27T11:31:00.000Z'
  const mock = t.mock.method(globalThis, 'fetch', async (url: string) => Response.json(url === mirrorUrl ? fixture() : newer))
  assert.equal((await fetchMirror(now)).observedAt, newer.sourcePublishedAt)
  assert.equal(mock.mock.callCount(), 2)
})

test('An hour-old but still usable CDN batch never hides a newer posting or delays its request', async t => {
  const cdn = { ...fixture(), sourcePublishedAt:'2026-12-27T10:20:00.000Z', fetchedAt:'2026-12-27T11:59:00Z' }
  const raw = { ...fixture(), sourcePublishedAt:'2026-12-27T11:50:00Z', fetchedAt:'2026-12-27T11:51:00Z' }
  let respond!: (res: Response) => void
  const slowResponse = new Promise<Response>(resolve => { respond = resolve })
  const http = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'manual')
    assert.equal(new Headers(init.headers).get('authorization'), null)
    assert.equal(new Headers(init.headers).get('cache-control'), 'no-cache')
    return url === mirrorUrl ? slowResponse : Response.json(raw)
  })
  const pull = fetchMirror(now)
  assert.equal(http.mock.callCount(), 2)
  respond(Response.json(cdn))
  assert.equal((await pull).observedAt, raw.sourcePublishedAt)
  http.mock.mockImplementation(async (url: string) => Response.json(url === mirrorUrl ? raw : cdn))
  assert.equal((await fetchMirror(now)).observedAt, raw.sourcePublishedAt)
})

test('A broken endpoint cannot displace valid data; conflicting or unverifiable quotes fail closed', async t => {
  const valid = { ...fixture(), sourcePublishedAt:'2026-12-27T11:55:00Z', fetchedAt:'2026-12-27T11:56:00Z' }
  const conflict = structuredClone(valid)
  conflict.sourcePublishedAt = '2026-12-27T11:55:00.000Z'
  conflict.sourceQuotes.USD.cash.buy = '3.12345'
  conflict.details.USD.cash.buy = 3.12345
  const http = t.mock.method(globalThis,'fetch', async (url: string) => {
    if (url === mirrorUrl) throw new Error('unreachable')
    return Response.json(valid)
  })
  assert.equal((await fetchMirror(now)).observedAt, valid.sourcePublishedAt)
  http.mock.mockImplementation(async (url: string) => url === mirrorUrl ? Response.json(valid) : new Response('unavailable', {status:503}))
  assert.equal((await fetchMirror(now)).observedAt, valid.sourcePublishedAt)
  http.mock.mockImplementation(async (url: string) => Response.json(url === mirrorUrl ? valid : conflict))
  await assert.rejects(fetchMirror(now),/mirror_conflict/)
  http.mock.mockImplementation(async () => Response.redirect('https://elsewhere.example.test/', 302))
  await assert.rejects(fetchMirror(now),/mirror_unavailable/)
  http.mock.mockImplementation(async () => Response.json({...valid, base:'USD'}))
  await assert.rejects(fetchMirror(now),/mirror_unavailable/)
})
