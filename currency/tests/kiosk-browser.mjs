// Run from the project root with PLAYWRIGHT_BROWSER=/path/to/chromium node tests/kiosk-browser.mjs.
// Two isolated browser contexts use the live build path and simulated services.
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import QRCode from 'qrcode'

const cacheDir = await mkdtemp(join(tmpdir(), 'currency-qr-'))
const authOrigin = 'https://mock-supabase.invalid'
Object.assign(process.env, {
  VITE_MODE: 'live',
  VITE_SUPABASE_URL: authOrigin,
  VITE_SUPABASE_ANON_KEY: 'fixture-only',
})
const server = await createServer({
  cacheDir,
  envFile: false,
  server: { host: '127.0.0.1', port: 0, hmr: false },
  logLevel: 'error',
})
const ticket = { code: 'F2KT7PUQJX36', secret: '8a'.repeat(32), expiresAt: Date.now() + 300000 }
const pub = {
  id: 4,
  at: Date.now(),
  look: { shop: '實測銀樓', theme: 'jade', lang: 'zh', dark: true, flags: true, size: 1, logo: '' },
  rates: [
    {
      code: 'USD',
      enabled: true,
      paused: false,
      mode: 'fixed',
      deduction: '0',
      precision: 2,
      base: '31.27',
    },
  ],
}
const merchant = {
  email: 'operator@example.com',
  company: '實測公司',
  contact: '店長',
  approved: true,
  limit: 2,
  pub,
  history: [],
  devices: [{ type: 'manage', id: crypto.randomUUID(), name: 'Phone', last: Date.now() }],
  plan: {
    status: 'trial',
    cycle: 'M1',
    trialStart: Date.now(),
    start: Date.now(),
    end: Date.now() + 86400000,
    paid: 0,
    original: 599,
    periodsPaid: 0,
    auto: false,
  },
}
const screen = { id: crypto.randomUUID(), type: 'display', name: '櫥窗電視', last: Date.now() }
const access = 'fixture-token'
const errors = [],
  unexpected = [],
  requests = []
let state = 'pending',
  starts = 0,
  claims = 0,
  logins = 0,
  browser
