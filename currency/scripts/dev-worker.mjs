// Compile a standalone, isolated UI test environment. Do not import the live
// API Worker, production environment, database or background jobs here.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const html = readFileSync('offline/index.html', 'utf8').replace(
  '<title>Corewise Currency · 匯率管理</title>',
  '<title>Corewise Currency · DEV 測試站</title>',
)
assert(html.includes('DEV 測試站'))
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1])
assert.equal(scripts.length, 1)
const hash = createHash('sha256').update(scripts[0].replace(/\r\n?/g, '\n')).digest('base64')
const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self' 'sha256-" +
    hash +
    "'; style-src 'unsafe-inline'; img-src data: blob: 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
}
const routes = [
  '/',
  '/app',
  '/setup',
  '/display',
  '/screen',
  '/pair',
  '/login',
  '/signup',
  '/app/devices',
  '/app/settings',
  '/app/appearance',
  '/app/billing',
  '/admin',
]
function serve(req) {
  const path = new URL(req.url).pathname.replace(/\/$/, '') || '/'
  if (!['GET', 'HEAD'].includes(req.method))
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  if (path === '/favicon.ico') return new Response(null, { status: 204 })
  if (!routes.includes(path)) return new Response(null, { status: 404 })
  return new Response(req.method === 'HEAD' ? null : html, { headers })
}
const worker =
  'const html = ' +
  JSON.stringify(html) +
  ';\nconst routes = ' +
  JSON.stringify(routes) +
  ';\nconst headers = ' +
  JSON.stringify(headers) +
  ';\nexport default {fetch: ' +
  serve.toString() +
  '};\n'
mkdirSync('dev-dist', { recursive: true })
const file = resolve('dev-dist/index.js')
writeFileSync(file, worker)
const mod = await import(pathToFileURL(file).href)
for (const path of routes) {
  const url = 'https://dev.invalid' + path
  const response = await mod.default.fetch(new Request(url))
  assert.equal(response.status, 200)
  assert.equal(await response.text(), html)
  assert.equal((await mod.default.fetch(new Request(url, { method: 'HEAD' }))).body, null)
}
for (const path of ['/api/me', '/api/pair/view', '/.env', '/worker/index.ts', '/api/admin/companies']) {
  assert.equal(mod.default.fetch(new Request('https://dev.invalid' + path)).status, 404)
}
assert.equal(
  mod.default.fetch(new Request('https://dev.invalid/api/register', { method: 'POST' })).status,
  405,
)
console.log('Verified ' + routes.length + ' application routes. Server-side APIs and writes disabled.')
