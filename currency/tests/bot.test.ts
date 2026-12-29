import test from 'node:test'
import assert from 'node:assert/strict'
import { catalogRates } from '../src/rates.ts'
import { fetchBankRates, parseBankPage } from '../worker/bot.ts'
import { Failure, feed } from '../worker/validation.ts'

const now = Date.parse('2026-12-23T17:00:00Z')
const time = '2026/12/24 00:17'
const headers = { 'content-type': 'text/html; charset=utf-8' }
function row(code: string, buy: string) {
  return `<tr><td><div>貨幣 (${code})</div><div>(${code})</div></td>
    <td data-table="本行即期買入">36.0000</td>
    <td data-table="本行現金買入" class="rate-content-cash text-right print_hide">${buy}</td>
    <td data-table="本行現金賣出">39.25</td>
    <td data-table='本行現金買入'> ${buy} </td></tr>`
}
const table = [...catalogRates]
  .reverse()
  .map(({ code }) =>
    row(code, code === 'ZAR' || code === 'SEK' ? '-' : code === 'VND' ? '0.00112' : '31.7400'),
  )
  .join('\n')
const meta = `牌價最新掛牌時間：<span class="time">${time}</span>`
const html = `<html>${meta}<table><tbody>${table}</tbody></table></html>`
const failure = (code: string) => (e: unknown) =>
  e instanceof Failure && e.status === 503 && e.message === code

test('BOT reads named cash-buy fields only, deduplicates print cells and dates them in Taipei', () => {
  const batch = parseBankPage(html, now)
  assert.equal(batch.bank, 'BOT')
  assert.equal(batch.base, 'TWD')
  assert.equal(batch.observedAt, '2026-12-23T16:17:00.000Z')
  assert.equal(Object.keys(batch.cashBuy).length, 19)
  assert.equal(batch.cashBuy.USD, '31.7400')
  assert.equal(batch.cashBuy.VND, '0.00112')
  assert.equal(batch.cashBuy.ZAR, null)
  assert.equal(batch.cashBuy.SEK, null)
  assert.equal(Object.keys(feed(batch, now).rates).length, 17)
  const encoded = html.replaceAll('本行', '&#x672C;&#34892;').replace(time, time + ':45')
  assert.equal(parseBankPage(encoded, now).observedAt, '2026-12-23T16:17:45.000Z')
})

test('BOT rejects stale and future posts, impossible dates, duplicated and absent timestamps', () => {
  const postedAt = Date.parse('2026-12-23T16:17:00Z')
  assert.doesNotThrow(() => parseBankPage(html, postedAt + 7199999))
  assert.throws(() => parseBankPage(html, postedAt + 7200000), failure('bank_stale'))
  assert.throws(() => parseBankPage(html, postedAt - 1), failure('bank_future'))
  for (const bad of [
    html.replace(time, '2026/02/30 00:01'),
    html.replace(time, '2026/12/23 24:17'),
    table,
    meta + html,
  ]) {
    assert.throws(() => parseBankPage(bad, now), failure('bank_format'))
  }
})

test('BOT rejects missing or ambiguous currencies and malformed, mismatched or unavailable fields', () => {
  for (const bad of [
    html.replace(row('USD', '31.7400'), ''),
    html + row('USD', '31.7400'),
    html.replace('(USD)', '(EUR)'),
    html.replaceAll('本行現金買入', '本行即期買入'),
    html.replace('31.7400', '31.74'),
    html.replaceAll('31.7400', '-').replaceAll('0.00112', '-'),
    html.replaceAll('31.7400', '0'),
    html.replaceAll('31.7400', '1e2'),
    html.replaceAll('31.7400', '-1'),
    html.replaceAll('31.7400', '12.345678901'),
    '<script>' + html + '</script>',
  ]) {
    assert.throws(() => parseBankPage(bad, now), failure('bank_format'))
  }
})

test('BOT performs a single time-limited official request and fails closed on upstream HTML challenges', async (t) => {
  let reply = () => new Response(html, { headers })
  const request = t.mock.method(globalThis, 'fetch', async () => reply())
  assert.equal((await fetchBankRates(now)).cashBuy.USD, '31.7400')
  const [url, init] = request.mock.calls[0].arguments
  assert.equal(url, 'https://rate.bot.com.tw/xrt?Lang=zh-TW')
  assert.equal(init?.redirect, 'manual')
  assert.ok(init?.signal)
  assert.equal(new Headers(init?.headers).has('Authorization'), false)
  reply = () => new Response('<title>Challenge Validation</title>', { headers })
  await assert.rejects(fetchBankRates(now), failure('bank_challenge'))
  assert.equal(request.mock.callCount(), 2)
  reply = () => Response.redirect('https://elsewhere.example.test/', 302)
  await assert.rejects(fetchBankRates(now), failure('bank_http'))
  reply = () => new Response(html, { status: 503, headers })
  await assert.rejects(fetchBankRates(now), failure('bank_http'))
  reply = () => new Response(html)
  await assert.rejects(fetchBankRates(now), failure('bank_format'))
  reply = () => new Response(html + ' '.repeat(262144), { headers })
  await assert.rejects(fetchBankRates(now), failure('bank_format'))
  reply = () => new Response(new Uint8Array([0xff]), { headers })
  await assert.rejects(fetchBankRates(now), failure('bank_format'))
  reply = () => {
    throw new Error('untrusted upstream message')
  }
  await assert.rejects(fetchBankRates(now), failure('bank_network'))
})
