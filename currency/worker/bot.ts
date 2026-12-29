import { catalogRates, units } from '../src/rates.ts'
import { Failure, feed } from './validation.ts'

// 資料來源：臺灣銀行. Keep the official posting time and prices in the same
// response. Never date an untimestamped download using the Worker's clock.
const bankPage = 'https://rate.bot.com.tw/xrt?Lang=zh-TW'
const maxBytes = 256 * 1024

function check(value: unknown, code = 'bank_format'): asserts value {
  if (!value) throw new Failure(503, code)
}

// Construct and round-trip a Taipei civil time so 02/30, 24:01 etc. fail.
function taipeiTime(local: string) {
  const utc = Date.parse(local + '+08:00')
  check(Number.isFinite(utc))
  check(new Date(utc + 8 * 3600000).toISOString().slice(0, 19) === local)
  return new Date(utc).toISOString()
}

// The page contains duplicate print/mobile cells. Only read cells whose
// own label is cash buying. A column shift must never select spot or sell.
export function parseBankPage(html: string, now: number) {
  check(html.length <= maxBytes)
  check(
    !/<title[^>]*>\s*Challenge Validation\s*<\/title>|id=['"]sec-cpt-if['"]/i.test(html),
    'bank_challenge',
  )
  const page = html
    .replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(x[\da-f]{1,6}|\d{1,7});/gi, (_, raw: string) => {
      const cp = /^x/i.test(raw) ? parseInt(raw.slice(1), 16) : Number(raw)
      check(cp <= 0x10ffff)
      return String.fromCodePoint(cp)
    })
  const times = [
    ...page.matchAll(
      /牌價最新掛牌時間\s*[:：]\s*(?:<span\b[^>]*>\s*)?(\d{4}\/\d\d\/\d\d)\s+(\d\d:\d\d)(?::(\d\d))?(?=\s|<|$)/g,
    ),
  ]
  check(times.length === 1)
  const [, day, hm, ss = '00'] = times[0]
  const observedAt = taipeiTime(day.replaceAll('/', '-') + 'T' + hm + ':' + ss)
  check(Date.parse(observedAt) <= now, 'bank_future')
  check(Date.parse(observedAt) > now - 7200000, 'bank_stale')
  const missing = new Set(catalogRates.map(({ code }) => code))
  const cashBuy: Record<string, string | null> = {}
  for (const [, row] of page.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const cells = [...row.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td\s*>/gi)]
    const buys = cells.filter(([, attr]) => /\sdata-table\s*=\s*(["'])本行現金買入\1/i.test(attr))
    if (!buys.length) continue
    const names = cells[0][2].replace(/<[^>]+>/g, ' ')
    const codes = new Set([...names.matchAll(/\(([A-Z]{3})\)/g)].map((m) => m[1]))
    const [code] = codes
    check(codes.size === 1 && missing.delete(code))
    const values = new Set(buys.map(([, , value]) => value.trim()))
    const [value] = values
    check(values.size === 1 && (value === '-' || units(value) > 0n))
    cashBuy[code] = value === '-' ? null : value
  }
  check(!missing.size)
  const result = { bank: 'BOT', base: 'TWD', observedAt, cashBuy } as const
  try {
    feed(result, now)
  } catch {
    throw new Failure(503, 'bank_format')
  }
  return result
}

async function readPage(response: Response) {
  check(response.status === 200 && !response.redirected, 'bank_http')
  check(/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? ''))
  check(Number(response.headers.get('content-length')) <= maxBytes && response.body)
  const reader = response.body.getReader()
  const bytes = new Uint8Array(maxBytes)
  let total = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    if (total + value.byteLength > maxBytes) {
      await reader.cancel()
      throw new Failure(503, 'bank_format')
    }
    bytes.set(value, total)
    total += value.byteLength
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, total))
  } catch {
    throw new Failure(503, 'bank_format')
  }
}

export async function fetchBankRates(now: number) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(bankPage, {
      headers: { Accept: 'text/html', 'Cache-Control': 'no-cache' },
      redirect: 'manual',
      signal: controller.signal,
    })
    return parseBankPage(await readPage(response), now)
  } catch (error) {
    if (error instanceof Failure) throw error
    throw new Failure(503, 'bank_network')
  } finally { clearTimeout(timer) }
}
