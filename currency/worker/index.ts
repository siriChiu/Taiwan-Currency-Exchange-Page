import { fetchBankRates } from './bot'
import { fetchMirror } from './mirror'
import { forClaim, forView, issueChallenge, limit } from './pairing'
import { ensure, Failure, feed, object, publication, registration, merchantInvitation, review, uuid, appearanceChange, bannerUpload, adminMember, adminEmail } from './validation'

export interface Env {
  ASSETS: Fetcher
  PAIR_REQUESTS: RateLimit
  PAIR_READS: RateLimit
  SUPABASE_URL: string
  SUPABASE_ANON_KEY: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  CW_RPC_KEY?: string
  RATES_SOURCE?: string
  RATES_URL?: string
  RATES_TOKEN?: string
}

const json = (data: unknown, status = 200, fresh = false) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Source-Fresh': fresh ? '1' : '0',
      'X-Content-Type-Options': 'nosniff',
    },
  })

async function readJSON(source: Request | Response, max = 180000) {
  ensure(Number(source.headers.get('content-length')) <= max, 413, 'too_large')
  const reader = source.body?.getReader()
  ensure(reader)
  const parts: Uint8Array[] = []
  let bytes = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    bytes += value.length
    if (bytes > max) {
      await reader.cancel()
      throw new Failure(413, 'too_large')
    }
    parts.push(value)
  }
  const buffer = new Uint8Array(bytes)
  let offset = 0
  for (const part of parts) {
    buffer.set(part, offset)
    offset += part.length
  }
  try {
    return object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer)))
  } catch {
    throw new Failure(400, 'invalid')
  }
}

function endpoint(url: string | undefined) {
  ensure(url && /^https:\/\//.test(url), 503, 'not_configured')
  const parsed = new URL(url)
  ensure(!parsed.username && !parsed.password, 503, 'not_configured')
  return parsed
}
function claims(token: string) {
  try {
    const raw = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return object(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)))))
  } catch {
    throw new Failure(401, 'unauthorized')
  }
}

// Use an explicit controller instead of relying on the static timeout helper
// across Workers runtime versions. Never follow a redirect carrying credentials.
// Expose only a fixed stage/status code; never return upstream bodies, URLs,
// headers, credentials, or user identifiers to the browser or logs.
async function upstreamFetch(url: string, init: RequestInit, ms: number, stage: 'auth' | 'rpc') {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    const response = await fetch(url, { ...init, redirect: 'manual', signal: controller.signal })
    if (response.status >= 500 || response.status === 429 || (response.status >= 300 && response.status < 400)) {
      console.warn('currency_upstream', stage, response.status)
      throw new Failure(503, `${stage}_upstream_${response.status}`)
    }
    return response
  } catch (error) {
    if (error instanceof Failure) throw error
    const reason = controller.signal.aborted ? 'timeout' : 'transport'
    console.warn('currency_upstream', stage, reason, error instanceof Error ? error.name : 'UnknownError')
    throw new Failure(503, `${stage}_${reason}`)
  } finally {
    clearTimeout(timer)
  }
}

async function identify(env: Env, req: Request) {
  const auth = req.headers.get('authorization')
  ensure(auth && /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth), 401, 'unauthorized')
  const device = req.headers.get('x-device-id')
  ensure(uuid(device))
  ensure(env.SUPABASE_ANON_KEY, 503, 'not_configured')
  const response = await upstreamFetch(endpoint(env.SUPABASE_URL).origin + '/auth/v1/user', {
    method: 'GET',
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: auth, Accept: 'application/json' },
  }, 10000, 'auth')
  ensure(response.ok, 401, 'unauthorized')
  const user = object(await response.json())
  // Read session and assurance from exactly the token that GoTrue just verified.
  const { sub, role, session_id, aal, amr } = claims(auth)
  ensure(
    uuid(user.id) && user.id === sub && role === 'authenticated' && uuid(session_id),
    401,
    'unauthorized',
  )
  ensure(typeof user.email === 'string' && user.email_confirmed_at, 403, 'unverified')
  // Only a verified Auth token can supply proof of a recent email sign-in.
  // A previous merchant password session must not claim a new admin invite.
  const emailOtpAt = Array.isArray(amr) ? amr.reduce((latest, entry) => {
    if (!entry || !['otp', 'magiclink', 'recovery'].includes(entry.method) ||
        !Number.isSafeInteger(entry.timestamp)) return latest
    return Math.max(latest, entry.timestamp)
  }, 0) : 0
  return {
    email: user.email,
    actor: user.id,
    device,
    sid: session_id,
    mfa: aal === 'aal2',
    ...(emailOtpAt ? { emailOtpAt } : {}),
    mode: 'manage',
  }
}

