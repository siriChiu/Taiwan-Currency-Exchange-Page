// From the project root, run node tests/board-browser.mjs with Playwright Chromium installed.
import { createServer } from 'vite'
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
const entry = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {Board, Appearance} from '/src/Board.tsx'
import {demoStore} from '/src/rates.ts'
const root=createRoot(document.getElementById('app'))
const store=demoStore()
const pub=store.pub
window.show=(theme,lang,n,w,h)=>{
  const rates=pub.rates.map((r,i)=>({...r,enabled:i<n}))
  const next={...pub,rates,look:{...pub.look,theme,lang,size:1.2}}
  flushSync(()=>root.render(React.createElement('div',{style:{width:w,height:h}},React.createElement(Board,{pub:next}))))
}
function Controls({allowed}){
  const [look,setLook]=React.useState(pub.look)
  const changeBoard=patch=>setLook(prev=>({...prev,...patch.look}))
  window.result=look
  return React.createElement(Appearance,{store:{...store,emblemAllowed:allowed,pub:{...pub,look}},
    t:zh=>zh,demo:true,notify:()=>{},changeBoard})
}
window.merchant=(allowed=false)=>flushSync(()=>root.render(React.createElement(Controls,{allowed})))
`
const server = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  server: { port: 0, host: '127.0.0.1' },
  plugins: [
    {
      name: 'boardqa',
      resolveId(id) {
        if (id === '/browser-qa.js') return id
      },
      load(id) {
        if (id === '/browser-qa.js') return entry
      },
      configureServer(s) {
        s.middlewares.use('/qa', (_, res) => {
          res.setHeader('Content-Type', 'text/html')
          res.end(
            '<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font-family:system-ui}</style><div id="app"></div><script type="module" src="/browser-qa.js"></script></html>',
          )
        })
      },
    },
  ],
})
try {
  await server.listen()
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_BROWSER,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  })
  try {
    const page = await browser.newPage()
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await page.goto(server.resolvedUrls.local[0] + 'qa')
    await page.waitForFunction(() => typeof window.show === 'function', undefined, { timeout: 12000 })
    const issues = []
    let count = 0
    for (const [w, h] of [
      [345, 225],
      [1366, 768],
      [1080, 1920],
      [1024, 768],
    ]) {
      await page.setViewportSize({ width: w, height: h })
      for (const theme of ['jade', 'classic', 'grid', 'focus'])
        for (const lang of ['zh', 'ja', 'en'])
          for (const n of [1, 6, 19]) {
            const errors = await page.evaluate(
              async ([theme, lang, n, w, h]) => {
                window.show(theme, lang, n, w, h)
                const wait = () => new Promise((r) => requestAnimationFrame(r))
                await wait()
                await wait()
                const items = Array.from(document.querySelectorAll('.cw-quote'))
                const o = []
                for (const it of items) {
                  const bounds = it.getBoundingClientRect(),
                    price = it.querySelector('strong').getBoundingClientRect(),
                    code = it.querySelector('b').getBoundingClientRect()
                  if (
                    price.right > bounds.right + 1 ||
                    price.left < bounds.left - 1 ||
                    price.bottom > bounds.bottom + 1 ||
                    price.top < bounds.top - 1 ||
                    code.bottom > bounds.bottom + 1 ||
                    code.top < bounds.top - 1 ||
                    (code.right > price.left + 1 && code.bottom > price.top + 1)
                  )
                    o.push(it.querySelector('b').textContent)
                }
                return o
              },
              [theme, lang, n, w, h],
            )
            if (errors.length) issues.push({ w, h, theme, lang, n, errors })
            count++
            if (process.env.BOARD_PREVIEW && lang === 'zh' && n === 6 && w < 1400)
              await page.screenshot({ path: process.env.BOARD_PREVIEW + '/' + theme + w + '.png' })
          }
    }
    console.log(count, 'layouts', issues.length, 'with clipped or overlapping quotes', issues.slice(0, 5))
    await page.setViewportSize({ width: 360, height: 800 })
    await page.evaluate(() => window.merchant())
    await page.getByText('日本語', { exact: true }).click()
    await page.getByText('大字方格', { exact: true }).click()
    assert.equal(await page.evaluate(() => window.result.lang), 'ja')
    assert.equal(await page.evaluate(() => window.result.theme), 'grid')
    const board = page.locator('.cw-board')
    await expect(board.locator('.cw-mast time')).toHaveText(/^\d\d:\d\d$/)
    await expect(board.locator('.cw-heading, .cw-credit')).toHaveCount(0)
    await page.getByLabel('顯示資料來源').check()
    await expect(board.locator('.cw-credit')).toBeVisible()
    const withCredit = await board.locator('.cw-quote').first().boundingBox()
    await page.getByLabel('顯示資料來源').uncheck()
    await expect(board.locator('.cw-credit')).toHaveCount(0)
    const withoutCredit = await board.locator('.cw-quote').first().boundingBox()
    assert.ok(withoutCredit.height > withCredit.height)
    await expect(board).not.toContainText('TWD')
    await expect(page.locator('.cw-a-actions, .cw-bank-choice')).toHaveCount(0)
    await page.getByLabel('店名或自訂標題').fill('華光銀樓')
    await expect(board.locator('.cw-mast b')).toHaveText('華光銀樓')
    await page.getByLabel('顯示標題').uncheck()
    await page.getByLabel('更新時間').uncheck()
    await expect(board.locator('.cw-mast')).toHaveCount(0)
    await page.getByRole('button', { name: '純色' }).click()
    await page.getByLabel('自訂顏色').fill('#ffffff')
    await expect(board.locator('.cw-print')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(board.locator('strong').first()).toHaveCSS('color', 'rgb(0, 0, 0)')
    await page.getByRole('button', { name: '#11284A' }).click()
    await expect(board.locator('strong').first()).toHaveCSS('color', 'rgb(255, 255, 255)')
    await page.getByRole('button', { name: '透明' }).click()
    await expect(board.locator('.cw-print')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(board.locator('.cw-box').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await page.getByRole('button', { name: '珠寶雙欄' }).click()
    await expect(board.locator('.cw-engrave')).toHaveCount(0)
    await page.getByRole('button', { name: '原版' }).click()
    await expect(board.locator('.cw-engrave')).toHaveCount(1)
    await page.evaluate(() => window.merchant(true))
    await expect(page.locator('.cw-bank-choice input')).toBeDisabled()
    await expect(board.locator('.cw-bank-symbol')).toHaveCount(0)
    assert.deepEqual(pageErrors, [])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
    assert.deepEqual(issues, [])
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
