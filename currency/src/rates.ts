import type { Rate, Lang, Store, Catalog } from './types'
type Seed = [string, string, string, string, string, string, string, number, Rate['mode']?]
const rows: Seed[] = [
  ['USD', 'us', '美元', 'US dollar', '米ドル', '32.00', '1.20', 2],
  ['JPY', 'jp', '日圓', 'Japanese yen', '日本円', '0.2080', '0.0120', 4],
  ['EUR', 'eu', '歐元', 'Euro', 'ユーロ', '35.60', '2.50', 2, 'percent'],
  ['HKD', 'hk', '港幣', 'HK dollar', '香港ドル', '4.080', '0.130', 3],
  ['CNY', 'cn', '人民幣', 'Yuan', '人民元', '4.38', '3.00', 2, 'percent'],
  ['GBP', 'gb', '英鎊', 'British pound', '英ポンド', '41.85', '1.35', 2],
  ['KRW', 'kr', '韓元', 'Won', '韓国ウォン', '0.02280', '0.00100', 5],
  ['AUD', 'au', '澳幣', 'Australian dollar', '豪ドル', '20.85', '0.35', 2],
  ['CAD', 'ca', '加拿大幣', 'Canadian dollar', 'カナダドル', '22.50', '0.50', 2],
  ['SGD', 'sg', '新加坡幣', 'Singapore dollar', 'シンガポールドル', '23.50', '0.70', 2],
  ['VND', 'vn', '越南盾', 'Dong', 'ベトナムドン', '0.0012000', '0.0000884', 7],
  ['THB', 'th', '泰銖', 'Baht', 'バーツ', '0.9200', '0.0400', 4],
  ['MYR', 'my', '馬來幣', 'Ringgit', 'リンギット', '6.940', '0.120', 3],
  ['CHF', 'ch', '瑞士法郎', 'Swiss franc', 'スイスフラン', '38.50', '0.70', 2],
  ['NZD', 'nz', '紐元', 'NZ dollar', 'NZドル', '18.75', '0.65', 2],
  ['PHP', 'ph', '菲律賓披索', 'Peso', 'ペソ', '0.5500', '0.0100', 4],
  ['IDR', 'id', '印尼盾', 'Rupiah', 'ルピア', '0.00189', '0.00009', 5],
  ['ZAR', 'za', '南非幣', 'Rand', 'ランド', '', '0.00', 2],
  ['SEK', 'se', '瑞典幣', 'Krona', 'クローナ', '', '0.00', 2],
]
export const catalogRates: Rate[] = rows.map(([code, , , , , base, deduction, precision, mode], i) => ({
  code,
  base,
  deduction,
  precision,
  mode: mode || 'fixed',
  enabled: i < 6,
  paused: false,
}))
export const countries = Object.fromEntries(rows.map(([code, country]) => [code, country]))
export const currencyName = (code: string, lang: Lang) =>
  rows.find((r) => r[0] === code)?.[lang === 'zh' ? 2 : lang === 'en' ? 3 : 4] ?? code
