// The default wrangler.jsonc belongs to the live service. Never use it for the demo.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const branch = process.env.WORKERS_CI_BRANCH
if (branch) assert.equal(branch, 'dev', 'Only the dev branch can deploy the test Worker')
const config = JSON.parse(readFileSync(new URL('../wrangler.dev.jsonc', import.meta.url), 'utf8'))
assert.equal(config.name, 'corewise-currency-dev')
assert.equal(config.main, 'dev-dist/index.js')
assert.equal(config.workers_dev, false)
assert.equal(config.preview_urls, false)
assert.deepEqual(config.routes, [{ pattern: 'currency-dev.corewise.me', custom_domain: true }])
assert.deepEqual(config.triggers, { crons: [] })
assert.equal(config.route, undefined)
console.log('Verified dev target:', config.name, config.routes[0].pattern)