async function rpc(env: Env, action: string, input: object, identity?: object) {
  // A scoped RPC key avoids giving this Worker project-wide data access.
  const scoped = !!env.CW_RPC_KEY
  const key = scoped ? env.SUPABASE_ANON_KEY : env.SUPABASE_SERVICE_ROLE_KEY
  ensure(key, 503, 'not_configured')
  const headers = new Headers({ 'content-type': 'application/json', apikey: key })
  if (scoped) {
    ensure(validClientKey(key) && /^[a-f0-9]{64}$/.test(env.CW_RPC_KEY!), 503, 'not_configured')
    headers.set('x-cw-worker', env.CW_RPC_KEY!)
  } else if (!key.startsWith('sb_secret_')) headers.set('Authorization', 'Bearer ' + key)
  const name = scoped ? 'cw_worker' : 'cw_dispatch'
  const result = await upstreamFetch(endpoint(env.SUPABASE_URL).origin + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action,
      payload: input,
      identity: { ...identity },
    }),
  }, 12000, 'rpc')
  ensure(result.ok, 503, `rpc_upstream_${result.status}`)
  const data = object(await result.json())
  if (typeof data.error === 'string') {
    const errors: Record<string, number> = {
      unauthorized: 401,
      not_registered: 404,
      not_invited: 404,
      not_found: 404,
      device_limit: 409,
      forbidden: 403,
      emblem_disabled: 403,
      not_approved: 403,
      expired: action.startsWith('pair_') ? 410 : 403,
      conflict: 409,
      self_admin: 409,
      last_super_admin: 409,
      invalid: 400,
      source_unavailable: 503,
      mfa_required: 403,
      invite_verification_required: 403,
    }
    throw new Failure(errors[data.error] ?? 503, data.error)
  }
  return data
}

function validClientKey(key: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(key)) return true
  try {
    return key.split('.').length === 3 && claims(key).role === 'anon'
  } catch {
    return false
  }
}

// Send the same email OTP used by the existing verification flow, with the
// public Auth key only. Do not use an admin service key or the inviter's
// session; the recipient verifies the code in their own browser.
async function sendAdminInvite(env: Env, email: string, actor: string) {
  try {
    ensure(validClientKey(env.SUPABASE_ANON_KEY), 503, 'not_configured')
    await limit(env.PAIR_REQUESTS, 'admin-mail:' + actor)
    const url = new URL('/auth/v1/otp', endpoint(env.SUPABASE_URL))
    // Both Supabase email templates match this exact allowlisted destination.
    // It selects branding only. The database checks the recipient separately.
    url.searchParams.set('redirect_to', 'https://currency.corewise.me/admin')
    const response = await upstreamFetch(url.toString(), {
      method: 'POST',
      headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, create_user: true, data: {} }),
    }, 10000, 'auth')
    await response.body?.cancel()
    return response.ok ? 'accepted' : 'failed'
  } catch (error) {
    // Never roll back a committed invitation just because email failed.
    // No upstream response, exception detail or recipient address is exposed.
    if (error instanceof Failure && ['rate_limited','auth_upstream_429'].includes(error.message))
      return 'rate_limited'
    return 'unconfirmed'
  }
}

type Background = Pick<ExecutionContext, 'waitUntil'>

