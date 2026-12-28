import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { type Env } from '../worker/index.ts'
import { feed, publication, registration, review } from '../worker/validation.ts'
import { demoStore } from '../src/rates.ts'

test('Appearance defaults, custom backgrounds and separately administered emblem access', () => {
  const s = demoStore()
  const look = { ...s.pub.look, showTitle: undefined, showTime: undefined, showCredit: undefined, background: undefined }
  const serialize = (extra: object) =>
    publication({ pub: { ...s.pub, look: { ...look, ...extra } }, expectedId: 1 }).pub.look
  assert.equal(serialize({}).showTitle, true)
  assert.equal(serialize({}).showTime, true)
  assert.equal(serialize({}).showCredit, true)
  assert.equal(serialize({}).background, 'theme')
  for (const background of ['theme', 'solid', 'none']) {
    const patch = { showTime: false, showTitle: false, showCredit: false, color: '#Adc09F', background }
    assert.deepEqual(serialize(patch), { ...serialize({}), ...patch })
  }
  for (const invalid of [
    { color: '#FFF' },
    { color: 'red' },
    { background: 'url' },
    { showTime: 'false' },
    { showTitle: null },
    { showCredit: 'false' },
    { showCredit: null },
  ])
    assert.throws(() => serialize(invalid))
  assert.equal(review({ emblemAllowed: true }, s.email).emblemAllowed, true)
  assert.equal(review({ emblemAllowed: false }, s.email).emblemAllowed, false)
  assert.throws(() => review({ emblemAllowed: 'false' }, s.email))
  assert.equal('emblemAllowed' in registration({ ...s, emblemAllowed: true }, s.email), false)
})

test('Profile and publication are rebuilt without caller permissions, prices or clock', () => {
  const s = demoStore()
  const reg = registration(s, s.email)
  assert.equal('approved' in reg, false)
  assert.ok(reg.pub.rates.every((r) => r.base === '' && r.deduction === '0'))
  assert.throws(() => registration(s, 'wrong@example.com'))
  const envelope = { pub: s.pub, expectedId: s.pub.id }
  const accepted = publication(envelope)
  assert.equal('at' in accepted.pub, false)
  assert.equal(accepted.pub.rates[0].base, '')
  assert.throws(() => review({ limit: 0 }, s.email))
  assert.throws(() => review({ approved: 'true' }, s.email))
  s.pub.look.bankEmblem = true
  assert.throws(() => publication(envelope))
  assert.equal(publication(envelope, true).pub.look.bankEmblem, true)
  s.pub.look.bankEmblem = false
  s.pub.look.logo = 'https://example.com/merch.png'
  assert.throws(() => publication(envelope))
  s.pub.look.logo = ''
  s.pub.rates = structuredClone(s.pub.rates)
  Object.assign(s.pub.rates[1], { mode: 'percent', deduction: '100' })
  assert.throws(() => publication(envelope))
  Object.assign(s.pub.rates[1], { deduction: '3.75', code: 'USD' })
  assert.throws(() => publication(envelope))
})

test('Feed requires a complete fresh cash-buy snapshot and handles explicit gaps', () => {
  const now = Date.now()
  const cashBuy = Object.fromEntries(demoStore().pub.rates.map((r) => [r.code, r.base || null]))
  const input = { bank: 'BOT', base: 'TWD', observedAt: new Date(now).toISOString(), cashBuy }
  assert.equal(feed(input, now).rates.USD, '32.00')
  assert.equal(feed(input, now).rates.SEK, undefined)
  assert.throws(() => feed(input, now + 7200000))
  assert.throws(() => feed({ ...input, base: 'EUR' }, now))
  assert.throws(() => feed({ ...input, cashBuy: { USD: '32.00' } }, now))
  assert.throws(() => feed({ ...input, cashBuy: { ...cashBuy, USD: 32 } }, now))
  assert.throws(() => feed({ ...input, cashBuy: { ...cashBuy, USD: '0' } }, now))
})

