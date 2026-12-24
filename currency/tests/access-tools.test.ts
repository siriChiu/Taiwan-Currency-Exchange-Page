import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test('Local provisioning saves only to an exclusive private file and the preflight fails closed', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'currency-access-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = {
    SUPABASE_URL: 'https://exampleprojectabcdef.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_fixture_only',
  }
  const prepare = () =>
    spawnSync(process.execPath, [resolve('scripts/prepare-access.mjs')], {
      env,
      cwd,
      encoding: 'utf8',
      timeout: 10000,
    })
  const created = prepare()
  assert.equal(created.status, 0)
  const path = join(cwd, '.dev.vars.live.json')
  const key = JSON.parse(readFileSync(path, 'utf8')).CW_RPC_KEY
  assert.match(key, /^[a-f0-9]{64}$/)
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o077, 0)
  assert(!created.stdout.includes(key) && !created.stderr.includes(key))
  assert(created.stdout.includes(createHash('sha256').update(key).digest('hex')))
  assert.notEqual(prepare().status, 0)
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).CW_RPC_KEY, key)
  // No external requests. Exercise all read-only preflight paths with a local fake.
  const mock = `
    globalThis.fetch = async (url,init) => {
      if (init.redirect !== 'error') throw Error('unsafe redirect')
      if (url.endsWith('/auth/v1/settings'))
        return Response.json({external:{email:true},disable_signup:false,mailer_autoconfirm:process.env.STATE==='unverified'})
      if (url.endsWith('/rest/v1/rpc/cw_worker') && JSON.parse(init.body).action==='ready') {
        if(!init.headers['x-cw-worker'] && process.env.STATE!=='public') return Response.json({error:'unauthorized'})
        return Response.json({result:{accessMode:'approval',admin:process.env.STATE!=='missing',fresh:true}})
      }
      throw Error('unexpected action')
    }
  `
  for (const state of ['good', 'unverified', 'public', 'missing']) {
    const checked = spawnSync(
      process.execPath,
      ['--import', 'data:text/javascript,' + encodeURIComponent(mock), resolve('scripts/check-access.mjs')],
      { env: { STATE: state }, cwd, encoding: 'utf8', timeout: 10000 },
    )
    assert.equal(checked.status === 0, state === 'good', state)
    assert(!checked.stdout.includes(key) && !checked.stderr.includes(key))
  }
})