async function api(req: Request, env: Env, ctx?: Background) {
  const url = new URL(req.url)
  const origin = req.headers.get('origin')
  ensure(!origin || origin === url.origin, 403, 'forbidden')
  if (url.pathname === '/api/config' && req.method === 'GET') {
    const key = env.SUPABASE_ANON_KEY
    const address = endpoint(env.SUPABASE_URL)
    ensure(
      validClientKey(key) &&
        key !== env.SUPABASE_SERVICE_ROLE_KEY &&
        (env.CW_RPC_KEY || env.SUPABASE_SERVICE_ROLE_KEY),
      503,
      'not_configured',
    )
    return json({ url: address.origin, key, accessMode: 'approval' })
  }
  if (
    url.pathname === '/api/trial/start' ||
    /^\/api\/(billing|subscriptions?|paypal)(\/|$)/.test(url.pathname)
  )
    throw new Failure(404, 'not_found')
  const body = (max = 180000) => {
    ensure(req.headers.get('content-type')?.split(';')[0].trim() === 'application/json', 415, 'invalid')
    return readJSON(req, max)
  }
  // The DB grants just one Worker the right to fill a missing hour.
  // A reader never supplies a rate, a timestamp, or a fetch URL.
  const readWithRecovery = async (action: 'me' | 'pair_view', input: object, id?: object) => {
    const payload = ctx && env.CW_RPC_KEY ? { ...input, tryFeed: true } : input
    const data = await rpc(env, action, payload, id)
    if (ctx && typeof data.syncSlot === 'number' && Number.isSafeInteger(data.syncSlot)) {
      ctx.waitUntil(syncRates(env, data.syncSlot * 3600000).catch(error => {
        console.warn('Bank feed retry failed', error instanceof Failure ? error.message : 'network')
      }))
    }
    return json(data.result, 200, data.fresh === true)
  }
  if (req.method === 'POST' && url.pathname.startsWith('/api/pair/')) {
    const client = req.headers.get('cf-connecting-ip') ?? 'local'
    if (url.pathname === '/api/pair/start') {
      await limit(env.PAIR_REQUESTS, 'start:' + client)
      await body(1024)
      const { code, secret, hashes } = await issueChallenge()
      const data = await rpc(env, 'pair_start', hashes)
      const { expiresAt } = object(data.result)
      ensure(typeof expiresAt === 'number', 503, 'service_error')
      return json({ code, secret, expiresAt })
    }
    if (url.pathname === '/api/pair/view') {
      await limit(env.PAIR_READS, 'view:' + client)
      return readWithRecovery('pair_view', await forView(await body(1024)))
    }
  }
  const asset = url.pathname.match(/^\/api\/banner\/([^/]+)$/)
  if (req.method === 'GET' && asset && uuid(asset[1])) {
    await limit(env.PAIR_READS, 'banner:' + (req.headers.get('cf-connecting-ip') ?? 'local'))
    const data = object((await rpc(env, 'banner_asset', { version: asset[1] })).result)
    ensure(typeof data.image === 'string', 404, 'not_found')
    const bytes = Uint8Array.from(atob(data.image), c => c.charCodeAt(0))
    return new Response(bytes.buffer, { headers: {
      'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
    } })
  }
  const id = await identify(env, req)
  const call = async (action: string, payload: object = {}) => {
    const result = await rpc(env, action, payload, id)
    return json(result.result, 200, result.fresh === true)
  }
  switch (req.method + ' ' + url.pathname) {
    case 'POST /api/pair/claim':
      await limit(env.PAIR_REQUESTS, 'claim:' + id.actor)
      return call('pair_claim', await forClaim(await body(1024)))
    case 'POST /api/pair/revoke': {
      const { id: display } = await body(1024)
      ensure(uuid(display))
      return call('pair_revoke', { id: display })
    }
    case 'GET /api/me':
      return readWithRecovery('me', {}, id)
    case 'POST /api/logout':
      return call('logout')
    case 'POST /api/register':
      return call('register', registration(await body(), id.email))
    case 'POST /api/register/invited':
      await body(1024)
      // The database uses the invitation bound to the verified email and
      // replaces these server-generated defaults with the approved company.
      return call('register_invited', registration({ company: '商家', contact: '商家', email: id.email }, id.email))
    case 'GET /api/admin/access':
      ensure(env.CW_RPC_KEY, 503, 'not_configured')
      return call('admin_check')
    case 'PUT /api/publication':
      return call('publish', publication(await body(), true))
    case 'PATCH /api/appearance':
      return call('appearance', appearanceChange(await body()))
  }
  if (url.pathname.startsWith('/api/admin/')) {
    if (!id.mfa && req.method === 'GET' && url.pathname === '/api/admin/permissions') {
      // The read-only check distinguishes active admins needing MFA from
      // everyone else, without claiming invitations. Never expose a role at AAL1.
      ensure(env.CW_RPC_KEY, 503, 'not_configured')
      await rpc(env, 'admin_permissions', {}, id)
      throw new Failure(403, 'mfa_required')
    }
    ensure(id.mfa, 403, 'mfa_required')
    ensure(env.CW_RPC_KEY, 503, 'not_configured')
    if (url.pathname === '/api/admin/permissions' && req.method === 'GET') return call('admin_permissions')
    if (url.pathname === '/api/admin/members') {
      if (req.method === 'GET') return call('admin_members')
      if (req.method === 'POST') {
        const input = adminMember(await body(4096), 'invite')
        // The database enforces super-admin permissions, MFA, uniqueness,
        // and conflicts with merchant identities before any email is sent.
        const result = await rpc(env, 'admin_invite', input, id)
        ensure(object(result.result).ok === true, 503, 'service_error')
        return json({ ok: true, mail: await sendAdminInvite(env, input.email, id.actor) })
      }
      if (req.method === 'PATCH') return call('admin_role', adminMember(await body(4096), 'role'))
      if (req.method === 'DELETE') return call('admin_remove', adminMember(await body(4096), 'remove'))
    }
    if (url.pathname === '/api/admin/members/resend' && req.method === 'POST') {
      const email = adminEmail((await body(1024)).email)
      // This list is super-admin-only. Resending never creates a new
      // permission, reactivates cancelled grants, or sends to active admins.
      const result = (await rpc(env, 'admin_members', {}, id)).result
      ensure(Array.isArray(result), 503, 'service_error')
      ensure(result.some(row => row?.email === email && row?.status === 'pending'), 404, 'not_found')
      return json({ ok: true, mail: await sendAdminInvite(env, email, id.actor) })
    }
    if (url.pathname === '/api/admin/banner') {
      if (req.method === 'GET') return call('banner_get')
      if (req.method === 'PUT') return call('banner_set', bannerUpload(await body(360000)))
      if (req.method === 'DELETE') return call('banner_remove')
    }
    if (url.pathname === '/api/admin/feed') {
      if (req.method === 'GET') return call('feed_status')
      if (req.method === 'POST') {
        await body(1024)
        const status = object((await rpc(env, 'feed_refresh_check', {}, id)).result)
        if (status.current === true) return json(status)
        await limit(env.PAIR_REQUESTS, 'feed:' + id.actor)
        await syncRates(env, Date.now())
        return call('feed_status')
      }
    }
    if (url.pathname === '/api/admin/invitations') {
      if (req.method === 'GET') return call('merchant_invites_list')
      if (req.method === 'POST') return call('merchant_invite_create', merchantInvitation(await body(4096)))
      if (req.method === 'DELETE') return call('merchant_invite_cancel', { email: (await body(1024)).email })
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/companies') return call('list')
    const match = url.pathname.match(/^\/api\/admin\/companies\/([^/]+)$/)
    if (req.method === 'PATCH' && match) {
      let email: string
      try {
        email = decodeURIComponent(match[1])
      } catch {
        throw new Failure(400, 'invalid')
      }
      return call('review', review(await body(), email))
    }
  }
  throw new Failure(404, 'not_found')
}

async function getRates(env: Env) {
  if (env.RATES_SOURCE === 'mirror') {
    let observation: Awaited<ReturnType<typeof fetchMirror>> | undefined
    try {
      observation = await fetchMirror(Date.now())
    } catch {
      // The mirror is an independent public data distribution, not an access bypass.
    }
    if (observation) {
      // Archive the original bank posting; it can never make a stale rate live.
      await rpc(env, 'observe_mirror', observation)
      if (Date.parse(observation.observedAt) > Date.now() - 7200000) return feed(observation, Date.now())
    }
    try {
      return feed(await fetchBankRates(Date.now()), Date.now())
    } catch (error) {
      if (observation) throw new Failure(503, 'mirror_stale')
      throw error
    }
  }
  if (env.RATES_SOURCE === 'bot') return feed(await fetchBankRates(Date.now()), Date.now())
  ensure(!env.RATES_SOURCE || env.RATES_SOURCE === 'json', 503, 'not_configured')
  const headers = new Headers({ Accept: 'application/json' })
  if (env.RATES_TOKEN) headers.set('Authorization', 'Bearer ' + env.RATES_TOKEN)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(endpoint(env.RATES_URL), { headers, redirect: 'manual', signal: controller.signal })
    ensure(response.ok, 503, 'source_unavailable')
    return feed(await readJSON(response, 32000), Date.now())
  } finally { clearTimeout(timer) }
}

