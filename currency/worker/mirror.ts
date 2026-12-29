import { catalogRates, units } from '../src/rates.ts'
import { Failure, object } from './validation.ts'

// Public JSON distribution used by the original subscription_version project.
// Its sourcePublishedAt is the bank's posting time; fetchedAt is NOT a rate timestamp.
export const mirrorUrl = 'https://cdn.jsdelivr.net/gh/haotool/app@data/public/rates/latest.json'
const mirrors = [mirrorUrl, 'https://raw.githubusercontent.com/haotool/app/data/public/rates/latest.json']
const maxBytes = 64000
function check(value: unknown, code = 'mirror_format'): asserts value {
  if (!value) throw new Failure(503, code)
}
function timestamp(value: unknown, now: number): asserts value is string {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(value))
  const ms = Date.parse(value)
  check(Number.isFinite(ms) && ms <= now && new Date(ms).toISOString().slice(0, 19) === value.slice(0,19))
}
export function parseMirror(input: unknown, now: number) {
  try {
    const { source, sourceUrl, base, sourcePublishedAt, fetchedAt, sourceQuotes, details } = object(input)
    check(source === 'Taiwan Bank (臺灣銀行牌告匯率)' && sourceUrl === 'https://rate.bot.com.tw/xrt' && base === 'TWD')
    timestamp(sourcePublishedAt, now)
    timestamp(fetchedAt, now)
    check(Date.parse(sourcePublishedAt) <= Date.parse(fetchedAt))
    const raw = object(sourceQuotes), display = object(details)
    check(Object.keys(raw).length === catalogRates.length && Object.keys(display).length === catalogRates.length)
    const cashBuy: Record<string, string | null> = {}
    for (const { code } of catalogRates) {
      const value = object(object(raw[code]).cash).buy
      const visible = object(object(display[code]).cash).buy
      check(typeof value === 'string' && units(value) >= 0n)
      if (units(value) === 0n) {
        check(visible === null)
        cashBuy[code] = null
      } else {
        check(typeof visible === 'number' && Number.isFinite(visible) && visible === Number(value))
        cashBuy[code] = value
      }
    }
    check(Object.values(cashBuy).some((value) => value !== null))
    return { bank: 'BOT', base: 'TWD', observedAt: sourcePublishedAt, fetchedAt, cashBuy } as const
  } catch {
    throw new Failure(503, 'mirror_format')
  }
}
async function readLimited(response: Response) {
  check(response.ok && !response.redirected, 'mirror_http')
  check(Number(response.headers.get('content-length')) <= maxBytes && response.body)
  const reader = response.body.getReader()
  const bytes = new Uint8Array(maxBytes)
  let total = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    if (total + value.length > maxBytes) {
      await reader.cancel()
      throw new Failure(503, 'mirror_format')
    }
    bytes.set(value, total)
    total += value.length
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, total)))
}
async function readMirror(url: string, now: number) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache', 'User-Agent': 'Corewise-Currency/1.0' },
      redirect: 'manual',
      signal: controller.signal,
    })
    return parseMirror(await readLimited(response), now)
  } finally { clearTimeout(timer) }
}

export async function fetchMirror(now: number) {
  // A CDN quote can pass the two-hour gate now, but expire before the
  // next hourly sync. Compare both distributions of the same source on
  // every pull; never use request time or cache age as the bank timestamp.
  const results = await Promise.allSettled(mirrors.map(url => readMirror(url, now)))
  let candidate: ReturnType<typeof parseMirror> | undefined
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    const next = result.value
    if (!candidate || Date.parse(next.observedAt) > Date.parse(candidate.observedAt)) candidate = next
    else if (Date.parse(next.observedAt) === Date.parse(candidate.observedAt)) {
      const prior = candidate
      check(catalogRates.every(({ code }) => next.cashBuy[code] === prior.cashBuy[code]), 'mirror_conflict')
    }
  }
  check(candidate, 'mirror_unavailable')
  return candidate
}
