import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { adminMember, registration } from '../worker/validation'

test('Admin role validation rejects invalid roles, status, email and spoofed actor', () => {
  assert.deepEqual(adminMember({email:' A@EXAMPLE.TEST ',role:'admin',actor:'fake'},'invite'), {email:'a@example.test',role:'admin'})
  assert.throws(()=>adminMember({email:'a@example.test',role:'owner'},'invite'))
  assert.throws(()=>adminMember({email:'a@example.test',role:'admin'},'role'))
  assert.throws(()=>adminMember({email:'a@example.test',status:'active',expectedRole:'root'},'remove'))
})

test('Admin membership and role changes are verified, MFA-protected, atomic and non-escalating', async () => {
  const pg = new PGlite()
  const person = (name: string) => ({ actor:crypto.randomUUID(), sid:crypto.randomUUID(), device:crypto.randomUUID(), email:name+'@example.test', mfa:true })
  const owner=person('owner'), manager=person('manager'), viewer=person('viewer'), spare=person('spare'), merchant=person('merchant')
  const credential='a'.repeat(64)
  try {
    await pg.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz); create table auth.sessions(id uuid primary key,user_id uuid);')
    const migrations=fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort()
    const roleMigration = migrations.findIndex(file => file.endsWith('_admin_roles.sql'))
    assert.ok(roleMigration >= 0)
    for (const file of migrations.slice(0, roleMigration)) await pg.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'))
    for (const u of [owner,manager,viewer,spare,merchant]) {
      await pg.query('insert into auth.users values($1,$2,now())',[u.actor,u.email])
      await pg.query('insert into auth.sessions values($1,$2)',[u.sid,u.actor])
    }
    await pg.query('insert into cw.platform_admins values($1)',[owner.actor])
    for (const file of migrations.slice(roleMigration)) await pg.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'))
    await pg.query("insert into cw.worker_keys(digest) values(sha256(convert_to($1,'UTF8')))",[credential])
    await pg.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-cw-worker':credential})])
    const call=async (action:string,who:object=owner,payload:object={})=>(await pg.query<{reply:{error?:string,result?:any}}>('select public.cw_worker($1,$2::jsonb,$3::jsonb) as reply',[action,JSON.stringify(payload),JSON.stringify(who)])).rows[0].reply
    assert.equal((await call('admin_permissions')).result.role,'super_admin')
    assert.equal((await call('admin_members',{...owner,mfa:false})).error,'mfa_required')
    assert.equal((await call('admin_members',{...owner,sid:manager.sid})).error,'unauthorized')
    assert.equal((await call('admin_members',merchant)).error,'forbidden')
    assert.equal((await call('admin_invite',owner,{email:owner.email,role:'viewer'})).error,'self_admin')
    const invite=(u:typeof owner,role:string)=>call('admin_invite',owner,{email:u.email,role})
    assert.equal((await invite(manager,'admin')).result.ok,true)
    assert.equal((await invite(manager,'admin')).error,'conflict')
    assert.equal((await invite(viewer,'viewer')).result.ok,true)
    assert.equal((await invite(spare,'super_admin')).result.ok,true)
    const rows=(await call('admin_members')).result
    assert.equal(rows.length,4)
    assert.equal(rows.find((r:any)=>r.self).role,'super_admin')
    assert.equal(rows.filter((r:any)=>r.status==='pending').length,3)
    assert.equal((await call('admin_remove',owner,{email:spare.email,status:'pending',expectedRole:'super_admin'})).result.ok,true)
    assert.equal((await call('admin_check',spare)).error,'forbidden')
    assert.equal((await invite(spare,'super_admin')).result.ok,true)
    assert.equal((await call('admin_role',owner,{email:spare.email,status:'pending',expectedRole:'super_admin',role:'viewer'})).result.ok,true)
    assert.deepEqual((await call('admin_check',{...viewer,mfa:false})).result,{allowed:true})
    assert.equal((await call('admin_permissions',{...viewer,mfa:false})).error,'mfa_required')
    assert.equal((await call('admin_permissions',viewer)).result.role,'viewer')
    assert.equal((await call('admin_check',manager)).result.allowed,true)
    assert.equal((await call('admin_permissions',manager)).result.role,'admin')
    for (const u of [manager,viewer]) for (const action of ['admin_members','admin_invite','admin_role','admin_remove'])
      assert.equal((await call(action,u,{email:owner.email,role:'super_admin'})).error,'forbidden')
    for (const action of ['list','merchant_invites_list','feed_status','banner_get'])
      assert.ok('result' in await call(action,viewer))
    for (const action of ['review','merchant_invite_create','merchant_invite_cancel','banner_set','banner_remove','feed_refresh_check'])
      assert.equal((await call(action,viewer)).error,'forbidden')
    assert.ok('result' in await call('feed_refresh_check',manager))
    assert.equal((await call('admin_role',owner,{email:manager.email,status:'active',expectedRole:'viewer',role:'super_admin'})).error,'conflict')
    assert.equal((await call('admin_role',owner,{email:manager.email,status:'active',expectedRole:'admin',role:'viewer'})).result.ok,true)
    assert.equal((await call('feed_refresh_check',manager)).error,'forbidden')

    // An existing viewer can independently claim a merchant invitation.
    const shop = { email: viewer.email, company: '櫥窗銀樓', contact: '店長', limit: 1 }
    const form = registration(shop, viewer.email)
    const viewerShop = { ...viewer, mfa: false }
    assert.equal((await call('me', owner)).error, 'forbidden')
    assert.equal((await call('merchant_invite_create', owner, { ...shop, email: owner.email.toUpperCase() })).error, 'forbidden')
    // Two pending invitations are not an existing merchant account.
    const pendingShop = { ...shop, email: spare.email }
    assert.deepEqual((await call('merchant_invite_create', owner, pendingShop)).result, pendingShop)
    assert.equal((await call('admin_check', { ...spare, mfa: false })).result.allowed, true)
    assert.deepEqual((await call('admin_permissions', spare)).result, { email: spare.email, role: 'viewer', hasMerchantInvite: true })
    assert.equal((await call('merchant_invite_cancel', owner, { email: spare.email })).result.ok, true)
    assert.deepEqual((await call('admin_permissions', spare)).result, { email: spare.email, role: 'viewer' })
    assert.deepEqual((await call('merchant_invite_create', owner, shop)).result, shop)
    assert.deepEqual((await call('admin_permissions', viewer)).result, { email: viewer.email, role: 'viewer', hasMerchantInvite: true })
    const activated = (await call('register_invited', viewerShop, form)).result
    assert.equal(activated.company, shop.company)
    assert.equal(activated.approved, true)
    assert.equal(activated.limit, 1)
    assert.equal((await call('me', viewerShop)).result.hasAdmin, true)
    assert.deepEqual((await call('admin_permissions', viewer)).result, { email: viewer.email, role: 'viewer', hasMerchant: true })
    assert.equal((await call('admin_permissions', viewerShop)).error, 'mfa_required')
    assert.equal((await call('feed_refresh_check', viewer)).error, 'forbidden')
    assert.ok(Array.isArray((await call('list', viewer)).result))

    // Merchant access survives the loss of admin membership.
    assert.equal((await call('admin_remove',owner,{email:viewer.email,status:'active',expectedRole:'viewer'})).result.ok,true)
    assert.equal((await call('admin_check',viewer)).error,'forbidden')
    assert.equal((await call('list',viewer)).error,'forbidden')
    const retained = (await call('me', viewerShop)).result
    assert.equal(retained.company, shop.company)
    assert.equal(retained.approved, true)
    assert.ok(!retained.hasAdmin)

    // In the reverse order, a pending merchant can become an admin, but only
    // another authorized person may approve that merchant or change its cap.
    const first = registration({ ...shop, email: merchant.email }, merchant.email)
    assert.equal((await call('register', merchant, first)).result.approved, false)
    assert.equal((await call('admin_check', merchant)).error, 'forbidden')
    assert.equal((await invite(merchant, 'admin')).result.ok, true)
    assert.ok(!(await call('me', merchant)).result.hasAdmin)
    assert.equal((await call('admin_permissions', merchant)).error, 'forbidden')
    const existing = { ...merchant, mfa: false }
    const emailOtpAt = Math.floor(Date.now() / 1000)
    // An older sign-in, even with MFA, must not consume this new invitation.
    assert.equal((await call('admin_check', existing)).error, 'invite_verification_required')
    assert.equal((await call('admin_check', { ...merchant, emailOtpAt: emailOtpAt - 3600 })).error, 'invite_verification_required')
    assert.equal((await call('admin_permissions', merchant)).error, 'forbidden')
    assert.deepEqual((await call('admin_check', { ...existing, emailOtpAt })).result, { allowed: true, hasMerchant: true })
    assert.deepEqual((await call('admin_check', existing)).result, { allowed: true, hasMerchant: true })
    assert.equal((await call('me', merchant)).result.hasAdmin, true)
    const review = { email: merchant.email, approved: true, limit: 1 }
    assert.equal((await call('review', merchant, review)).error, 'forbidden')
    assert.equal((await call('me', merchant)).result.approved, false)
    assert.equal((await call('review', owner, review)).result.approved, true)
    assert.equal((await call('review', merchant, { email: merchant.email, limit: 50 })).error, 'forbidden')
    assert.equal((await call('review', merchant, { email: viewer.email, limit: 3 })).result.limit, 3)
    assert.equal((await call('admin_members', merchant)).error, 'forbidden')

    // Returning from an admin login can give the same browser a new SID.
    // Replace just that browser's lease, never charge a second device slot.
    const returning = { ...merchant, sid: crypto.randomUUID(), mfa: false }
    const secondDevice = { ...returning, sid: crypto.randomUUID(), device: crypto.randomUUID() }
    for (const who of [returning, secondDevice])
      await pg.query('insert into auth.sessions values($1,$2)', [who.sid, who.actor])
    assert.equal((await call('me', { ...returning, sid: owner.sid })).error, 'unauthorized')
    assert.equal((await call('me', returning)).result.limit, 1)
    assert.equal((await call('me', secondDevice)).error, 'device_limit')
    assert.deepEqual((await pg.query('select sid,device from cw.sessions where uid=$1', [merchant.actor])).rows,
      [{ sid: returning.sid, device: merchant.device }])
    assert.equal((await call('admin_remove',owner,{email:owner.email,status:'active',expectedRole:'super_admin'})).error,'self_admin')
    assert.equal((await call('admin_role',owner,{email:owner.email,status:'active',expectedRole:'super_admin',role:'viewer'})).error,'self_admin')
    assert.ok((await pg.query('select * from cw.admin_audit')).rows.length>=8)
    await pg.exec('set role anon')
    await assert.rejects(pg.query('select * from cw.admin_audit'),/permission denied/)
    await assert.rejects(pg.query("select cw.worker_before_admin_roles('ready','{}','{}')"),/permission denied/)
    await pg.query("select set_config('request.headers','{}',false)")
    assert.equal((await call('admin_members')).error,'unauthorized')
  } finally { await pg.close() }
})
