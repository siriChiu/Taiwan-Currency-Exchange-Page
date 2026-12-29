import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildSync } from 'esbuild'

// Node accepts Request options that the deployed Workers compatibility date
// rejects. Exercise the actual runtime, with no network or live credentials.
test('workerd can fetch the Streamlit JSON mirrors with the deployed compatibility date', () => {
  const dir = mkdtempSync(join(tmpdir(), 'currency-runtime-'))
  try {
    const { compatibility_date } = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'))
    buildSync({
      bundle: true, format: 'esm', outfile: join(dir, 'test.mjs'),
      stdin: { resolveDir: process.cwd(), contents: `
        import { fetchMirror } from './worker/mirror.ts'
        import { catalogRates } from './src/rates.ts'
        export default { async test() {
          const time = new Date().toISOString()
          const calls = new Set()
          globalThis.fetch = async (url, init) => {
            const request = new Request(url, init)
            if (request.redirect !== 'manual') throw Error('Unsafe redirect')
            calls.add(new URL(request.url).hostname)
            const rates = buy => Object.fromEntries(catalogRates.map(({code}) => [code, {cash: {buy}}]))
            return Response.json({source:'Taiwan Bank (臺灣銀行牌告匯率)', sourceUrl:'https://rate.bot.com.tw/xrt',
              base:'TWD', sourcePublishedAt:time, fetchedAt:time, sourceQuotes:rates('1.125'), details:rates(1.125)})
          }
          const data = await fetchMirror(Date.now())
          if (calls.size !== 2 || data.cashBuy.USD !== '1.125') throw Error('Missing bank observation')
        }}
      ` },
    })
    writeFileSync(join(dir, 'test.capnp'), `
      using Workerd = import "/workerd/workerd.capnp";
      const config :Workerd.Config = (services = [(name="test", worker = (
        compatibilityDate="${compatibility_date}", modules=[(name="test.mjs", esModule=embed "test.mjs")]
      ))]);
    `)
    execFileSync(resolve('node_modules/.bin/workerd'), ['test', join(dir, 'test.capnp')], { timeout: 15000 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
