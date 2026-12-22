// From the project root, run node tests/board-browser.mjs with Playwright Chromium installed.
import { createServer } from 'vite'
import { chromium } from '@playwright/test'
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
window.merchant=()=>flushSync(()=>root.render(React.createElement(Appearance,{store,t:zh=>zh,demo:true,notify:()=>{},save:value=>window.result=value})))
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
    page.on('pageerror', console.error)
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
    await page.getByText('套用至看板', { exact: true }).click()
    assert.equal(await page.evaluate(() => window.result.pub.look.lang), 'ja')
    assert.equal(await page.evaluate(() => window.result.pub.look.theme), 'grid')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
    assert.deepEqual(issues, [])
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
