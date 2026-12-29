import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { catalogRates } from '../src/rates.ts'
import worker, { type Env } from '../worker/index.ts'

const publicKey = 'sb_publishable_1234567890abcdef'
const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_ANON_KEY: publicKey,
  CW_RPC_KEY: 'c'.repeat(64),
} as Env
const request = (path: string, opts: RequestInit = {}) =>
  new Request('https://example.test/api/' + path, opts)

test('Live bootstrap never serializes privileged keys and cannot start billing', async () => {
  const cfg = (e: Env) => worker.fetch(request('config'), e)
  const ok = await cfg(env)
  assert.equal(ok.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(await ok.json(), { url: env.SUPABASE_URL, key: publicKey, accessMode: 'approval' })
  for (const secret of ['sb_secret_secretsecret', 'abc.' + btoa('{"role":"service_role"}') + '.sig', '']) {
    const failed = await cfg({ ...env, SUPABASE_ANON_KEY: secret })
    assert.equal(failed.status, 503)
    assert.deepEqual(await failed.json(), { error: 'not_configured' })
  }
  assert.equal((await cfg({ ...env, CW_RPC_KEY: undefined })).status, 503)
  for (const path of ['trial/start', 'billing', 'subscriptions', 'paypal/order']) {
    assert.equal((await worker.fetch(request(path, { method: 'POST' }), env)).status, 404)
  }
})

test('AAL1 can check allowlist only. Worker constructs a new independent RPC request', async (t) => {
  const actor = crypto.randomUUID(),
    device = crypto.randomUUID(),
    sid = crypto.randomUUID()
  const claims = Buffer.from(
    JSON.stringify({ sub: actor, session_id: sid, aal: 'aal1', role: 'authenticated',
      amr: [{ method: 'otp', timestamp: 1800000000 }, { method: 'password', timestamp: 1800000010 },
        { method: 'totp', timestamp: 1800000020 }, { method: 'otp', timestamp: '1800000030' }] }),
  ).toString('base64url')
  const req = (path: string) =>
    request(path, {
      headers: {
        Authorization: 'Bearer header.' + claims + '.sig',
        'X-Device-Id': device,
        'x-cw-worker': 'injected',
      },
    })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const h = new Headers(opts.headers)
    assert.equal(h.get('apikey'), publicKey)
    if (url.endsWith('/auth/v1/user')) {
      assert.equal(h.get('x-cw-worker'), null)
      return Response.json({ id: actor, email: 'admin@example.test', email_confirmed_at: '2026-01-01' })
    }
    assert.equal(url, env.SUPABASE_URL + '/rest/v1/rpc/cw_worker')
    assert.equal(h.get('x-cw-worker'), env.CW_RPC_KEY)
    assert.equal(h.get('authorization'), null)
    const body = JSON.parse(String(opts.body))
    assert.equal(body.action, 'admin_check')
    assert.equal(body.identity.mfa, false)
    assert.equal(body.identity.emailOtpAt, 1800000000)
    calls++
    return Response.json({ result: { allowed: true } })
  })
  assert.deepEqual(await (await worker.fetch(req('admin/access'), env)).json(), { allowed: true })
  assert.equal((await worker.fetch(req('admin/companies'), env)).status, 403)
  assert.equal((await worker.fetch(req('admin/invitations'), env)).status, 403)
  assert.equal(calls, 1)
})

test('A malformed but well-shaped JWT fails closed; upstream outages are distinguishable', async (t) => {
  const req = () => request('admin/access', { headers: {
    Authorization: 'Bearer e30.e30.invalid', 'X-Device-Id': crypto.randomUUID(),
  } })
  let status = 403
  let broken = false
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    assert.equal(url, env.SUPABASE_URL + '/auth/v1/user')
    assert.equal(opts.redirect, 'manual')
    assert.ok(opts.signal instanceof AbortSignal)
    if (broken) throw new TypeError('private upstream details')
    return new Response('private upstream body', { status })
  })
  const denied = await worker.fetch(req(), env)
  assert.equal(denied.status, 401)
  assert.deepEqual(await denied.json(), { error: 'unauthorized' })
  status = 503
  assert.deepEqual(await (await worker.fetch(req(), env)).json(), { error: 'auth_upstream_503' })
  status = 302
  assert.deepEqual(await (await worker.fetch(req(), env)).json(), { error: 'auth_upstream_302' })
  broken = true
  assert.deepEqual(await (await worker.fetch(req(), env)).json(), { error: 'auth_transport' })
})

