// No local .env value may switch the Worker build back to the offline demo.
import { build } from 'vite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

process.env.VITE_MODE = 'live'
process.env.VITE_SUPABASE_URL = ''
process.env.VITE_SUPABASE_ANON_KEY = ''
await build({ mode: 'production' })
const code = readdirSync('dist/assets')
  .filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync('dist/assets/' + f, 'utf8'))
  .join('\n')
assert(code.includes('/api/config') && code.includes('/admin/access'), 'Connected build required')
for (const name of ['CW_RPC_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'RATES_TOKEN']) {
  assert(
    !process.env[name] || !code.includes(process.env[name]),
    'Refusing to build with a server credential in the client',
  )
}
