import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { AdminPermission } from './types'

export const live = import.meta.env.VITE_MODE === 'live'
export let sourceFresh = !live

// Strip invitation credentials before even starting the asynchronous bootstrap.
// The fragment is never sent to the Worker, saved to storage or exchanged on GET.
function readAdminInviteHash() {
  if (!live || location.pathname.replace(/\/$/, '') !== '/admin' ||
      new URLSearchParams(location.search).get('invite') !== '1' || !location.hash) return null
  const fragment = location.hash
  history.replaceState(null, '', location.pathname + '?invite=1')
  const match = /^#token_hash=([A-Za-z0-9_-]{32,256})$/.exec(fragment)
  return match?.[1] ?? ''
}
let inviteHash = readAdminInviteHash()
export function takeAdminInviteHash() {
  const value = inviteHash
  inviteHash = null
  return value
}

// One connected build can be promoted without embedding a project's keys.
// The Worker only exposes the Supabase URL and public client key.
async function readPublicConfig() {
  if (!live) return null
  if (import.meta.env.DEV && import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)
    return { url: import.meta.env.VITE_SUPABASE_URL, key: import.meta.env.VITE_SUPABASE_ANON_KEY }
  try {
    const response = await fetch('/api/config', {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    })
    if (response.ok) {
      const config = (await response.json()) as Record<string, unknown>
      if (
        typeof config.url === 'string' &&
        typeof config.key === 'string' &&
        config.accessMode === 'approval'
      )
        return { url: config.url, key: config.key }
    }
  } catch {
    /* A failed bootstrap must never switch to local demo mode. */
  }
  return null
}
const config = await readPublicConfig()
export const supabaseUrl: string = config?.url || ''
export const supabaseAnonKey: string = config?.key || ''

function initialize(): SupabaseClient | null {
  if (!live || location.pathname.replace(/\/$/, '') === '/screen') return null
  const url = supabaseUrl,
    key = supabaseAnonKey
  if (!url || !key) return null
  try {
    return createClient(url, key, { auth: { detectSessionInUrl: false, flowType: 'pkce' } })
  } catch {
    return null
  }
}

export const client = initialize()
const storageKey = 'cw.dev1.device-id'
export function deviceId() {
  let id = localStorage.getItem(storageKey)
  if (!id || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
    id = crypto.randomUUID()
    localStorage.setItem(storageKey, id)
  }
  return id
}

/** The Worker verifies identity, workspace and permissions. Browser data is never authoritative. */
export async function api<T>(path: string, method = 'GET', body?: unknown, verifiedToken?: string): Promise<T> {
  if (!client) throw Error('not_configured')
  // Immediately after verification, use the token returned by GoTrue itself
  // rather than depend on a concurrent browser session-store update.
  let token = verifiedToken
  if (!token) {
    const { data, error } = await client.auth.getSession()
    if (error || !data.session) throw Error('unauthorized')
    token = data.session.access_token
  }
  const response = await fetch('/api' + path, {
    method,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(method === 'POST' && path === '/admin/feed' ? 60000 :
      method === 'POST' && (path === '/admin/members' || path === '/admin/members/resend') ? 35000 : 20000),
    headers: {
      Authorization: 'Bearer ' + token,
      'X-Device-Id': deviceId(),
      'X-Device-Type': 'manage',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const result: unknown = response.status === 204 ? null : await response.json()
  if (!response.ok)
    throw Error(
      result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
        ? result.error
        : 'service_error',
    )
  if (path === '/me' || path === '/register' || path === '/register/invited' || path === '/publication' || path === '/appearance')
    sourceFresh = response.headers.get('X-Source-Fresh') === '1'
  return result as T
}

// This endpoint only reads membership. Unlike /admin/access it cannot activate an invitation.
export async function adminSession(token?: string): Promise<'verified' | 'mfa' | null> {
  try {
    const result = await api<AdminPermission>('/admin/permissions', 'GET', undefined, token)
    if (result?.email && ['super_admin', 'admin', 'viewer'].includes(result.role)) return 'verified'
    throw Error('service_error')
  } catch (error) {
    if (error instanceof Error && error.message === 'mfa_required') return 'mfa'
    if (error instanceof Error && error.message === 'forbidden') return null
    throw error
  }
}

export async function logout(): Promise<void> {
  if (!client) return
  try {
    await api('/logout', 'POST')
  } catch {
    /* The Worker can expire disconnected leases. */
  }
  const { error } = await client.auth.signOut({ scope: 'local' })
  if (error) throw error
}
