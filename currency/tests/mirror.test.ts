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
