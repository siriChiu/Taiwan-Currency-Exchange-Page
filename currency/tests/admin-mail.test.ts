import assert from 'node:assert/strict'
import test from 'node:test'
import worker, { type Env } from '../worker/index.ts'

test('Admin invitation mail is sent only after authorized database grants, and resend stays pending-only', async t => {
  const id = crypto.randomUUID(), sid = crypto.randomUUID(), device = crypto.randomUUID()
  const publicKey = 'sb_publishable_fixture_public'
  let rateAllowed = true, rpcAllowed = true, mailStatus = 200, transport = false
  const env = {
    SUPABASE_URL: 'https://auth.example.test', SUPABASE_ANON_KEY: publicKey, CW_RPC_KEY: 'a'.repeat(64),
    PAIR_REQUESTS: { limit: async ({key}: {key:string}) => {
      assert.equal(key, 'admin-mail:' + id)
      return {success:rateAllowed}
    } },
  } as Env
  const pending = new Set<string>()
  const events:string[] = []
  const request = (path: string, email:string, aal = 'aal2', extra:HeadersInit = {}) => {
    const claims = Buffer.from(JSON.stringify({sub:id,session_id:sid,role:'authenticated',aal})).toString('base64url')
    return new Request('https://currency.corewise.me/api/admin/members' + path, {
      method:'POST',
      headers:{Authorization:'Bearer header.'+claims+'.sig','X-Device-Id':device,'Content-Type':'application/json',...extra},
      body:JSON.stringify({email,role:'viewer'}),
    })
  }
  t.mock.method(globalThis, 'fetch', async (url:string, init:RequestInit) => {
    const h = new Headers(init.headers)
    assert.equal(h.get('apikey'), publicKey)
    if (url.endsWith('/auth/v1/user')) {
      return Response.json({id,email:'owner@example.test',email_confirmed_at:'2026-01-01'})
    }
    if (url.includes('/auth/v1/otp')) {
      const parsed=new URL(url), data=JSON.parse(String(init.body))
      assert.equal(parsed.searchParams.get('redirect_to'),'https://currency.corewise.me/admin')
      assert.equal(h.get('authorization'),null)
      assert.equal(h.get('x-cw-worker'),null)
      assert.deepEqual(data,{email:data.email,create_user:true,data:{}})
      assert.ok(pending.has(data.email))
      assert.equal(init.redirect,'manual')
      events.push('mail:' + data.email)
      if (transport) throw new TypeError('provider-secret-message')
      return new Response('private supplier body',{status:mailStatus})
    }
    assert.equal(url,env.SUPABASE_URL+'/rest/v1/rpc/cw_worker')
    assert.equal(h.get('x-cw-worker'),env.CW_RPC_KEY)
    assert.equal(h.get('authorization'),null)
    const {action,payload,identity}=JSON.parse(String(init.body))
    assert.equal(identity.mfa,true)
    events.push(action)
    if (!rpcAllowed) return Response.json({error:'forbidden'})
    if (action==='admin_invite') {
      if (pending.has(payload.email)) return Response.json({error:'conflict'})
      pending.add(payload.email)
      return Response.json({result:{ok:true}})
    }
    assert.equal(action,'admin_members')
    return Response.json({result:[...Array.from(pending,email=>({email,status:'pending'})),{email:'active@example.test',status:'active'}]})
  })
  const invoke = (path:string,email:string,aal='aal2',extra:HeadersInit={}) => worker.fetch(request(path,email,aal,extra),env)
  assert.equal((await invoke('','recipient@example.test','aal1')).status,403)
  assert.equal((await invoke('','recipient@example.test','aal2',{Origin:'https://untrusted.test'})).status,403)
  assert.equal(events.length,0)
  rpcAllowed=false
  assert.equal((await invoke('','recipient@example.test')).status,403)
  assert.equal((await invoke('/resend','recipient@example.test')).status,403)
  assert.deepEqual(events,['admin_invite','admin_members'])
  rpcAllowed=true
  assert.deepEqual(await (await invoke('',' Recipient@EXAMPLE.TEST ')).json(),{ok:true,mail:'accepted'})
  assert.deepEqual(events.slice(-2),['admin_invite','mail:recipient@example.test'])
  const mailCount=()=>events.filter(s=>s.startsWith('mail:')).length
  assert.equal((await invoke('','recipient@example.test')).status,409)
  assert.equal((await invoke('/resend','no-invite@example.test')).status,404)
  assert.equal((await invoke('/resend','active@example.test')).status,404)
  assert.equal(mailCount(),1)
  mailStatus=429
  assert.deepEqual(await (await invoke('/resend','recipient@example.test')).json(),{ok:true,mail:'rate_limited'})
  mailStatus=400
  assert.deepEqual(await (await invoke('','second@example.test')).json(),{ok:true,mail:'failed'})
  assert.ok(pending.has('second@example.test'))
  transport=true
  assert.deepEqual(await (await invoke('/resend','second@example.test')).json(),{ok:true,mail:'unconfirmed'})
  transport=false
  mailStatus=200; rateAllowed=false
  const previous=mailCount()
  assert.deepEqual(await (await invoke('/resend','second@example.test')).json(),{ok:true,mail:'rate_limited'})
  assert.equal(mailCount(),previous)
  rateAllowed=true
  pending.delete('second@example.test')
  assert.equal((await invoke('/resend','second@example.test')).status,404)
  assert.equal(mailCount(),previous)
})