// Decimal scale stays exact to 8 places. Only the final quote is rounded.
const SCALE = 100000000n
export function units(v: string) {
  if (typeof v !== 'string' || !/^\d{1,8}(\.\d{1,8})?$/.test(v)) return -1n
  const [a, b = ''] = v.split('.')
  return BigInt(a) * SCALE + BigInt(b.padEnd(8, '0'))
}
function rounded(n: bigint, d: bigint) {
  return (n * 2n + d) / (2n * d)
}
function fmt(n: bigint, p: number) {
  const s = n.toString().padStart(p + 1, '0')
  return p ? s.slice(0, -p) + '.' + s.slice(-p) : s
}
export function quote(r: Rate) {
  const b = units(r.base),
    d = units(r.deduction),
    p = r.precision
  if (r.paused || b <= 0n || d < 0n || !Number.isInteger(p) || p < 0 || p > 8) return ''
  const div = 100n * SCALE
  const num = r.mode === 'fixed' ? (b - d) * div : b * (div - d)
  if (num <= 0n) return ''
  const raw = rounded(num * 10n ** BigInt(p), SCALE * div)
  return raw ? fmt(raw, p) : ''
}
export function step(r: Rate, dir: number) {
  const p = r.mode === 'fixed' ? r.precision : 2
  const u = units(r.deduction)
  const n = rounded((u < 0n ? 0n : u) * 10n ** BigInt(p), SCALE) + BigInt(dir)
  return fmt(n > 0n ? n : 0n, p)
}
export function switchRule(r: Rate, mode: Rate['mode']): Rate {
  if (mode === r.mode) return r
  const b = units(r.base),
    u = units(r.deduction)
  if (b <= 0n || u < 0n) return { ...r, mode, deduction: '0' }
  const p = mode === 'percent' ? 2 : r.precision
  const n =
    mode === 'percent' ? rounded(u * 10000n, b) : rounded(b * u * 10n ** BigInt(p), 100n * SCALE * SCALE)
  return { ...r, mode, deduction: fmt(n, p) }
}
export function exchangeAmount(q: string, a: string) {
  const x = units(q),
    n = units(a)
  return x <= 0n || n < 0n ? '—' : rounded(x * n, SCALE * SCALE).toLocaleString('en-US')
}
export function demoStore(now = Date.now()): Store {
  const pub = {
    id: 1,
    at: now,
    rates: catalogRates,
    look: {
      shop: '晴和銀樓',
      theme: 'jade' as const,
      lang: 'zh' as const,
      flags: true,
      logo: '',
      size: 1,
      dark: true,
    },
  }
  return {
    company: '晴和銀樓',
    contact: '林小姐',
    email: 'demo@example.com',
    approved: true,
    emblemAllowed: false,
    demoEmblem: '',
    limit: 5,
    devices: [
      { name: '管理瀏覽器', type: 'manage', id: 'here', last: now },
      { name: '櫃台螢幕', type: 'display', id: 'front', last: now },
    ],
    pub,
    history: [],
    plan: {
      status: 'trial',
      cycle: 'M1',
      original: 599,
      paid: 0,
      trialStart: now - 2 * 86400000,
      start: now - 2 * 86400000,
      end: now + 5 * 86400000,
      auto: false,
      periodsPaid: 0,
    },
  }
}
export const initialCatalog: Catalog = {
  prices: { M1: 599, M3: 1699, Y1: 5990 },
  coupons: [
    {
      code: 'DEMO100',
      active: true,
      cycles: ['M1', 'Y1'],
      kind: 'amount',
      value: 100,
      periods: 1,
      limit: 100,
      used: 0,
      ends: '',
    },
  ],
}
// Convert today's desired cash price to a deduction. The saved rule still
// follows the next bank quote. Reject targets that cannot round-trip.
export function forPrice(r: Rate, target: string): Rate | null {
  const b = units(r.base),
    x = units(target)
  if (b <= 0n || x <= 0n || x > b || x % 10n ** BigInt(8 - r.precision) !== 0n) return null
  const n = r.mode === 'fixed' ? b - x : rounded((b - x) * 100n * SCALE, b)
  const deduction = fmt(n, 8).replace(/0+$/, '').replace(/\.$/, '')
  const next = { ...r, deduction }
  return units(quote({ ...next, paused: false })) === x ? next : null
}
export function tickPrice(r: Rate, dir: -1 | 1): Rate | null {
  const current = quote({ ...r, paused: false })
  if (!current) return null
  const n = units(current) / 10n ** BigInt(8 - r.precision) + BigInt(dir)
  if (n <= 0n) return null
  return forPrice(r, fmt(n, r.precision))
}
export function hypothetical(r: Rate) {
  const b = units(r.base)
  if (b <= 0n) return null
  const base = fmt(rounded(b * 101n * 10n ** BigInt(r.precision), SCALE * 100n), r.precision)
  const price = quote({ ...r, base })
  return price && units(base) > b ? { base, price } : null
}
