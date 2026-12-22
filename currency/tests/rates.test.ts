import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  forPrice,
  tickPrice,
  quote,
  catalogRates as rr,
  step,
  switchRule,
  exchangeAmount,
} from '../src/rates'
test('TWD per unit: fixed, percent, changes, small currencies, half-up', () => {
  const usd = rr[0]
  assert.equal(quote(usd), '30.80')
  assert.equal(quote({ ...usd, base: '32.50' }), '31.30')
  const pct = switchRule(usd, 'percent')
  assert.equal(pct.deduction, '3.75')
  assert.equal(quote({ ...pct, base: '32.50' }), '31.28')
  assert.equal(step(pct, 1), '3.76')
  assert.equal(quote(rr[1]), '0.1960')
  assert.equal(quote(rr[10]), '0.0011116')
  assert.equal(quote({ ...usd, deduction: '0.005' }), '32.00')
  assert.equal(exchangeAmount(quote(rr[1]), '10000'), '1,960')
})
test('invalid and missing prices unavailable', () => {
  for (const deduction of ['', '-2', '32', '1e6', '0.123456789', 'NaN'])
    assert.equal(quote({ ...rr[0], deduction }), '')
  for (const r of [{ ...rr[2], deduction: '100' }, rr[18], { ...rr[0], paused: true }])
    assert.equal(quote(r), '')
})
test('Set a target price and raise or lower in quoted increments', () => {
  assert.equal(forPrice(rr[0], '30.80')?.deduction, '1.2')
  const percent = forPrice({ ...rr[0], mode: 'percent' }, '30.80')!
  assert.equal(percent.deduction, '3.75')
  assert.equal(quote(tickPrice(percent, 1)!), '30.81')
  assert.equal(quote(tickPrice(rr[10], -1)!), '0.0011115')
  assert.equal(tickPrice({ ...rr[0], deduction: '0' }, 1), null)
  for (const price of ['0', '-1', '32.01', '1.001', '']) assert.equal(forPrice(rr[0], price), null)
})
