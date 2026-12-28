import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { registration, bannerUpload, appearanceChange } from '../worker/validation'

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=='

test('Banner upload is MFA-only and opt-in is dual-gated; stale appearance never changes or activates prices', async () => {
  const pg = new PGlite()
  const actor = (email: string, mfa = false) => ({ actor: crypto.randomUUID(), sid: crypto.randomUUID(), device: crypto.randomUUID(), email, mfa })
  const admin = actor('admin@example.test', true), merchant = actor('shop@example.test'), other = actor('other@example.test')
  try {
    await pg.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz); create table auth.sessions(id uuid primary key,user_id uuid);')
    for (const file of fs.readdirSync('supabase/migrations').filter(f => f.endsWith('.sql')).sort())
      await pg.exec(fs.readFileSync('supabase/migrations/' + file, 'utf8'))
    for (const u of [admin, merchant, other]) {
      await pg.query('insert into auth.users values ($1,$2,now())',[u.actor,u.email])
      await pg.query('insert into auth.sessions values ($1,$2)',[u.sid,u.actor])
    }
    await pg.query('insert into cw.platform_admins values($1)',[admin.actor])
    const credential = 'a'.repeat(64)
    await pg.query("insert into cw.worker_keys(digest) values(sha256(convert_to($1,'UTF8')))", [credential])
    await pg.query("select set_config('request.headers',$1,false)", [JSON.stringify({'x-cw-worker':credential})])
    const call = async (action: string, id: object = {}, payload: object = {}) =>
      (await pg.query<{reply:{result?:any;error?:string;fresh?:boolean}}>('select public.cw_worker($1,$2::jsonb,$3::jsonb) as reply',[action,JSON.stringify(payload),JSON.stringify(id)])).rows[0].reply
    const reg = registration({email:merchant.email,company:'珠寶店',contact:'店長'},merchant.email)
    const regular = (await call('register',merchant,reg)).result
    assert.equal(regular.approved,false)
    assert.equal((await call('appearance',merchant,{expectedId:regular.pub.id,look:reg.pub.look})).error,'forbidden')
    await call('review',admin,{email:merchant.email,approved:true,emblemAllowed:true})
    const before = (await call('me',merchant)).result
    assert.equal(before.pub.bannerVersion,undefined)
    assert.equal((await call('appearance',{...merchant,platformEmblem:true},{expectedId:before.pub.id,look:{...reg.pub.look,bankEmblem:true}})).error,'emblem_disabled')
    assert.deepEqual((await call('banner_get',admin)).result,{version:null})
    const payload = bannerUpload({image,authorized:true})
    assert.equal((await call('banner_set',{...admin,mfa:false},payload)).error,'mfa_required')
    assert.equal((await call('banner_set',{...other,mfa:true},payload)).error,'forbidden')
    assert.equal((await call('banner_set',admin,{image,authorized:false})).error,'invalid')
    const {version} = (await call('banner_set',admin,payload)).result
    assert.match(version,/^[a-f0-9-]{36}$/)
    assert.equal((await call('banner_asset',{}, {version})).result.image,image)
    const after = (await call('me',merchant)).result
    assert.equal(after.pub.bannerVersion,version)
    assert.equal(after.pub.look.bankEmblem,false)
    const change = appearanceChange({expectedId:after.pub.id,look:{...reg.pub.look,bankEmblem:true,shop:'新店名',showTime:false,showCredit:false}})
    const saved = await call('appearance',merchant,{...change,rates:[{code:'USD',base:'99.99'}]})
    assert.equal(saved.fresh,false)
    assert.equal(saved.result.pub.look.shop,'新店名')
    assert.equal(saved.result.pub.look.bankEmblem,true)
    assert.equal(saved.result.pub.look.showCredit,false)
    assert.equal((await call('me',merchant)).result.pub.look.showCredit,false)
    assert.equal(saved.result.pub.bannerVersion,version)
    assert.deepEqual(saved.result.pub.rates,after.pub.rates)
    assert.equal(saved.result.pub.at,after.pub.at)
    assert.deepEqual(saved.result.history,[])
    assert.equal((await call('publish',merchant,{expectedId:saved.result.pub.id,pub:reg.pub})).error,'source_unavailable')
    assert.equal((await call('appearance',merchant,change)).error,'conflict')
    const noGrant = registration({email:other.email,company:'另一店',contact:'店長'},other.email)
    await call('register',other,noGrant)
    await call('review',admin,{email:other.email,approved:true})
    assert.equal((await call('me',other)).result.pub.bannerVersion,undefined)
    assert.equal((await call('appearance',other,{expectedId:1,look:{...reg.pub.look,bankEmblem:true}})).error,'emblem_disabled')
    const replaced = (await call('banner_set',admin,payload)).result.version
    assert.notEqual(replaced,version)
    assert.equal((await call('banner_asset',{}, {version})).error,'not_found')
    assert.equal((await call('me',merchant)).result.pub.bannerVersion,replaced)
    assert.deepEqual((await call('banner_remove',admin)).result,{version:null})
    const removed = (await call('me',merchant)).result
    assert.equal(removed.pub.look.bankEmblem,false)
    assert.equal(removed.pub.bannerVersion,undefined)
    assert.equal((await call('banner_asset',{}, {version:replaced})).error,'not_found')
    await pg.exec('set role anon')
    await assert.rejects(pg.query('select * from cw.platform_banner'),/permission denied/)
  } finally { await pg.close() }
})

test('Banner upload rejects SVG, remote URL, missing permission and oversized pixels', () => {
  for (const invalid of [{image,authorized:false},{image:'https://example.test/logo.png',authorized:true},
    {image:'PHN2Zz4=',authorized:true}]) assert.throws(() => bannerUpload(invalid))
  const raw = Buffer.from(image,'base64')
  raw.writeUInt32BE(769,16)
  assert.throws(() => bannerUpload({image:raw.toString('base64'),authorized:true}))
})
