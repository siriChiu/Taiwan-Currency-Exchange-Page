import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { registration, merchantInvitation } from '../worker/validation'

test('Only MFA admins may pre-approve merchants; verified matching email claims once', async () => {
  const pg = new PGlite()
  const actor = (email: string, mfa = false) => ({ actor: crypto.randomUUID(), sid: crypto.randomUUID(), device: crypto.randomUUID(), email, mfa })
  const admin = actor('admin@example.test', true)
  const merchant = actor('shop@example.test')
  const other = actor('other@example.test')
  const ordinary = actor('ordinary@example.test')
  try {
    await pg.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz); create table auth.sessions(id uuid primary key,user_id uuid);')
    for (const file of fs.readdirSync('supabase/migrations').filter(f => f.endsWith('.sql')).sort())
      await pg.exec(fs.readFileSync('supabase/migrations/' + file, 'utf8'))
    for (const u of [admin, merchant, other, ordinary]) {
      await pg.query('insert into auth.users values ($1,$2,$3)', [u.actor, u.email, u === merchant ? null : new Date().toISOString()])
      await pg.query('insert into auth.sessions values ($1,$2)', [u.sid,u.actor])
    }
    await pg.query('insert into cw.platform_admins values ($1)', [admin.actor])
    await pg.exec("insert into cw.platform_admin_invites(email) values ('admin-invite@example.test')")
    const credential = 'a'.repeat(64)
    await pg.query("insert into cw.worker_keys(digest) values(sha256(convert_to($1,'UTF8')))", [credential])
    await pg.query("select set_config('request.headers',$1,false)", [JSON.stringify({'x-cw-worker':credential})])
    const call = async (action: string, identity: typeof admin, payload: object = {}) =>
      (await pg.query<{ reply: {error?: string; result?: any} }>('select public.cw_worker($1,$2::jsonb,$3::jsonb) as reply', [action, JSON.stringify(payload), JSON.stringify(identity)])).rows[0].reply
    const invite = merchantInvitation({ company:'銀樓測試', contact:'王小姐', email:'SHOP@EXAMPLE.TEST', limit:7 })
    assert.equal((await call('merchant_invite_create', {...admin,mfa:false},invite)).error,'mfa_required')
    assert.equal((await call('merchant_invite_create', {...other,mfa:true},invite)).error,'forbidden')
    assert.equal((await call('merchant_invite_create', {...admin,sid:crypto.randomUUID()},invite)).error,'unauthorized')
    const alsoAdmin = { ...invite, email: 'admin-invite@example.test' }
    assert.deepEqual((await call('merchant_invite_create', admin, alsoAdmin)).result, alsoAdmin)
    assert.equal((await call('merchant_invite_cancel', admin, { email: alsoAdmin.email })).result.ok, true)
    assert.equal((await pg.query('select * from cw.platform_admin_invites where claimed_at is null')).rows.length, 1)
    assert.equal((await call('merchant_invite_create',admin,{...invite,limit:0})).error,'invalid')
    assert.deepEqual((await call('merchant_invite_create',admin,invite)).result,invite)
    assert.deepEqual((await call('merchant_invites_list',admin)).result,[invite])
    assert.equal((await call('merchant_invite_create',admin,invite)).error,'conflict')
    const fake = registration({company:'假公司',contact:'不同聯絡人',email:merchant.email},merchant.email)
    assert.equal((await call('register_invited',merchant,fake)).error,'unauthorized')
    assert.equal((await call('register_invited',{...other,email:merchant.email},fake)).error,'unauthorized')
    assert.equal((await call('register_invited',other,fake)).error,'not_invited')
    await pg.query('update auth.users set email_confirmed_at=now() where id=$1',[merchant.actor])
    const claimed = (await call('register_invited',merchant,{...fake,limit:99,approved:false})).result
    assert.equal(claimed.company,invite.company)
    assert.equal(claimed.contact,invite.contact)
    assert.equal(claimed.pub.look.shop,invite.company)
    assert.equal(claimed.limit,7)
    assert.equal(claimed.approved,true)
    assert.deepEqual((await call('merchant_invites_list',admin)).result,[])
    assert.equal((await call('register_invited',merchant,fake)).result.limit,7)
    assert.equal((await call('merchant_invite_create',admin,invite)).error,'conflict')
    const cancelled = {...invite,email:ordinary.email}
    assert.deepEqual((await call('merchant_invite_create',admin,cancelled)).result,cancelled)
    assert.equal((await call('merchant_invite_cancel',admin,{email:ordinary.email})).result.ok,true)
    assert.equal((await call('register_invited',ordinary,fake)).error,'not_invited')
    const normal = registration({company:'一般註冊',contact:'聯絡人',email:ordinary.email},ordinary.email)
    const unapproved = (await call('register',ordinary,normal)).result
    assert.equal(unapproved.approved,false)
    assert.equal(unapproved.limit,5)
    await pg.exec('set role anon')
    await assert.rejects(pg.query('select * from cw.merchant_invites'),/permission denied/)
  } finally { await pg.close() }
})
