import type { Catalog, Coupon, Cycle, Publication, Store } from './types'

export function emblemPatch(store: Store, allowed: boolean): Partial<Store> {
  if (allowed) return { emblemAllowed: true }
  if (
    !store.emblemAllowed &&
    !store.pub.look.bankEmblem &&
    !store.history.some((p) => p.look.bankEmblem)
  )
    return { emblemAllowed: false }
  const clear = (p: Publication) => ({ ...p, look: { ...p.look, bankEmblem: false } })
  return {
    emblemAllowed: false,
    pub: { ...clear(store.pub), at: Date.now(), id: store.pub.id + 1 },
    history: store.history.map(clear),
  }
}

export const cycles: Cycle[] = ['M1', 'M3', 'Y1']
export const labels: Record<Cycle, string> = { M1: '月繳', M3: '季繳', Y1: '年繳' }
export const day = 86_400_000
export const isoDay = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)
export const amount = (n: number) => 'NT$' + n.toLocaleString('en-US')

export type Payment = {
  id: string
  company: string
  cycle: Cycle
  at: number
  net: number
  coupon?: string
}

export function examples(t: number): Payment[] {
  return [
    { id: 'S1015', company: '禾青珠寶', cycle: 'M1', at: t, net: 499, coupon: 'DEMO100' },
    { id: 'S1014', company: '星川銀樓', cycle: 'Y1', at: t - 2 * day, net: 5890, coupon: 'DEMO100' },
    { id: 'S1013', company: '晴和金飾', cycle: 'M3', at: t - 6 * day, net: 1699 },
    { id: 'S1012', company: '南風兌換', cycle: 'M1', at: t - 12 * day, net: 599 },
    { id: 'S1011', company: '玉森珠寶', cycle: 'Y1', at: t - 21 * day, net: 5990 },
  ]
}

/** The source contains verified payments only. Date boundaries are inclusive Taipei dates. */
export function analyze(
  payments: Payment[],
  start: string,
  end: string,
  cycle: Cycle | 'all',
  code: string,
) {
  const seen = new Set<string>()
  const list = payments.filter((p) => {
    if (seen.has(p.id)) return false
    seen.add(p.id)
    const date = isoDay(p.at)
    return (
      date >= start &&
      date <= end &&
      (cycle === 'all' || cycle === p.cycle) &&
      (!code || code === p.coupon)
    )
  })
  const count = Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / day) + 1)
  const bins = Math.min(10, count)
  const series = Array.from({ length: bins }, (_, i) => {
    const from = Date.parse(start) + Math.ceil((i * count) / bins) * day
    const until = Date.parse(start) + Math.ceil(((i + 1) * count) / bins) * day
    const values = list.filter((p) => {
      const date = Date.parse(isoDay(p.at))
      return date >= from && date < until
    })
    return { from: isoDay(from), to: isoDay(until - day), net: sum(values) }
  })
  return {
    list,
    series,
    total: sum(list),
    companies: new Set(list.map((p) => p.company)).size,
    withCode: sum(list.filter((p) => p.coupon)),
    groups: cycles.map((c) => ({ cycle: c, net: sum(list.filter((p) => p.cycle === c)) })),
  }
}
const sum = (rows: Payment[]) => rows.reduce((total, p) => total + p.net, 0)

export function afterDiscount(c: Coupon, price: number) {
  return price - (c.kind === 'amount' ? c.value : Math.floor((price * c.value + 50) / 100))
}

export function couponError(c: Coupon, prices: Catalog['prices']) {
  if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(c.code)) return '請使用 3 到 32 個英數字、底線或連字號。'
  if (!c.cycles.length) return '請選擇至少一種計費週期。'
  if (!Number.isSafeInteger(c.value) || c.value <= 0 || (c.kind === 'percent' && c.value >= 100))
    return '折抵額須為正整數，百分比須介於 1 和 99。'
  if (!Number.isSafeInteger(c.periods) || c.periods < 0) return '請輸入有效的優惠期數。'
  if (!Number.isSafeInteger(c.limit) || c.limit < 0 || (c.limit > 0 && c.limit < c.used))
    return '次數上限不能小於已使用次數。'
  if (c.cycles.some((k) => afterDiscount(c, prices[k]) < 1 || afterDiscount(c, prices[k]) >= prices[k]))
    return '折抵後各期至少需支付 1 元，且折抵須達 1 元。'
  return ''
}
