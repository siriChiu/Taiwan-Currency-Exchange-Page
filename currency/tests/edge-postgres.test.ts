import test from 'node:test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
test(
  'Migration with isolated Auth fixture and service_role',
  { skip: !process.env.CW_PGLITE },
  async () => {
    const { PGlite } = await import(process.env.CW_PGLITE!)
    const pg = new PGlite()
    const id = (n: number) => '40000000-0000-4000-8000-00000000000' + n
    const user = {
      actor: id(1),
      sid: id(2),
      device: id(3),
      mode: 'manage',
      email: 'u@x.test',
      mfa: false,
    }
    const admin = {
      actor: id(4),
      sid: id(5),
      device: id(6),
      mode: 'manage',
      email: 'a@x.test',
      mfa: true,
    }
    const extra = { ...user, sid: id(7), device: id(8) }
    try {
      await pg.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid);
 insert into auth.users values('${user.actor}','${user.email}',now()),('${admin.actor}','${admin.email}',now());
 insert into auth.sessions values ('${user.sid}','${user.actor}'),('${admin.sid}','${admin.actor}'),('${extra.sid}','${user.actor}');`)
      await pg.exec(fs.readFileSync('supabase/migrations/202612220001_currency.sql', 'utf8'))
      // An installation from before company grants could have a valid opt-in
      // in both its live board and its history. Neither should survive the upgrade.
      await pg.exec(`insert into auth.users values ('${id(9)}','old@x.test',now());
        insert into cw.companies(uid,email,company,contact,pub,history)
        values ('${id(9)}','old@x.test','old','old',
          '{"id":4,"look":{"bankEmblem":true,"dark":true}}',
          '[{"id":3,"look":{"bankEmblem":true}},{"id":2,"look":{}}]');`)
      await pg.exec(fs.readFileSync('supabase/migrations/202612220002_emblem.sql', 'utf8'))
      const previous = (await pg.query('select * from cw.companies')).rows[0]
      assert.equal(previous.emblem_allowed, false)
      assert.equal(previous.pub.id, 5)
      assert.deepEqual(previous.pub.look, { bankEmblem: false, dark: true })
      assert.equal(previous.history[0].look.bankEmblem, false)
      assert.equal(previous.history[1].id, 2)
      await pg.exec(`delete from auth.users where id='${id(9)}'`)
      await pg.exec('set role authenticated')
      await assert.rejects(pg.query("select public.cw_dispatch('me','{}','{}')"), /permission denied/)
      await pg.exec('reset role; set role service_role')
      const call = async (a: string, p: object = {}, i: object = user) =>
        (
          await pg.query('select public.cw_dispatch($1,$2,$3) as data', [
            a,
            JSON.stringify(p),
            JSON.stringify(i),
          ])
        ).rows[0].data
      const pub = {
        rates: [
          { code: 'USD', base: '1234', mode: 'fixed', enabled: true, deduction: '1.20', precision: 2 },
        ],
        look: {},
      }
      assert.equal((await call('me')).error, 'not_registered')
      const reg = { company: 'c', contact: 'a', email: user.email, pub }
      assert.equal((await call('register', reg)).result.approved, false)
      assert.equal((await call('register', { ...reg, company: 'b' })).result.company, 'c')
      assert.equal((await call('trial')).error, 'not_approved')
      assert.equal((await call('review', { approved: true })).error, 'forbidden')
      await pg.exec(
        `reset role; insert into cw.platform_admins values ('${admin.actor}'); set role service_role`,
      )
      assert.equal((await call('list', {}, { ...admin, mfa: false })).error, 'mfa_required')
      assert.equal((await call('list', {}, admin)).result.length, 1)
      assert.equal(
        (await call('review', { email: user.email, approved: true, limit: 1 }, admin)).result.approved,
        true,
      )
      assert.equal((await call('me', {}, extra)).error, 'device_limit')
      const trial = (await call('trial')).result
      assert.equal(trial.plan.status, 'trial')
      assert.equal((await call('trial')).result.plan.end, trial.plan.end)
      assert.equal((await call('publish', { expectedId: 1, pub })).error, 'source_unavailable')
      const batch = {
        slot: Math.floor(Date.now() / 3600000),
        observedAt: new Date().toISOString(),
        rates: { USD: '32.00' },
      }
      assert.equal((await call('feed', batch, {})).result.ok, true)
      assert.equal((await call('feed', batch, {})).result.duplicate, true)
      assert.equal((await call('publish', { expectedId: 1, pub })).error, 'conflict')
      const me = await call('me')
      assert.equal(me.result.pub.id, 2)
      assert.equal(me.result.pub.rates[0].base, '32.00')
      assert.equal(
        (
          await call('publish', {
            expectedId: 2,
            pub: { rates: [{ ...pub.rates[0], deduction: '33' }] },
          })
        ).error,
        'invalid',
      )
      const published = await call('publish', { expectedId: 2, pub })
      assert.equal(published.result.history.length, 1)
      assert.equal(published.result.pub.rates[0].base, '32.00')
      // A paired screen occupies a slot across restarts. A browser cannot promote
      // an ordinary authenticated session to a display by choosing its header.
      const challenge = { codeHash: 'a'.repeat(64), secretHash: 'b'.repeat(64) }
      const next = { codeHash: 'c'.repeat(64), secretHash: 'd'.repeat(64) }
      const start = async (p: typeof challenge) => call('pair_start', p, {})
      const view = async ({ secretHash }: typeof challenge) => call('pair_view', { secretHash }, {})
      const claim = async ({ codeHash }: typeof challenge, replaceId?: string) =>
        call('pair_claim', { codeHash, name: 'front', replaceId })
      assert.ok((await start(challenge)).result.expiresAt > Date.now())
      assert.deepEqual((await view(challenge)).result, { status: 'pending' })
      assert.equal((await claim(challenge)).error, 'device_limit')
      assert.equal((await call('review', { email: user.email, limit: 2 }, admin)).result.limit, 2)
      // Direct-login claim with a transient session does not need two spare slots.
      assert.equal(
        (await call('pair_claim', { codeHash: challenge.codeHash, name: 'front' }, extra)).result.ok,
        true,
      )
      assert.equal((await claim(challenge)).error, 'expired')
      assert.equal((await call('me', {}, extra)).error, 'device_limit')
      assert.equal((await call('review', { email: user.email, limit: 1 }, admin)).error, 'device_limit')
      const ready = (await view(challenge)).result
      assert.equal(ready.status, 'ready')
      assert.deepEqual(Object.keys(ready).sort(), ['deviceId', 'pub', 'status'])
      assert.equal(ready.pub.rates[0].base, '30.80')
      assert.equal(ready.pub.rates[0].deduction, '0')
      assert.equal(JSON.stringify(ready).includes('32.00'), false)
      const opted = { ...pub, look: { bankEmblem: true, showTime: false } }
      const withAsset = { ...user, platformEmblem: true }
      const grant = async (emblemAllowed: boolean) =>
        (await call('review', { email: user.email, emblemAllowed }, admin)).result
      const send = (expectedId: number, identity: object = withAsset) =>
        call('publish', { expectedId, pub: opted, emblemAllowed: true }, identity)
      const screen = async () =>
        (await call('pair_view', { secretHash: challenge.secretHash }, { platformEmblem: true })).result
      assert.equal(me.result.emblemAllowed, false)
      assert.equal((await send(3)).error, 'emblem_disabled')
      assert.equal((await grant(true)).emblemAllowed, true)
      assert.equal((await send(3, user)).error, 'emblem_disabled')
      assert.equal((await send(3)).result.pub.look.bankEmblem, true)
      assert.equal((await screen()).pub.look.bankEmblem, true)
      assert.equal((await screen()).pub.look.showTime, false)
      assert.equal((await view(challenge)).result.pub.look.bankEmblem, false)
      assert.equal((await call('me')).result.pub.look.bankEmblem, false)
      assert.equal((await send(4)).result.history[0].look.bankEmblem, true)
      assert.equal((await grant(false)).emblemAllowed, false)
      assert.equal((await screen()).pub.look.bankEmblem, false)
      assert.equal((await send(6)).error, 'emblem_disabled')
      await grant(true)
      const restored = (await call('me', {}, withAsset)).result
      assert.equal(restored.pub.look.bankEmblem, false)
      assert.equal(restored.pub.id, 6)
      assert.ok(restored.history.every((p: typeof opted) => p.look.bankEmblem === false))
      assert.equal((await send(5)).error, 'conflict')
      const devices = (await call('me', {}, { ...user, mode: 'display' })).result.devices
      assert.equal(devices.find((d: { id: string }) => d.id === user.device).type, 'manage')
      assert.equal(devices.find((d: { id: string }) => d.id === ready.deviceId).type, 'display')
      assert.equal((await call('pair_revoke', { id: user.device })).error, 'expired')
      await start(next)
      assert.equal((await claim(next, user.device)).error, 'expired')
      assert.equal((await claim(next)).error, 'device_limit')
      assert.equal((await view(challenge)).result.status, 'ready')
      assert.equal((await claim(next, ready.deviceId)).result.ok, true)
      assert.equal((await view(challenge)).error, 'expired')
      const newId = (await view(next)).result.deviceId
      assert.notEqual(newId, ready.deviceId)
      await call('review', { email: user.email, approved: false }, admin)
      assert.deepEqual((await view(next)).result, { status: 'stopped' })
      await call('review', { email: user.email, approved: true }, admin)
      await pg.exec(
        "reset role; update cw.companies set trial=now()-interval '8 days'; set role service_role",
      )
      assert.deepEqual((await view(next)).result, { status: 'stopped' })
      assert.equal((await call('trial')).error, 'expired')
      await pg.exec(
        "reset role; update cw.companies set trial=now(); update cw.batches set observed=now()-interval '3 hours'; set role service_role",
      )
      assert.deepEqual((await view(next)).result, { status: 'stopped' })
      await pg.exec(
        `reset role; update cw.batches set observed=now(),slot=slot+1,rates='{"USD":"32.50"}'; set role service_role`,
      )
      assert.equal((await view(next)).result.pub.rates[0].base, '31.30')
      assert.equal((await call('pair_revoke', { id: newId })).result.ok, true)
      assert.equal((await view(next)).error, 'expired')
      await start(challenge)
      await pg.exec(
        "reset role; update cw.pairs set expires=now()-interval '1 minute'; set role service_role",
      )
      assert.equal((await view(challenge)).error, 'expired')
      assert.equal((await claim(challenge)).error, 'expired')
      assert.equal((await call('logout')).result.ok, true)
      assert.equal((await call('me', {}, extra)).result.devices[0].id, extra.device)
      await pg.exec(
        "reset role; update cw.batches set observed=now()-interval '3 hours'; set role service_role",
      )
      assert.equal((await call('me', {}, extra)).result.pub.rates[0].base, '')
    } finally {
      await pg.close()
    }
  },
)
