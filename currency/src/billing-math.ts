import type { Coupon, Cycle, Plan } from './types'

export const day = 86_400_000
export const months: Record<Cycle, number> = { M1: 1, M3: 3, Y1: 12 }
const taipei = 8 * 60 * 60 * 1000

/** Calendar billing at the same Taipei wall time, clamped to the final day. */
export function nextTerm(start: number, cycle: Cycle): number {
  const local = new Date(start + taipei)
  const originalDay = local.getUTCDate()
  local.setUTCMonth(local.getUTCMonth() + months[cycle], 1)
  const last = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate()
  local.setUTCDate(Math.min(originalDay, last))
  return local.getTime() - taipei
}

export function discount(price: number, coupon?: Coupon, periodsPaid = 0) {
  if (!coupon || (coupon.periods !== 0 && periodsPaid >= coupon.periods)) return 0
  return coupon.kind === 'amount' ? coupon.value : Math.round((price * coupon.value) / 100)
}

export function couponError(coupon: Coupon | undefined, cycle: Cycle, price: number, at: number) {
  if (!coupon?.active) return 'invalid'
  if (!coupon.cycles.includes(cycle)) return 'interval'
  if (coupon.ends && coupon.ends < new Date(at + taipei).toISOString().slice(0, 10)) return 'expired'
  if (coupon.limit > 0 && coupon.limit <= coupon.used) return 'exhausted'
  const amount = discount(price, coupon)
  if (!Number.isSafeInteger(amount) || amount < 1 || amount >= price) return 'amount'
  return null
}

export function unusedCredit(plan: Plan, at: number) {
  const start = Math.floor(plan.start / 1000)
  const end = Math.floor(plan.end / 1000)
  const asOf = Math.floor(at / 1000)
  if (
    plan.status !== 'paid' ||
    plan.cycle === 'Y1' ||
    start > asOf ||
    end <= asOf ||
    start >= end ||
    plan.paid <= 0
  )
    return { amount: 0, ratio: 0 }
  const remaining = end - asOf
  const duration = end - start
  return { amount: Math.round((plan.paid * remaining) / duration), ratio: remaining / duration }
}

/** Original price and coupon are a contract snapshot, independent of later catalog edits. */
export function renewal(plan: Plan) {
  return plan.original - discount(plan.original, plan.coupon, plan.periodsPaid)
}

export function settle(plan: Plan, at: number, amount: number): Plan {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError('Amount must be positive')
  return {
    ...plan,
    status: 'paid',
    paid: amount,
    periodsPaid: 1,
    start: at,
    end: nextTerm(at, plan.cycle),
    auto: true,
  }
}

export function cancel(plan: Plan): Plan {
  return plan.status === 'scheduled'
    ? { ...plan, status: 'trial', auto: false, coupon: undefined, start: plan.trialStart }
    : { ...plan, auto: false }
}
