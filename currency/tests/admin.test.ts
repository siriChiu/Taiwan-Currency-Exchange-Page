import test from 'node:test'
import assert from 'node:assert/strict'
import {
  afterDiscount,
  analyze,
  couponError,
  day,
  emblemPatch,
  examples,
  isoDay,
} from '../src/adminLogic'
import { demoStore } from '../src/rates'
import type { Coupon } from '../src/types'

const now = Date.parse('2026-12-22T08:30:00+08:00')
test('Revoking a demo company grant invalidates drafts and prevents history restoring the emblem', () => {
  const s = demoStore()
  assert.deepEqual(emblemPatch(s, true), { emblemAllowed: true })
  s.emblemAllowed = true
  s.pub.look.bankEmblem = true
  s.history = [structuredClone(s.pub)]
  const updated = { ...s, ...emblemPatch(s, false) }
  assert.equal(updated.emblemAllowed, false)
  assert.equal(updated.pub.id, s.pub.id + 1)
  assert.equal(updated.pub.look.bankEmblem, false)
  assert.equal(updated.history[0].look.bankEmblem, false)
  assert.equal(s.history[0].look.bankEmblem, true)
  assert.deepEqual(emblemPatch(updated, true), { emblemAllowed: true })
})
const list = examples(now)
const prices = { M1: 599, M3: 1699, Y1: 5990 }
const code: Coupon = {
  code: 'NEW10',
  kind: 'percent',
  value: 10,
  periods: 1,
  cycles: ['M1'],
  limit: 0,
  used: 3,
  active: true,
  ends: '',
}
test('Admin • paid amount filtered by period, cycle and campaign, no duplicate provider events', () => {
  const r = analyze([...list, list[2]], isoDay(now - 29 * day), isoDay(now), 'all', '')
  assert.equal(r.total, 14677)
  assert.equal(r.companies, 5)
  assert.equal(r.withCode, 6389)
  assert.equal(
    r.series.reduce((n, b) => n + b.net, 0),
    14677,
  )
  assert.equal(analyze(list, isoDay(now - 6 * day), isoDay(now), 'all', '').total, 8088)
  assert.equal(analyze(list, isoDay(now - 6 * day), isoDay(now), 'Y1', 'DEMO100').total, 5890)
  assert.equal(analyze(list, isoDay(now), isoDay(now), 'M3', '').total, 0)
  assert.equal(isoDay(Date.parse('2026-12-22T16:00:00Z')), '2026-12-23')
})
test('Admin • coupon values use whole TWD and respect previous redemptions', () => {
  assert.equal(afterDiscount(code, 599), 539)
  assert.equal(couponError(code, prices), '')
  for (const bad of [
    { cycles: [] },
    { value: 100 },
    { limit: 2 },
    { periods: -1 },
    { code: ' ' },
    { value: 599, kind: 'amount' as const },
  ])
    assert.ok(couponError({ ...code, ...bad }, prices))
})