export async function syncRates(env: Env, time: number) {
  const data = await getRates(env)
  const outcome = await rpc(env, 'feed', { ...data, slot: Math.floor(time / 3600000) })
  const result = object(outcome.result)
  ensure(result.ok === true || result.duplicate === true, 503, 'service_error')
  return {
    duplicate: result.duplicate === true,
    observedAt: data.observedAt,
    count: Object.keys(data.rates).length,
  }
}

export default {
  async fetch(req: Request, env: Env, ctx?: Background) {
    const { pathname } = new URL(req.url)
    if (!/^\/api(?:\/|$)/.test(pathname)) return env.ASSETS.fetch(req)
    try {
      return await api(req, env, ctx)
    } catch (error) {
      if (error instanceof Failure) return json({ error: error.message }, error.status)
      return json({ error: 'service_error' }, 503)
    }
  },
  async scheduled(event: ScheduledController, env: Env) {
    if (!env.CW_RPC_KEY) {
      // Legacy service-role installations have only the hourly dispatch API.
      if (new Date(event.scheduledTime).getUTCMinutes() === 0) await syncRates(env, event.scheduledTime)
      return
    }
    const { syncSlot } = await rpc(env, 'feed_tick', {})
    if (typeof syncSlot === 'number' && Number.isSafeInteger(syncSlot)) {
      await syncRates(env, syncSlot * 3600000)
    }
  },
} satisfies ExportedHandler<Env>