test('Worker checks the bearer, session, origin and MFA before forwarding to RPC', async (t) => {
  const actor = crypto.randomUUID(),
    device = crypto.randomUUID(),
    sid = crypto.randomUUID()
  const token =
    'eyJ0IjoxfQ.' +
    Buffer.from(
      JSON.stringify({ sub: actor, session_id: sid, aal: 'aal1', role: 'authenticated' }),
    ).toString('base64url') +
    '.test'
  const env = {
    SUPABASE_URL: 'https://db.test',
    SUPABASE_ANON_KEY: 'public',
    SUPABASE_SERVICE_ROLE_KEY: 'private',
  } as Env
  const req = (path: string, headers: Record<string, string> = {}) =>
    worker.fetch(
      new Request('https://edge.test/api/' + path, {
        headers: { Authorization: 'Bearer ' + token, 'x-device-id': device, ...headers },
      }),
      env,
    )
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    if (url.endsWith('/auth/v1/user')) {
      assert.equal(new Headers(opts.headers).get('apikey'), 'public')
      return Response.json({ id: actor, email: 'user@example.com', email_confirmed_at: '2026-01-01' })
    }
    assert.equal(url, 'https://db.test/rest/v1/rpc/cw_dispatch')
    assert.equal(new Headers(opts.headers).get('apikey'), 'private')
    assert.equal(JSON.parse(String(opts.body)).identity.sid, sid)
    calls++
    return Response.json({ result: { approved: true }, fresh: true })
  })
  assert.equal((await req('me', { Authorization: '' })).status, 401)
  assert.equal((await req('me', { Origin: 'https://other.test' })).status, 403)
  assert.equal((await req('admin/companies')).status, 403)
  assert.equal(calls, 0)
  const response = await req('me')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('X-Source-Fresh'), '1')
  assert.deepEqual(await response.json(), { approved: true })
  assert.equal(calls, 1)
})

test('Pairing uses separate code and secret hashes, explicit limits and management authorization', async (t) => {
  const sent: { action: string; payload: Record<string, string>; identity: Record<string, string> }[] =
    []
  const allowed = { limit: async () => ({ success: true }) }
  const env = {
    SUPABASE_URL: 'https://db.test',
    SUPABASE_ANON_KEY: 'public',
    SUPABASE_SERVICE_ROLE_KEY: 'private',
    PAIR_REQUESTS: allowed,
    PAIR_READS: allowed,
    ASSETS: {
      fetch: async () => new Response(),
      connect: () => {
        throw Error()
      },
    },
  } as Env
  const actor = crypto.randomUUID(),
    sid = crypto.randomUUID(),
    device = crypto.randomUUID()
  const jwt =
    'header.' +
    Buffer.from(JSON.stringify({ sub: actor, session_id: sid, role: 'authenticated' })).toString(
      'base64url',
    ) +
    '.sig'
  const req = (path: string, body: object, auth = false) =>
    worker.fetch(
      new Request('https://edge.test/api/pair/' + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(auth
            ? { Authorization: 'Bearer ' + jwt, 'X-Device-Id': device, 'X-Device-Type': 'display' }
            : {}),
        },
        body: JSON.stringify(body),
      }),
      env,
    )
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url.endsWith('/auth/v1/user'))
      return Response.json({ id: actor, email: 'user@example.com', email_confirmed_at: '2026-01-01' })
    const rpc = JSON.parse(String(options.body))
    sent.push(rpc)
    if (rpc.action === 'pair_start') return Response.json({ result: { expiresAt: Date.now() + 300000 } })
    if (rpc.action === 'pair_view')
      return rpc.payload.secretHash === sent[0].payload.secretHash
        ? Response.json({ result: { status: 'pending' } })
        : Response.json({ error: 'expired' })
    return Response.json({ result: { ok: true } })
  })
  const start = await req('start', {})
  const { code, secret, expiresAt } = (await start.json()) as {
    code: string
    secret: string
    expiresAt: number
  }
  assert.match(code, /^[2-9A-HJ-NP-Z]{12}$/)
  assert.match(secret, /^[a-f0-9]{64}$/)
  assert.ok(expiresAt > Date.now())
  assert.equal(sent[0].action, 'pair_start')
  assert.deepEqual(sent[0].identity, {})
  assert.equal((await req('view', { secret: code })).status, 401)
  assert.deepEqual(await (await req('view', { secret })).json(), { status: 'pending' })
  assert.equal((await req('view', { secret: '0'.repeat(64) })).status, 410)
  assert.equal((await req('claim', { code, name: 'office' })).status, 401)
  assert.equal((await req('claim', { code, name: 'office' }, true)).status, 200)
  assert.equal(sent[3].payload.codeHash, sent[0].payload.codeHash)
  assert.equal(sent[3].identity.mode, 'manage')
  assert.equal(JSON.stringify(sent).includes(secret), false)
  assert.equal(JSON.stringify(sent).includes(code), false)
  assert.equal((await req('revoke', { id: crypto.randomUUID() }, true)).status, 200)
  env.PAIR_REQUESTS = { limit: async () => ({ success: false }) }
  assert.equal((await req('start', {})).status, 429)
  assert.equal((await req('claim', { code, name: 'office' }, true)).status, 429)
  assert.equal(sent.length, 5)
})
