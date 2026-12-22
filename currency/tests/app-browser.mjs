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
const usdOn = (page) => page.locator('.cw-quote').filter({ hasText: 'USD' }).locator('strong')
const price = p.locator('.rm-row').filter({ hasText: 'USD' }).locator('.rm-price')
const usd = async () => (await store()).pub.rates.find((r) => r.code === 'USD')
const nav = (name) => button(name, p.locator('.bottom-nav')).click()
const mobileSettings = async (name) => {
  await nav('更多')
  await button(name, p.locator('main')).click()
}
const noEmblem = async () => {
  await expect(p.locator('.cw-bank-choice, .cw-bank-symbol')).toHaveCount(0)
  await expect(p.getByText(/行徽/)).toHaveCount(0)
}
const dialog = p.getByRole('dialog')
try {
  // Opening the file without a route must start on the full merchant display.
  await p.goto(path)
  await expect(usdOn(p)).toHaveText('30.80')
  await expect(p.locator('.shell')).toHaveCount(0)
  await noEmblem()
  await button('設定').click({ position: { x: 140, y: 220 } })
  await expect(p.locator('h1')).toHaveText('匯率設定')
  await expect(p.locator('main')).not.toContainText(/發布|草稿|核對變更/)
  await expect(price).toHaveText('30.80')
  const tv = await ctx.newPage()
  await tv.goto(path + '#/display')
  await expect(usdOn(tv)).toHaveText('30.80')
  for (const value of ['31.30', '30.80']) {
    await button('其他工具', p.locator('.rm')).click()
    await button('模擬下次更新', dialog).click()
    await button('模擬更新', dialog).click()
    await expect(price).toHaveText(value)
    await expect(usdOn(tv)).toHaveText(value)
  }
  await button('試算').click()
  await expect(dialog.locator('.out strong')).toHaveText('3,080')
  await button('Close', dialog).click()
  await button('USD 降低店價').click()
  await expect(price).toHaveText('30.79')
  await expect(p.locator('.sync-label')).toHaveText('已儲存')
  await expect(usdOn(tv)).toHaveText('30.79')
  assert.equal((await usd()).mode, 'fixed')
  await p.reload()
  await expect(price).toHaveText('30.79')
  await button('USD 提高店價').click()
  await expect(usdOn(tv)).toHaveText('30.80')
  await button('其他工具', p.locator('.rm')).click()
  await button('調整紀錄', dialog).click()
  await dialog.getByRole('button', { name: '還原差價' }).first().click()
  await expect(usdOn(tv)).toHaveText('30.79')
  console.log('Board entry, rate changes, calculator, history and second-screen sync passed')

  await p.setViewportSize({ width: 390, height: 844 })
  await button('調整 USD 美元').click()
  const target = dialog.locator('#shop-price')
  const revision = (await store()).pub.id
  for (const invalid of ['', '30.', '33.00']) {
    await target.fill(invalid)
    await expect(target).toHaveAttribute('aria-invalid', 'true')
    assert.equal((await store()).pub.id, revision)
  }
  await target.fill('30.80')
  await button('百分比', dialog).click()
  await expect(dialog.locator('#rm-cut')).toHaveValue('3.75')
  await expect(usdOn(tv)).toHaveText('30.80')
  await button('USD 提高店價', dialog).click()
  await expect(target).toHaveValue('30.81')
  await expect(usdOn(tv)).toHaveText('30.81')
  await button('暫停報價', dialog).click()
  await expect(usdOn(tv)).toHaveText('暫停報價')
  await button('恢復報價', dialog).click()
  await expect(usdOn(tv)).toHaveText('30.81')
  if (process.env.QA_DIR) await p.screenshot({ path: process.env.QA_DIR + '/edit.png' })
  const rect = await p.locator('.sheet-grip').boundingBox()
  await p.mouse.move(rect.x + rect.width / 2, rect.y + 8)
  await p.mouse.down()
  await p.mouse.move(rect.x + rect.width / 2, rect.y + 230, { steps: 6 })
  await p.mouse.up()
  await expect(dialog).toHaveCount(0)
  await button('USD 降低店價').click()
  await expect(usdOn(tv)).toHaveText('30.80')
  await button('USD 提高店價').click()
  await expect(usdOn(tv)).toHaveText('30.81')
  assert.equal((await usd()).mode, 'percent')
  for (const [lang, title] of [
    ['en', 'Exchange rates'],
    ['ja', 'レート設定'],
    ['zh', '匯率設定'],
  ]) {
    await p.getByLabel('Language').selectOption(lang)
    await expect(p.locator('h1')).toHaveText(title)
  }
  console.log('Mobile price targeting, validation, percentage mode, pause, gesture and languages passed')

  await nav('外觀')
  await expect(p.locator('h1')).toHaveText('看板外觀')
  await noEmblem()
  await button('大字方格').click()
  await expect(tv.locator('.cw-print')).toHaveClass(/cw-grid/)
  await button('日本語').click()
  await expect(tv.locator('.cw-board')).toHaveAttribute('lang', 'ja')
  await button('中文').click()
  await expect(tv.locator('.cw-board')).toHaveAttribute('lang', 'zh-Hant')
  await button('純色').click()
  await button('#11284A').click()
  await expect(tv.locator('.cw-print')).toHaveCSS('background-color', 'rgb(17, 40, 74)')
  await button('透明').click()
  await expect(tv.locator('.cw-board')).toHaveAttribute('data-background', 'none')
  await expect(tv.locator('.cw-print')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const toggle = (name) => p.getByRole('checkbox', { name, exact: true })
  await p.getByLabel('店名或自訂標題').fill('新光銀樓')
  await expect(tv.locator('.cw-mast b')).toHaveText('新光銀樓')
  await toggle('顯示標題').uncheck()
  await expect(tv.locator('.cw-mast b')).toHaveCount(0)
  await expect(tv.locator('.cw-mast time')).toHaveCount(1)
  await toggle('更新時間').uncheck()
  await expect(tv.locator('.cw-mast')).toHaveCount(0)
  await toggle('顯示國旗').uncheck()
  await expect(tv.locator('.cw-quote .currency-flag')).toHaveCount(0)
  await button('顯示看板').click()
  await p.reload()
  await expect(usdOn(p)).toHaveText('30.81')
  await expect(p.locator('.merchant-board')).toHaveClass(/no-paper/)
  await expect(p.locator('.cw-mast, .cw-quote .currency-flag')).toHaveCount(0)
  await noEmblem()
  await button('設定').click()
  await nav('外觀')
  await toggle('顯示標題').check()
  await toggle('更新時間').check()
  await toggle('顯示國旗').check()
  await button('原版').click()
  await expect(tv.locator('.cw-mast b')).toHaveText('新光銀樓')
  await expect(tv.locator('.cw-mast time')).toHaveCount(1)
  await expect(tv.locator('.cw-quote .currency-flag')).toHaveCount(6)
  await expect(tv.locator('.cw-board')).toHaveAttribute('data-background', 'theme')
  await tv.close()
  console.log('Appearance toggles, hidden bank emblem, languages, background and reload passed')
  await mobileSettings('裝置管理')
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
  await mobileSettings('訂閱與付款')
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
  const adminNav = p.getByRole('group', { name: '後台導覽' })
  await expect(button('營運分析', adminNav)).toHaveAttribute('aria-pressed', 'true')
  await button('優惠碼', adminNav).click()
  await expect(p.locator('.am-page')).toContainText('DEMO100')
  await expect(button('新增優惠碼')).toBeVisible()
  await button('方案售價', adminNav).click()
  await expect(p.locator('.am-prices input').first()).toHaveValue('599')
  await button('登出後台').click()
  await expect(button('進入示範後台')).toBeVisible()
  await mobileSettings('初始設定精靈')
  await p.locator('#setup-name').fill('永和銀樓')
  for (let i = 1; i <= 4; i++) {
    await expect(p.locator('.setup-step .eyebrow')).toContainText(i + ' / 5')
    if (i === 4) {
      await noEmblem()
      await button('經典牌告').click()
    }
    await button('下一步').click()
  }
  await expect(p.locator('.setup-step .eyebrow')).toContainText('5 / 5')
  await button('完成').click()
  await expect(p.locator('.merchant-board .cw-mast b')).toHaveText('永和銀樓')
  await expect(p.locator('.cw-print')).toHaveClass(/cw-classic/)
  await expect(usdOn(p)).toHaveText('30.81')
  console.log('Admin dashboard, prices, coupons and five-step setup into playback passed')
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
