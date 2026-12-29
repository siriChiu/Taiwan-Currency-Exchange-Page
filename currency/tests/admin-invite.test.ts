import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { registration } from '../worker/validation'

test('Admin invitation requires a verified matching session, is single-use, and requires MFA for data', async () => {
  const pg = new PGlite()
  const admin = crypto.randomUUID(), stranger = crypto.randomUUID(), adminSid = crypto.randomUUID(), strangerSid = crypto.randomUUID()
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create table auth.sessions(id uuid primary key,user_id uuid);`)
    for (const file of fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort())
      await pg.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'))
    await pg.query("insert into auth.users values ($1,'admin@example.test',null),($2,'other@example.test',now())",[admin,stranger])
    await pg.query("insert into auth.sessions values ($1,$2),($3,$4)",[adminSid,admin,strangerSid,stranger])
    await pg.exec("insert into cw.platform_admin_invites(email) values ('admin@example.test')")
    const credential='a'.repeat(64)
    await pg.query("insert into cw.worker_keys(digest) values(sha256(convert_to($1,'UTF8')))",[credential])
    await pg.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-cw-worker':credential})])
    const identity = { actor: admin, sid: adminSid, device: crypto.randomUUID(), email: 'admin@example.test', mfa: false }
    const call = async (action: string, id: typeof identity & { emailOtpAt?: number }, payload: object = {}) =>
      (await pg.query<{reply: {error?: string, result?: any}}>("select public.cw_worker($1,$2::jsonb,$3::jsonb) as reply", [action, JSON.stringify(payload), JSON.stringify(id)])).rows[0].reply
    assert.equal((await call('admin_check',identity)).error,'unauthorized')
    assert.equal((await call('admin_check',{...identity,actor:stranger,sid:strangerSid})).error,'unauthorized')
    assert.equal((await call('admin_check',{...identity,actor:stranger,sid:strangerSid,email:'other@example.test'})).error,'forbidden')
    await pg.query('update auth.users set email_confirmed_at=now() where id=$1',[admin])
    const form = registration({ email: identity.email, company: '雙角色店', contact: '負責人' }, identity.email)
    // Registering a company must not consume an admin invitation, elevate a
    // merchant, or let a client decide its own approval status.
    const store = (await call('register', identity, { ...form, approved: true, hasAdmin: true })).result
    assert.equal(store.approved, false)
    assert.ok(!store.hasAdmin)
    assert.equal((await call('admin_permissions', { ...identity, mfa: true })).error, 'forbidden')
    assert.equal((await pg.query('select * from cw.platform_admin_invites where claimed_at is null')).rows.length,1)
    assert.equal((await call('admin_check', identity)).error, 'invite_verification_required')
    const verified = { ...identity, emailOtpAt: Math.floor(Date.now() / 1000) }
    assert.deepEqual((await call('admin_check',verified)).result,{allowed:true,hasMerchant:true})
    assert.deepEqual((await call('admin_check',identity)).result,{allowed:true,hasMerchant:true})
    assert.equal((await pg.query('select * from cw.platform_admin_invites where claimed_at is null')).rows.length,0)
    assert.equal((await call('list',identity)).error,'mfa_required')
    assert.ok(Array.isArray((await call('list',{...identity,mfa:true})).result))
    const sameStore = (await call('register', identity, form)).result
    assert.equal(sameStore.company, form.company)
    assert.equal(sameStore.approved, false)
    assert.equal((await call('me', identity)).result.hasAdmin, true)
    await pg.exec('set role anon')
    await assert.rejects(pg.query('select * from cw.platform_admin_invites'),/permission denied/)
  } finally { await pg.close() }
})