try {
  await server.listen()
  const origin = new URL(server.resolvedUrls.local[0]).origin
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_BROWSER,
    args: ['--no-sandbox', '--disable-gpu'],
  })
  async function page(role, viewport) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' })
    context.setDefaultTimeout(12000)
    context.on('weberror', (e) => errors.push(e.error().message))
    await context.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url())
      const path = url.pathname
      const invalid = () => {
        unexpected.push([role, request.method(), url.origin, path])
        return route.abort()
      }
      const send = (json, status = 200) =>
        route.fulfill({
          status,
          json,
          headers: {
            'cache-control': 'no-store',
            'X-Source-Fresh': '1',
            'access-control-allow-origin': origin,
          },
        })
      if (request.url().includes(ticket.secret)) return invalid()
      if (
        role === 'phone' &&
        url.origin === authOrigin &&
        path === '/auth/v1/token' &&
        request.method() === 'POST'
      ) {
        if (request.postDataJSON().email !== merchant.email) return invalid()
        logins++
        return send({
          access_token: access,
          refresh_token: 'not-a-token',
          token_type: 'bearer',
          expires_in: 3600,
          user: { id: crypto.randomUUID(), email: merchant.email, app_metadata: {}, user_metadata: {} },
        })
      }
      if (url.origin !== origin) return invalid()
      if (!path.startsWith('/api/')) return route.continue()
      if (role === 'tv') {
        requests.push(path)
        if (
          request.method() !== 'POST' ||
          request.headers().authorization ||
          request.headers()['x-device-id']
        )
          return invalid()
        if (path === '/api/pair/start') {
          starts++
          return send(ticket)
        }
        if (path === '/api/pair/view' && request.postDataJSON().secret === ticket.secret) {
          if (state === 'expired') return send({ error: 'expired' }, 410)
          return send(state === 'ready' ? { status: state, pub, deviceId: screen.id } : { status: state })
        }
        return invalid()
      }
      if (request.headers().authorization !== 'Bearer ' + access || !request.headers()['x-device-id'])
        return invalid()
      if (path === '/api/me' && request.method() === 'GET') return send(merchant)
      if (path === '/api/pair/claim' && request.method() === 'POST') {
        const body = request.postDataJSON()
        if (body.code !== ticket.code || body.name !== screen.name || body.replaceId || body.secret)
          return invalid()
        state = 'ready'
        claims++
        merchant.devices.push(screen)
        return send({ ok: true })
      }
      return invalid()
    })
    return context.newPage()
  }
  const tv = await page('tv', { width: 1366, height: 768 })
  await tv.goto(origin + '/screen')
  const qr = tv.getByRole('img', { name: 'QR Code' })
  await expect(qr).toBeVisible({ timeout: 15000 })
  await expect(tv.locator('.kiosk-pass strong')).toHaveText('F2KT 7PUQ JX36')
  // Check the actual canvas pixels against the QR matrix for the one-time URL.
  const link = origin + '/pair#' + ticket.code
  const expected = QRCode.create(link, { errorCorrectionLevel: 'M' }).modules
  const cells = await qr.evaluate(async (img, n) => {
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const pos = (k) => Math.floor(((k + 4.5) * canvas.width) / (n + 8))
    return Array.from({ length: n * n }, (_, i) =>
      Number(data[4 * (pos(Math.floor(i / n)) * canvas.width + pos(i % n))] < 128),
    )
  }, expected.size)
  assert.deepEqual(cells, Array.from(expected.data))
  assert.equal(await tv.locator('.cw-board').count(), 0)
  console.log('TV shows the exact /pair#code QR matrix, without a bearer credential')
  const phone = await page('phone', { width: 390, height: 844 })
  await phone.goto(link)
  await phone.locator('input[type=email]').fill(merchant.email)
  await phone.locator('input[type=password]').fill('not-a-real-password')
  await phone.getByRole('button', { name: '登入', exact: true }).click()
  await expect(phone.locator('input.pair-code')).toHaveValue('F2KT 7PUQ JX36')
  await phone.getByLabel('螢幕名稱').fill(screen.name)
  await phone.getByRole('button', { name: '確認連接' }).click()
  await expect(phone.getByRole('heading', { name: screen.name })).toBeVisible()
  await expect(tv.locator('.cw-board')).toContainText(pub.look.shop, { timeout: 8000 })
  await expect(tv.locator('.cw-board')).toContainText('31.27')
  await expect(tv.locator('body')).not.toContainText(merchant.email)
  assert.equal(claims, 1)
  assert.equal(logins, 1)
  assert.equal(
    await phone.evaluate((secret) => JSON.stringify(localStorage).includes(secret), ticket.secret),
    false,
  )
  console.log('Phone login and claim in a separate 390px context enabled the matching TV')
  const readToken = () => tv.evaluate(() => JSON.parse(localStorage.getItem('cw.dev1.screen')))
  assert.equal((await readToken()).code, '')
  await tv.reload()
  await expect(tv.locator('.cw-board')).toContainText('31.27', { timeout: 8000 })
  assert.equal(starts, 1)
  assert.equal((await readToken()).secret, ticket.secret)
  state = 'stopped'
  await expect(tv.locator('.stop')).toHaveText('暫停報價', { timeout: 8000 })
  assert.equal(await tv.locator('.cw-board').count(), 0)
  state = 'expired'
  await expect(tv.getByRole('heading', { name: '配對已失效' })).toBeVisible({ timeout: 8000 })
  assert.equal(await readToken(), null)
  assert.equal(starts, 1)
  assert.deepEqual([...new Set(requests)], ['/api/pair/start', '/api/pair/view'])
  assert.deepEqual(unexpected, [])
  assert.deepEqual(errors, [])
  console.log(
    'TV reload, stopped, and 410 token removal passed. No /api/me or third-party traffic from the TV.',
  )
} catch (e) {
  console.error({ unexpected, errors, requests })
  throw e
} finally {
  await browser?.close()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
