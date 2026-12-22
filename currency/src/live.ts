import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const live = import.meta.env.VITE_MODE === 'live'
export let sourceFresh = true

function initialize(): SupabaseClient | null {
  if (!live || location.pathname.replace(/\/$/, '') === '/screen') return null
  const url = import.meta.env.VITE_SUPABASE_URL,
    key = import.meta.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) return null
  try {
    return createClient(url, key, { auth: { detectSessionInUrl: false } })
  } catch {
    return null
  }
}

export const client = initialize()
const storageKey = 'cw.dev1.device-id'
export function deviceId() {
  let id = localStorage.getItem(storageKey)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(storageKey, id)
  }
  return id
}

/** The Worker verifies identity, workspace and permissions. Browser data is never authoritative. */
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (!client) throw Error('not_configured')
  const { data, error } = await client.auth.getSession()
  if (error || !data.session) throw Error('unauthorized')
  const response = await fetch('/api' + path, {
    method,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: 'Bearer ' + data.session.access_token,
      'X-Device-Id': deviceId(),
      'X-Device-Type': 'manage',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (path === '/me' || path === '/trial/start' || path === '/publication')
    sourceFresh = response.headers.get('X-Source-Fresh') === '1'
  const result: unknown = response.status === 204 ? null : await response.json()
  if (!response.ok)
    throw Error(
      result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
        ? result.error
        : 'service_error',
    )
  return result as T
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