test(
  'The public key alone cannot reach private RPCs, including after rotation',
  async () => {
    const { PGlite } = await import(process.env.CW_PGLITE || '@electric-sql/pglite')
    const pg = new PGlite()
    try {
      await pg.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create table auth.sessions(id uuid primary key,user_id uuid);`)
      for (const file of fs
        .readdirSync('supabase/migrations')
        .filter((f) => f.endsWith('.sql'))
        .sort())
        await pg.exec(fs.readFileSync('supabase/migrations/' + file, 'utf8'))
      await pg.query("insert into cw.worker_keys(digest) values (sha256(convert_to($1,'UTF8')))", [
        env.CW_RPC_KEY,
      ])
      await pg.exec('set role anon')
      const set = (key: string) =>
        pg.query("select set_config('request.headers',$1,false)", [JSON.stringify({ 'x-cw-worker': key })])
      const call = async (action = 'ready', payload: object = {}) =>
        (await pg.query("select public.cw_worker($1,$2::jsonb,'{}') as reply", [action, JSON.stringify(payload)])).rows[0].reply
      await assert.rejects(pg.query('select * from cw.worker_keys'), /permission denied/)
      await assert.rejects(pg.query("select public.cw_dispatch('me','{}','{}')"), /permission denied/)
      assert.equal((await call()).error, 'unauthorized')
      await set('d'.repeat(64))
      assert.equal((await call('feed')).error, 'unauthorized')
      await set(env.CW_RPC_KEY!)
      assert.deepEqual((await call()).result, { accessMode: 'approval', fresh: false, admin: false })
      assert.equal((await call('me')).error, 'unauthorized')
      const observation = {
        bank: 'BOT', base: 'TWD',
        observedAt: new Date(Date.now() - 86400000).toISOString(),
        fetchedAt: new Date(Date.now() - 86390000).toISOString(),
        cashBuy: Object.fromEntries(catalogRates.map(({ code }) => [code, code === 'ZAR' ? null : '1.23456'])),
      }
      assert.equal((await call('observe_mirror', { ...observation, cashBuy: { USD: '1.23456' } })).error, 'invalid')
      assert.equal((await call('observe_mirror', observation)).result.ok, true)
      assert.equal((await call('observe_mirror', observation)).result.ok, true)
      assert.equal((await call('observe_mirror', { ...observation, cashBuy: { ...observation.cashBuy, USD: '2.00' } })).error, 'source_unavailable')
      assert.equal((await call('feed_status')).error, 'unauthorized')
      assert.equal((await call()).result.fresh, false)
      await assert.rejects(pg.query('select * from cw.rate_observations'), /permission denied/)
      await pg.exec('reset role')
      assert.equal(Number((await pg.query('select count(*) from cw.rate_observations')).rows[0].count), 1)
      assert.equal(Number((await pg.query('select count(*) from cw.batches')).rows[0].count), 0)
      await pg.exec('set role anon')
      await pg.exec('reset role;delete from cw.worker_keys;set role anon')
      assert.equal((await call()).error, 'unauthorized')
      await pg.exec('set role authenticated')
      await assert.rejects(call(), /permission denied/)
    } finally {
      await pg.close()
    }
  },
)

test('Merchant invitation mutation requires verified AAL2, validates cap and strips spoofed fields', async (t) => {
  const actor = crypto.randomUUID(), sid = crypto.randomUUID(), device = crypto.randomUUID()
  const claims = Buffer.from(JSON.stringify({ sub:actor, session_id:sid, aal:'aal2',role:'authenticated' })).toString('base64url')
  const req = (payload: object) => request('admin/invitations', { method:'POST', headers: {
    Authorization:'Bearer header.'+claims+'.sig','X-Device-Id':device,'Content-Type':'application/json'
  }, body:JSON.stringify(payload) })
  let calls = 0
  t.mock.method(globalThis,'fetch',async (url:string,opts:RequestInit) => {
    if (url.endsWith('/auth/v1/user')) return Response.json({id:actor,email:'admin@example.test',email_confirmed_at:'2026-01-01'})
    calls++
    const body = JSON.parse(String(opts.body))
    assert.equal(body.action,'merchant_invite_create')
    assert.equal(body.identity.mfa,true)
    assert.deepEqual(body.payload,{company:'測試店',contact:'聯絡人',email:'shop@example.test',limit:3})
    return Response.json({result:body.payload})
  })
  const invite = {company:'測試店',contact:'聯絡人',email:'SHOP@EXAMPLE.TEST',limit:3,approved:false,actor:'fake'}
  assert.equal((await worker.fetch(req({...invite,limit:101}),env)).status,400)
  assert.equal((await worker.fetch(req({...invite,email:'not-an-email'}),env)).status,400)
  assert.equal(calls,0)
  assert.equal((await worker.fetch(req(invite),env)).status,200)
  assert.equal(calls,1)
})
