import { chromium, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const path = pathToFileURL(resolve(process.env.HTML || 'offline/index.html')).href
const b = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_BROWSER,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
})
const ctx = await b.newContext({ viewport: { width: 1440, height: 945 }, reducedMotion: 'reduce' })
ctx.setDefaultTimeout(4500)
const p = await ctx.newPage()
const errors = [],
  remote = []
ctx.on('request', (r) => {
  if (/^https?:/.test(r.url())) remote.push(r.url())
})
ctx.on('weberror', (e) => errors.push(e.error().message))
const goto = async (route) => {
  await p.goto(path + '#/' + route)
  await p.reload()
  await p.locator('#root>*').first().waitFor()
}
const button = (name, scope = p) => scope.getByRole('button', { name, exact: true })
const store = () => p.evaluate(() => JSON.parse(localStorage.getItem('cw.dev1.store')))
try {
  await goto('app')
  for (const price of ['31.30', '30.80']) {
    await button('模擬下次更新').click()
    await button('套用示範行情').click()
    await expect(p.locator('.r-value').first()).toHaveText(price)
  }
  const tv = await ctx.newPage()
  await tv.goto(path + '#/display')
  await expect(tv.locator('.cw-board')).toContainText('30.80')
  await expect(p.locator('.out strong')).toHaveText('3,080')
  await button('USD 增加差價').click()
  await expect(p.locator('.r-value').first()).toHaveText('30.79')
  await expect(p.locator('.preview-frame')).toContainText('30.79')
  await expect(tv.locator('.cw-board')).toContainText('30.80')
  await p.locator('.toolbar .primary').click()
  await button('確認並發布').click()
  await expect(tv.locator('.cw-board')).toContainText('30.79')
  await p.reload()
  await expect(p.locator('.r-value').first()).toHaveText('30.79')
  await tv.close()
  console.log('draft, publish, second-screen update and persistence passed')
  await p.setViewportSize({ width: 390, height: 844 })
  await button('調整 USD').click()
  await p.locator('#shop-price').fill('30.80')
  await button('百分比').click()
  await expect(p.locator('dialog .stepper input')).toHaveValue('3.75')
  await button('店價提高').click()
  await expect(p.locator('#shop-price')).toHaveValue('30.81')
  if (process.env.QA_DIR) await p.screenshot({ path: process.env.QA_DIR + '/edit.png' })
  const rect = await p.locator('.sheet-grip').boundingBox()
  await p.mouse.move(160, rect.y + 8)
  await p.mouse.down()
  await p.mouse.move(160, rect.y + 230, { steps: 6 })
  await p.mouse.up()
  await expect(p.locator('dialog')).toHaveCount(0)
  await p.locator('.mobile-draft .primary').click()
  await button('確認並發布').click()
  await expect(p.locator('.r-value').first()).toHaveText('30.81')
  await p.getByLabel('Language').selectOption('en')
  await expect(p.locator('h1')).toHaveText('Exchange rates')
  await p.getByLabel('Language').selectOption('ja')
  await expect(p.locator('h1')).toHaveText('レート管理')
  await p.getByLabel('Language').selectOption('zh')
  console.log('mobile price targeting, gesture, language and confirmation passed')
  await button('裝置').click()
  await button('換機').click()
  await button('確認換機').click()
  assert.equal((await store()).devices.length, 2)
  assert.ok(!(await store()).devices.some((d) => d.id === 'front'))
  await button('體驗配對流程').click()
  await button('模擬手機確認').click()
  await button('確認連接').click()
  await expect(p.locator('.cw-board')).toContainText('30.81')
  await p.reload()
  await expect(p.locator('.cw-board')).toContainText('30.81')
  await goto('app/devices')
  assert.equal((await store()).devices.length, 3)
  console.log('simulated pairing, screen restart and replacement passed')
  await button('訂閱').click()
  await p.getByText('DEMO100', { exact: false }).first().click()
  await expect(p.locator('.bill-total')).toContainText('499')
  await button('綁定付款方式並訂閱').click()
  await button('確認模擬').click()
  assert.equal((await store()).plan.status, 'scheduled')
  await button('模擬試用結束及首扣').click()
  await button('確認模擬').click()
  assert.equal((await store()).plan.paid, 499)
  await button('改為年繳').click()
  await button('確認模擬').click()
  assert.equal((await store()).plan.cycle, 'Y1')
  assert.equal((await store()).plan.paid, 5491)
  await button('取消自動續訂').click()
  await button('確認取消').click()
  assert.equal((await store()).plan.auto, false)
  console.log('coupon, trial, simulated debit, annual credit and cancellation passed')
  await goto('admin')
  await button('進入示範後台').click()
  await expect(p.locator('main')).toContainText('平台管理中心')
  await goto('setup')
  for (let i = 0; i < 4; i++) await p.getByRole('button', { name: /下一步/ }).click()
  await expect(p.locator('main')).toContainText('5 / 5')
  console.log('admin and 5-step onboarding passed')
  for (const page of [
    'app',
    'app/appearance',
    'app/devices',
    'app/settings',
    'app/billing',
    'setup',
    'login',
    'signup',
    'admin',
    'display',
    'screen',
  ]) {
    await goto(page)
    if (page === 'admin') await button('進入示範後台').click()
    for (const width of [360, 390, 768, 1024, 1280, 1440]) {
      await p.setViewportSize({ width, height: 860 })
      await p.evaluate(
        () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res()))),
      )
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(overflow <= 1, page + ' ' + width + ' overflow ' + overflow)
    }
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
  console.log('66 viewport checks passed. No external requests or uncaught errors.')
} catch (e) {
  console.log('Website excerpt', (await p.locator('body').innerText()).slice(-550), errors)
  throw e
} finally {
  await b.close()
}
