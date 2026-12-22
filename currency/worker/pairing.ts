import { ensure, uuid } from './validation'

const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const digest = async (scope: 'code' | 'secret', value: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope + '|' + value))))

export async function issueChallenge() {
  const code = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => alphabet[b & 31]).join('')
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)))
  const hashes = { codeHash: await digest('code', code), secretHash: await digest('secret', secret) }
  return { code, secret, hashes }
}

export async function forView({ secret }: Record<string, unknown>) {
  ensure(typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret), 401, 'unauthorized')
  return { secretHash: await digest('secret', secret) }
}

export async function forClaim({ code, name, replaceId }: Record<string, unknown>) {
  ensure(typeof code === 'string')
  const compact = code.replace(/[ -]/g, '').toUpperCase()
  ensure(/^[2-9A-HJ-NP-Z]{12}$/.test(compact))
  ensure(
    typeof name === 'string' && name.trim() && name.length <= 40 && !/[\u0000-\u001f\u007f]/.test(name),
  )
  ensure(replaceId === undefined || uuid(replaceId))
  return { codeHash: await digest('code', compact), name: name.trim(), replaceId }
}

export async function limit(binding: RateLimit, key: string) {
  ensure(binding, 503, 'not_configured')
  ensure((await binding.limit({ key })).success, 429, 'rate_limited')
}
