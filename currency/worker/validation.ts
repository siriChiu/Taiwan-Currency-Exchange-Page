import { catalogRates, units } from '../src/rates.ts'
import type { Look, Rate } from '../src/types'

export class Failure extends Error {
  constructor(
    public status: number,
    code: string,
  ) {
    super(code)
  }
}
export function ensure(value: unknown, status = 400, code = 'invalid'): asserts value {
  if (!value) throw new Failure(status, code)
}
export function object(value: unknown): Record<string, unknown> {
  ensure(value && typeof value === 'object' && !Array.isArray(value))
  return value as Record<string, unknown>
}
function label(value: unknown, length: number) {
  ensure(
    typeof value === 'string' &&
      value.trim() &&
      value.length <= length &&
      !/[\u0000-\u001f\u007f]/.test(value),
  )
  return value.trim()
}
export const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)

function logo(value: unknown) {
  if (value === '') return ''
  ensure(
    typeof value === 'string' &&
      value.length < 130000 &&
      /^data:image\/png;base64,iVBORw0KGgo[A-Za-z\d+/]+=*$/.test(value),
  )
  // The merchant editor rasterizes uploads to a 144 px bounding box.
  const bytes = Uint8Array.from(atob(value.slice(22, 54)), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  ensure(bytes.length === 24 && view.getUint32(12) === 0x49484452)
  for (const index of [16, 20]) ensure(view.getUint32(index) > 0 && view.getUint32(index) <= 144)
  return value
}

function appearance(input: unknown, allowEmblem: boolean): Look {
  const {
    shop,
    theme,
    lang,
    flags,
    dark,
    size,
    logo: image,
    bankEmblem = false,
    showTitle = true,
    showTime = true,
    showCredit = true,
    background = 'theme',
    color,
  } = object(input)
  ensure(theme === 'jade' || theme === 'classic' || theme === 'grid' || theme === 'focus')
  ensure(lang === 'zh' || lang === 'en' || lang === 'ja')
  ensure(typeof flags === 'boolean' && typeof dark === 'boolean')
  ensure(typeof size === 'number' && size >= 0.85 && size <= 1.2)
  ensure(typeof bankEmblem === 'boolean')
  ensure(typeof showTitle === 'boolean' && typeof showTime === 'boolean' && typeof showCredit === 'boolean')
  ensure(background === 'theme' || background === 'solid' || background === 'none')
  ensure(color === undefined || (typeof color === 'string' && /^#[a-f\d]{6}$/i.test(color)))
  if (bankEmblem) ensure(allowEmblem, 403, 'emblem_disabled')
  return {
    shop: label(shop, 80),
    theme,
    lang,
    flags,
    dark,
    size,
    logo: logo(image),
    bankEmblem,
    showTitle,
    showTime,
    showCredit,
    background,
    color,
  }
}

export function registration(body: Record<string, unknown>, authenticatedEmail: string) {
  const company = label(body.company, 80)
  const contact = label(body.contact, 80)
  const email = label(body.email, 254).toLowerCase()
  ensure(email === authenticatedEmail.toLowerCase(), 403, 'forbidden')
  const rates = catalogRates.map((r) => ({ ...r, base: '', deduction: '0', mode: 'fixed' as const }))
  const look: Look = {
    shop: company,
    theme: 'jade',
    lang: 'zh',
    flags: true,
    dark: true,
    logo: '',
    size: 1,
  }
  return { company, contact, email, pub: { rates, look } }
}

export function merchantInvitation(body: Record<string, unknown>) {
  const email = label(body.email, 254).toLowerCase()
  ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  const limit = body.limit
  ensure(typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= 100)
  return { company: label(body.company, 80), contact: label(body.contact, 80), email, limit }
}

export function adminEmail(value: unknown) {
  const email = label(value, 254).toLowerCase()
  ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  return email
}

export function adminMember(body: Record<string, unknown>, operation: 'invite' | 'role' | 'remove') {
  const email = adminEmail(body.email)
  const validRole = (role: unknown) => role === 'super_admin' || role === 'admin' || role === 'viewer'
  const { role, expectedRole, status } = body
  if (operation !== 'remove') ensure(validRole(role))
  if (operation === 'invite') return { email, role }
  ensure(validRole(expectedRole) && (status === 'active' || status === 'pending'))
  return { email, expectedRole, status, ...(operation === 'role' ? { role } : {}) }
}

export function review(body: Record<string, unknown>, email: string) {
  const { approved, limit, emblemAllowed } = body
  ensure(approved !== undefined || limit !== undefined || emblemAllowed !== undefined)
  ensure(emblemAllowed === undefined || typeof emblemAllowed === 'boolean')
  ensure(approved === undefined || typeof approved === 'boolean')
  ensure(
    limit === undefined ||
      (typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= 100),
  )
  return { approved, limit, emblemAllowed, email: label(email, 254).toLowerCase() }
}

export function appearanceChange(body: Record<string, unknown>) {
  const { expectedId } = body
  ensure(typeof expectedId === 'number' && Number.isSafeInteger(expectedId) && expectedId > 0)
  return { expectedId, look: appearance(body.look, true) }
}

// Only bounded, rasterized PNG images are accepted. No SVG, remote URL,
// browser-supplied content type, script or user-supplied filename.
export function bannerUpload(body: Record<string, unknown>) {
  const { image, authorized } = body
  ensure(authorized === true && typeof image === 'string' && image.length <= 350000 &&
    image.length % 4 === 0 && /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(image))
  let bytes: Uint8Array
  try { bytes = Uint8Array.from(atob(image), c => c.charCodeAt(0)) } catch { throw new Failure(400, 'invalid') }
  ensure(bytes.length >= 33 && bytes.length <= 262144)
  const view = new DataView(bytes.buffer)
  ensure(view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452)
  ensure(view.getUint32(16) > 0 && view.getUint32(16) <= 768 &&
    view.getUint32(20) > 0 && view.getUint32(20) <= 256)
  return { image, authorized: true }
}

// The RPC hydrates base values under a row lock and validates rounded prices
// against its own feed. Client-supplied base, publication time and id are ignored.
export function publication(body: Record<string, unknown>, allowEmblem = false) {
  const { expectedId } = body
  ensure(typeof expectedId === 'number' && Number.isSafeInteger(expectedId) && expectedId > 0)
  const pub = object(body.pub)
  ensure(Array.isArray(pub.rates) && pub.rates.length === catalogRates.length)
  const remaining = new Set(catalogRates.map((r) => r.code))
  const rates: Rate[] = pub.rates.map((item) => {
    const { code, enabled, paused, mode, precision, deduction } = object(item)
    ensure(typeof code === 'string' && remaining.delete(code))
    ensure(typeof enabled === 'boolean' && typeof paused === 'boolean')
    ensure(mode === 'fixed' || mode === 'percent')
    ensure(
      typeof precision === 'number' && Number.isInteger(precision) && precision >= 0 && precision <= 8,
    )
    ensure(typeof deduction === 'string' && units(deduction) >= 0n)
    ensure(mode !== 'percent' || units(deduction) < 10000000000n)
    return { code, enabled, paused, mode, precision, deduction, base: '' }
  })
  ensure(rates.some((r) => r.enabled))
  return { expectedId, pub: { rates, look: appearance(pub.look, allowEmblem) } }
}

export function feed(input: unknown, now: number) {
  const { observedAt, bank, base, cashBuy } = object(input)
  ensure(bank === 'BOT' && base === 'TWD' && typeof observedAt === 'string')
  ensure(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(observedAt))
  const checked = Date.parse(observedAt)
  ensure(
    checked <= now &&
      checked > now - 7200000 &&
      new Date(checked).toISOString().slice(0, 19) === observedAt.slice(0, 19),
  )
  const inputRates = object(cashBuy)
  ensure(Object.keys(inputRates).length === catalogRates.length)
  const rates: Record<string, string> = {}
  for (const { code } of catalogRates) {
    const value = inputRates[code]
    ensure(value === null || (typeof value === 'string' && units(value) > 0n))
    if (value !== null) rates[code] = value
  }
  ensure(Object.keys(rates).length)
  return { observedAt, rates }
}
