import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cancel,
  couponError,
  day,
  discount,
  nextTerm,
  renewal,
  settle,
  unusedCredit,
} from '../src/billing-math'
import type { Plan, Coupon } from '../src/types'

const start = Date.parse('2028-02-01T00:00:00+08:00')
const original: Plan = {
  status: 'paid',
  start,
  end: start + 30 * day,
  cycle: 'M1',
  paid: 599,
  periodsPaid: 1,
  original: 599,
  auto: true,
  trialStart: 0,
}
const promo: Coupon = {
  active: true,
  code: 'DEMO100',
  cycles: ['M1', 'Y1'],
  value: 100,
  kind: 'amount',
  periods: 1,
  used: 0,
  limit: 1,
  ends: '',
}

test('Taipei dates clamp safely including leap day and end of month', () => {
  assert.equal(nextTerm(start, 'M1'), start + 29 * day)
  assert.equal(nextTerm(start - day, 'M1'), start + 28 * day)
  assert.equal(nextTerm(start + 28 * day, 'Y1'), Date.parse('2029-02-28T00:00:00+08:00'))
  assert.equal(nextTerm(Date.parse('2027-04-01'), 'M3'), Date.parse('2027-07-01'))
})

test('credit uses net payment, round once, including 30 days, leap February, and quarter', () => {
  for (const [paid, length, left, credit] of [
    [599, 30, 15, 300],
    [499, 30, 15, 250],
    [599, 29, 15, 310],
    [1699, 91, 61, 1139],
  ]) {
    const plan: Plan = { ...original, cycle: length === 91 ? 'M3' : 'M1', paid, end: start + length * day }
    assert.equal(unusedCredit(plan, start + (length - left) * day).amount, credit)
  }
  for (const at of [start - 1000, original.end, original.end + 1000])
    assert.equal(unusedCredit(original, at).amount, 0)
  assert.equal(unusedCredit({ ...original, status: 'trial' }, start).amount, 0)
  assert.equal(unusedCredit({ ...original, cycle: 'Y1' }, start).amount, 0)
  assert.equal(unusedCredit({ ...original, end: start }, start).amount, 0)
})

test('coupons validate intervals, remaining usage, expiry in Taipei, positive final payment', () => {
  assert.equal(couponError(promo, 'M1', 599, start), null)
  assert.equal(couponError(promo, 'M3', 1699, start), 'interval')
  assert.equal(couponError({ ...promo, used: 1 }, 'M1', 599, start), 'exhausted')
  assert.equal(couponError({ ...promo, limit: 0, used: 5 }, 'M1', 599, start), null)
  assert.equal(couponError({ ...promo, ends: '2028-01-31' }, 'M1', 599, start), 'expired')
  assert.equal(couponError({ ...promo, ends: '2028-02-01' }, 'M1', 599, start), null)
  assert.equal(couponError({ ...promo, active: false }, 'M1', 599, start), 'invalid')
  assert.equal(couponError(promo, 'M1', 100, start), 'amount')
  assert.equal(discount(599, { ...promo, kind: 'percent', value: 10 }), 60)
})

test('price lock, first cycle, N and continuous discounted renewals', () => {
  for (const [n, values] of [
    [1, [499, 599, 599]],
    [2, [499, 499, 599]],
    [0, [499, 499, 499]],
  ] as const) {
    assert.deepEqual(
      [0, 1, 2].map((periodsPaid) =>
        renewal({ ...original, periodsPaid, coupon: { ...promo, active: false, periods: n } }),
      ),
      values,
    )
  }
})
test('scheduled cancellation preserves trial and paid cancellation preserves expiry', () => {
  const plan: Plan = {
    ...original,
    status: 'scheduled',
    trialStart: start - 7 * day,
    start,
    end: start,
    paid: 0,
    periodsPaid: 0,
    coupon: promo,
  }
  assert.equal(cancel(plan).status, 'trial')
  assert.equal(cancel(plan).end, start)
  assert.equal(renewal(plan), 499)
  const active = settle(plan, start, 499)
  assert.equal(active.paid, 499)
  assert.equal(renewal(active), 599)
  assert.equal(cancel(active).end, active.end)
  assert.equal(cancel(active).auto, false)
  assert.throws(() => settle(plan, start, 0))
})
