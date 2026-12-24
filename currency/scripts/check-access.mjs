// Read-only preflight. No account is created and no messages are sent.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const {
  SUPABASE_URL: url,
  SUPABASE_ANON_KEY: apikey,
  CW_RPC_KEY: key,
} = JSON.parse(readFileSync('.dev.vars.live.json', 'utf8'))
assert(/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url), 'Check the Supabase project URL')
assert(/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(apikey), 'A publishable key is required')
assert(/^[a-f0-9]{64}$/.test(key), 'A Worker key is required')
async function check(path, init) {
  const res = await fetch(url + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
  assert(res.ok, 'Preflight failed at ' + path + ' with HTTP ' + res.status)
  return res.json()
}
const auth = await check('/auth/v1/settings', { headers: { apikey } })
assert(
  auth.external?.email === true && auth.mailer_autoconfirm === false && !auth.disable_signup,
  'Enable email signups and require email verification.',
)
async function ready(withKey) {
  return check('/rest/v1/rpc/cw_worker', {
    method: 'POST',
    headers: { apikey, 'content-type': 'application/json', ...(withKey ? { 'x-cw-worker': key } : {}) },
    body: JSON.stringify({ action: 'ready', identity: {}, payload: {} }),
  })
}
assert.equal((await ready(false)).error, 'unauthorized', 'Public access must be denied')
const state = (await ready(true)).result
assert(state?.accessMode === 'approval', 'Check migrations and Worker credential')
assert(state.admin === true, 'No administrator enrolled')
console.log('Supabase Auth and restricted RPC checked. Fresh rate batch:', state.fresh === true)
console.log('Verify actual email delivery, admin MFA, source access and TV pairing before going public.')
