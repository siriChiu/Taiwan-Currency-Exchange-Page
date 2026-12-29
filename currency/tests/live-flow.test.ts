import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { catalogRates, quote } from '../src/rates.ts'
import type { Publication, Store } from '../src/types.ts'
import worker, { type Env } from '../worker/index.ts'

test(
  'Worker + Postgres: register, approve with MFA, save, pair, reprice and revoke without billing',
  async (t) => {
    const { PGlite } = await import(process.env.CW_PGLITE || '@electric-sql/pglite')
    const pg = new PGlite()
    t.after(() => pg.close())
    const account = (email: string) => ({
      id: crypto.randomUUID(),
      sid: crypto.randomUUID(),
      device: crypto.randomUUID(),
      email,
    })
    const shop = account('owner+test@example.test')
    const admin = account('admin@example.test')
    const tokens = new Map<string, typeof shop>()
    function session(user: typeof shop, aal: 'aal1' | 'aal2') {
      const claims = { sub: user.id, session_id: user.sid, role: 'authenticated', aal }
      const bearer = 'Bearer test.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig'
      tokens.set(bearer, user)
      return { Authorization: bearer, 'X-Device-Id': user.device }
    }
    const merchant = session(shop, 'aal1')
    const enrolling = session(admin, 'aal1')
    const reviewer = session(admin, 'aal2')
    const tv = {}

    await pg.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create table auth.sessions(id uuid primary key,user_id uuid);
    `)
    for (const user of [shop, admin]) {
      await pg.query('insert into auth.users values ($1, $2, now())', [user.id, user.email])
      await pg.query('insert into auth.sessions values ($1, $2)', [user.sid, user.id])
    }
    const migrations = 'supabase/migrations/'
    for (const file of fs
      .readdirSync(migrations)
      .filter((f) => f.endsWith('.sql'))
      .sort())
      await pg.exec(fs.readFileSync(migrations + file, 'utf8'))
    await pg.query('insert into cw.platform_admins(uid) values ($1)', [admin.id])
    const quota = { limit: async () => ({ success: true }) }
    const unexpectedAsset = (): never => {
      throw new Error('An API request reached static asset handling')
    }
    const env: Env = {
      ASSETS: { fetch: unexpectedAsset, connect: unexpectedAsset },
      SUPABASE_URL: 'https://db.test',
      SUPABASE_ANON_KEY: 'sb_publishable_fixture_public',
      CW_RPC_KEY: 'b'.repeat(64),
      RATES_URL: 'https://feed.test/cash-buy',
      RATES_TOKEN: 'fixture-feed',
      PAIR_READS: quota,
      PAIR_REQUESTS: quota,
    }
    await pg.query("insert into cw.worker_keys(digest) values (sha256(convert_to($1,'UTF8')))", [
      env.CW_RPC_KEY,
    ])
    await pg.exec('set role anon')
    const untrusted = await pg.query("select public.cw_worker('feed_tick','{}','{}') as body")
    assert.deepEqual(untrusted.rows[0].body, { error: 'unauthorized' })
    await assert.rejects(pg.query('select * from cw.feed_recovery'), /permission denied/)
    const cashBuy = Object.fromEntries(catalogRates.map((r) => [r.code, r.base || null]))
    let pulls = 0
    let unavailable = false
    // Keep every request local. The Data API fixture forwards the actual headers
    // to the PostgreSQL permission check as anon, never with service_role.
    t.mock.method(globalThis, 'fetch', async (url: string | URL, init: RequestInit) => {
      const request = new Request(url, init)
      const bearer = request.headers.get('authorization')
      const key = request.headers.get('apikey')
      const denied = () => Response.json({ error: 'unauthorized' }, { status: 401 })
      if (request.url === env.RATES_URL && request.method === 'GET') {
        if (bearer !== 'Bearer fixture-feed' || key || request.headers.has('x-cw-worker')) return denied()
        pulls++
        if (unavailable) return new Response(null, { status: 503 })
        return Response.json({ bank: 'BOT', base: 'TWD', observedAt: new Date().toISOString(), cashBuy })
      }
      if (request.url === env.SUPABASE_URL + '/auth/v1/user' && request.method === 'GET') {
        const user = tokens.get(bearer ?? '')
        if (!user || key !== env.SUPABASE_ANON_KEY || request.headers.has('x-cw-worker')) return denied()
        return Response.json({
          id: user.id,
          email: user.email,
          email_confirmed_at: new Date().toISOString(),
        })
      }
      assert.equal(request.url, env.SUPABASE_URL + '/rest/v1/rpc/cw_worker')
      assert.equal(request.method, 'POST')
      if (key !== env.SUPABASE_ANON_KEY || bearer) return denied()
      const { action, payload, identity } = (await request.json()) as {
        action: string
        payload: object
        identity: object
      }
      await pg.query("select set_config('request.headers', $1, false)", [
        JSON.stringify(Object.fromEntries(request.headers)),
      ])
      const reply = await pg.query('select public.cw_worker($1,$2,$3) as body', [
        action,
        JSON.stringify(payload),
        JSON.stringify(identity),
      ])
      return Response.json(reply.rows[0].body)
    })

    const api = async <T = unknown>(
      headers: Record<string, string>,
      method: string,
      path: string,
      body?: object,
      status = 200,
    ) => {
      const request = new Request('https://currency.test/api/' + path, {
        method,
        headers: { Origin: 'https://currency.test', 'Content-Type': 'application/json', ...headers },
        body: body && JSON.stringify(body),
      })
      const background: Promise<unknown>[] = []
      const response = await worker.fetch(request, env, { waitUntil: task => { background.push(task) } })
      const result = (await response.json()) as T
      await Promise.all(background)
      assert.equal(response.status, status, method + ' ' + path)
      assert.match(response.headers.get('Cache-Control') ?? '', /no-store/)
      return result
    }
    const tick = () =>
      worker.scheduled(
        { scheduledTime: Date.now(), cron: '*/5 * * * *', noRetry() {} } as ScheduledController,
        env,
      )
    const reviewPath = 'admin/companies/' + encodeURIComponent(shop.email)
    const approval = { approved: true, limit: 2 }
    const pending = await api<Store>(merchant, 'POST', 'register', {
      company: '雲端銀樓',
      contact: '測試',
      email: shop.email,
      approved: true,
    })
    assert.equal(pending.approved, false)
    assert.equal(pending.accessMode, 'approval')
    await api(merchant, 'GET', 'me')
    const unbound = await api<{ secret: string }>(tv, 'POST', 'pair/start', {})
    assert.deepEqual(await api(tv, 'POST', 'pair/view', { secret: unbound.secret }), { status: 'pending' })
    assert.equal(pulls, 0, 'unapproved accounts and unbound screens cannot initiate a pull')
    await api(merchant, 'GET', 'admin/access', undefined, 403)
    assert.deepEqual(await api(merchant, 'GET', 'admin/permissions', undefined, 403), { error: 'forbidden' })
    assert.deepEqual(await api(enrolling, 'GET', 'me', undefined, 403), { error: 'forbidden' })
    assert.deepEqual(await api(enrolling, 'GET', 'admin/permissions', undefined, 403), { error: 'mfa_required' })
    assert.deepEqual(await api(reviewer, 'GET', 'admin/permissions'), { role: 'admin', email: admin.email })
    assert.deepEqual(await api(enrolling, 'GET', 'admin/access'), { allowed: true })
    await api(enrolling, 'PATCH', reviewPath, approval, 403)
    const companies = await api<Store[]>(reviewer, 'GET', 'admin/companies')
    assert.equal(companies.length, 1)
    assert.equal(companies[0].approved, false)
    assert.equal((await api<Store>(reviewer, 'PATCH', reviewPath, approval)).approved, true)

    await api(enrolling, 'POST', 'admin/feed', {}, 403)
    await api(merchant, 'GET', 'admin/feed', undefined, 403)
    assert.deepEqual(await api(reviewer, 'GET', 'admin/feed'), {
      observedAt: null,
      current: false,
      fresh: false,
      count: 0,
    })
    const pulled = await api<{ current: boolean; fresh: boolean; count: number }>(
      reviewer,
      'POST',
      'admin/feed',
      {},
    )
    assert.equal(pulled.current, true)
    assert.equal(pulled.fresh, true)
    assert.equal(pulled.count, 17)
    assert.deepEqual(await api(reviewer, 'POST', 'admin/feed', {}), pulled)
    await tick()
    const current = await api<Store>(merchant, 'GET', 'me')
    assert.equal(pulls, 1, 'manual and scheduled retries and reads skip an already filled slot')
    const usd = (pub: Publication) => pub.rates.find((r) => r.code === 'USD')!
    assert.equal(usd(current.pub).base, '32.00')
    const save = (pub: Publication, status = 200) =>
      api<Store>(merchant, 'PUT', 'publication', { expectedId: pub.id, pub }, status)
    Object.assign(usd(current.pub), { base: '99.99', mode: 'fixed', deduction: '1.20' })
    const first = await save(current.pub)
    assert.equal(quote(usd(first.pub)), '30.80')
    await save(current.pub, 409)

    const { code, secret } = await api<{ code: string; secret: string }>(tv, 'POST', 'pair/start', {})
    type Screen = { status: string; deviceId: string; pub: Publication }
    const view = (status = 200) => api<Screen>(tv, 'POST', 'pair/view', { secret }, status)
    assert.deepEqual(await view(), { status: 'pending' })
    await api(merchant, 'POST', 'pair/claim', { code, name: '櫥窗' })
    const screen = await view()
    assert.equal(screen.status, 'ready')
    assert.deepEqual(Object.keys(screen).sort(), ['deviceId', 'pub', 'status'])
    assert.equal(usd(screen.pub).base, '30.80')
    assert.equal(usd(screen.pub).deduction, '0')
    assert.ok(screen.pub.rates.every((r) => r.enabled))
    assert.ok(!JSON.stringify(screen).includes(shop.email))

    Object.assign(usd(first.pub), { mode: 'percent', deduction: '3' })
    const changed = await save(first.pub)
    assert.equal(usd((await view()).pub).base, '31.04')
    // Move the fixture's previous batch back one slot, then invoke the actual
    // scheduler again. No shared database clock or production code is changed.
    await pg.exec(`
      reset role;
      update cw.batches set slot=slot-1, observed=observed-interval '1 hour';
      update cw.companies set source_slot=source_slot-1;
      set role anon;
    `)
    cashBuy.USD = '32.50'
    await tick()
    const repriced = await view()
    assert.equal(repriced.deviceId, screen.deviceId)
    assert.equal(usd(repriced.pub).base, '31.53')
    const synced = await api<Store>(merchant, 'GET', 'me')
    assert.equal(quote(usd(synced.pub)), '31.53')
    assert.equal(synced.history.length, changed.history.length)
    const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII='
    await api(enrolling,'PUT','admin/banner',{image,authorized:true},403)
    const banner = await api<{version:string}>(reviewer,'PUT','admin/banner',{image,authorized:true})
    assert.equal((await api<Store>(merchant,'GET','me')).pub.bannerVersion,undefined)
    await api(reviewer,'PATCH',reviewPath,{emblemAllowed:true})
    const granted = await api<Store>(merchant,'GET','me')
    assert.equal(granted.pub.bannerVersion,banner.version)
    const updated = await api<Store>(merchant,'PATCH','appearance',{
      expectedId:granted.pub.id,look:{...granted.pub.look,bankEmblem:true}
    })
    assert.equal(updated.pub.look.bankEmblem,true)
    const withBanner = await view()
    assert.equal(withBanner.pub.bannerVersion,banner.version)
    assert.equal(withBanner.pub.look.bankEmblem,true)
    assert.equal(usd(withBanner.pub).base,'31.53')
    const asset = await worker.fetch(new Request('https://currency.test/api/banner/'+banner.version),env)
    assert.equal(asset.status,200)
    assert.equal(asset.headers.get('Content-Type'),'image/png')
    assert.equal(Buffer.from(await asset.arrayBuffer()).toString('base64'),image)
    await api(reviewer,'PATCH',reviewPath,{emblemAllowed:false})
    assert.equal((await view()).pub.look.bankEmblem,false)
    assert.equal((await view()).pub.bannerVersion,undefined)
    await api(reviewer,'DELETE','admin/banner')
    assert.equal((await worker.fetch(new Request('https://currency.test/api/banner/'+banner.version),env)).status,404)

    // Keep the previous real batch but simulate a missed run and expired quotes.
    // Advance only fixture timestamps so no real timer or external service is needed.
    const expireBatch = () => pg.exec(`
      reset role;
      delete from cw.batches where slot < (select max(slot) from cw.batches);
      update cw.batches set slot=slot-3, observed=observed-interval '3 hours';
      update cw.companies set source_slot=source_slot-3;
      update cw.feed_recovery set attempted_at=now()-interval '6 minutes';
      set role anon;
    `)
    await expireBatch()
    const initialPulls = pulls
    unavailable = true
    await assert.rejects(tick(), /source_unavailable/)
    unavailable = false
    await tick()
    assert.deepEqual(await view(), { status: 'stopped' })
    assert.equal(usd((await api<Store>(merchant, 'GET', 'me')).pub).base, '')
    assert.equal(pulls, initialPulls + 1, 'cron, screen and merchant share the failed attempt cooldown')

    await pg.exec(`
      reset role;
      update cw.feed_recovery set attempted_at=now()-interval '6 minutes';
      set role anon;
    `)
    cashBuy.USD = '33.00'
    const stale = await api<Store>(merchant, 'GET', 'me')
    assert.equal(usd(stale.pub).base, '', 'the first read cannot show stale numbers during recovery')
    const recovered = await api<Store>(merchant, 'GET', 'me')
    assert.equal(usd(recovered.pub).base, '33.00')
    assert.equal(quote(usd(recovered.pub)), '32.01')
    assert.equal(recovered.history.length, updated.history.length)
    assert.equal(pulls, initialPulls + 2, 'the approved reader repairs a missed slot only once')

    await expireBatch()
    cashBuy.USD = '34.00'
    assert.deepEqual(await view(), { status: 'stopped' })
    const resumed = await view()
    assert.equal(resumed.status, 'ready')
    assert.equal(resumed.deviceId, screen.deviceId)
    assert.equal(usd(resumed.pub).base, '32.98')
    await tick()
    assert.equal(pulls, initialPulls + 3, 'a bound screen can recover even without an open merchant tab')
    await api(merchant, 'POST', 'pair/revoke', { id: screen.deviceId })
    assert.deepEqual(await view(410), { error: 'expired' })
  },
)
