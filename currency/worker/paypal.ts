// Server only. No Worker routes, persistence or entitlement changes in this adapter.
import type { Cycle } from '../src/types'

export interface PayPalSandboxEnv {
  PAYPAL_SANDBOX_CLIENT_ID: string
  PAYPAL_SANDBOX_CLIENT_SECRET: string
  PAYPAL_SANDBOX_WEBHOOK_ID: string
  PAYPAL_SANDBOX_PLAN_M1: string
  PAYPAL_SANDBOX_PLAN_M3: string
  PAYPAL_SANDBOX_PLAN_Y1: string
}

const api = 'https://api-m.sandbox.paypal.com/v1'
const subscriptions = '/billing/subscriptions'
const planId = /^P-[A-Z0-9]{24}$/
const subscriptionId = /^I-[A-Z0-9]{1,62}$/
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
type Transport = (url: string, init: RequestInit) => Promise<Response>
type Json = Record<string, unknown>

export class PayPalError extends Error {
  constructor(
    code: 'config' | 'input' | 'webhook' | 'transport' | 'upstream' | 'response',
    readonly upstreamStatus?: number,
  ) {
    super('paypal_' + code)
  }
}

function object(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

async function decode(response: Response) {
  const data: unknown = await response.json().catch(() => null)
  if (!object(data)) throw new PayPalError('response')
  return data
}

function summary(data: Json) {
  if (
    !text(data.id) ||
    !subscriptionId.test(data.id) ||
    !text(data.status) ||
    !text(data.plan_id) ||
    !planId.test(data.plan_id) ||
    !text(data.custom_id)
  ) {
    throw new PayPalError('response')
  }
  return { id: data.id, status: data.status, planId: data.plan_id, checkoutId: data.custom_id }
}

function approval(links: unknown) {
  const link: unknown = Array.isArray(links) && links.find((l) => object(l) && l.rel === 'approve')
  if (!link) return null // An idempotent replay may already be past approval.
  if (object(link) && text(link.href) && URL.canParse(link.href)) {
    const url = new URL(link.href)
    if (url.origin === 'https://www.sandbox.paypal.com' && !url.username && !url.password) return url.href
  }
  throw new PayPalError('response')
}

/** Inject a mock transport in tests. Construct only with trusted Worker bindings. */
export function paypalSandbox(env: PayPalSandboxEnv, send: Transport = (url, init) => fetch(url, init)) {
  const plans: Record<Cycle, string> = {
    M1: env.PAYPAL_SANDBOX_PLAN_M1,
    M3: env.PAYPAL_SANDBOX_PLAN_M3,
    Y1: env.PAYPAL_SANDBOX_PLAN_Y1,
  }
  const client = env.PAYPAL_SANDBOX_CLIENT_ID
  const secret = env.PAYPAL_SANDBOX_CLIENT_SECRET
  const webhookId = env.PAYPAL_SANDBOX_WEBHOOK_ID
  if (
    !text(client) ||
    !text(secret) ||
    !text(webhookId) ||
    !Object.values(plans).every((p) => text(p) && planId.test(p)) ||
    new Set(Object.values(plans)).size !== 3
  )
    throw new PayPalError('config')

  async function request(path: string, init: RequestInit) {
    let response: Response
    try {
      response = await send(api + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) })
    } catch {
      throw new PayPalError('transport')
    }
    if (!response.ok) throw new PayPalError('upstream', response.status)
    return response
  }

  async function authorized(path: string, body?: string, requestId?: string) {
    const token = await decode(
      await request('/oauth2/token', {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + btoa(client + ':' + secret),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      }),
    )
    if (!text(token.access_token)) throw new PayPalError('response')
    return request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + token.access_token,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(requestId && { 'PayPal-Request-Id': requestId, Prefer: 'return=representation' }),
      },
      body,
    })
  }

  return {
    // Persist the same checkout UUID, plan version and optional trial end before any retry.
    async createSubscription(cycle: Cycle, checkoutId: string, startAt?: number) {
      if (
        !Object.hasOwn(plans, cycle) ||
        !text(checkoutId) ||
        !uuid.test(checkoutId) ||
        (startAt !== undefined &&
          (!Number.isSafeInteger(startAt) || startAt <= 0 || startAt > 253402300799999))
      ) {
        throw new PayPalError('input')
      }
      const body = JSON.stringify({
        plan_id: plans[cycle],
        custom_id: checkoutId,
        start_time: startAt === undefined ? undefined : new Date(startAt).toISOString(),
      })
      const data = await decode(await authorized(subscriptions, body, checkoutId))
      const result = summary(data)
      if (result.planId !== plans[cycle] || result.checkoutId !== checkoutId)
        throw new PayPalError('response')
      return { ...result, approvalUrl: approval(data.links) }
    },

    async getSubscription(id: string) {
      if (!text(id) || !subscriptionId.test(id)) throw new PayPalError('input')
      const result = summary(await decode(await authorized(subscriptions + '/' + id)))
      if (result.id !== id) throw new PayPalError('response')
      return result // Compare against the original checkout, even if the catalogue has changed.
    },

    async cancelSubscription(id: string, reason: string) {
      if (
        !text(id) ||
        !subscriptionId.test(id) ||
        !text(reason) ||
        reason.length > 128 ||
        /[\r\n]/.test(reason)
      ) {
        throw new PayPalError('input')
      }
      const response = await authorized(subscriptions + '/' + id + '/cancel', JSON.stringify({ reason }))
      if (response.status !== 204) throw new PayPalError('response')
    },

    // The caller supplies the original bounded UTF-8 event text, not re-serialized JSON.
    async verifyWebhook(headers: Headers, rawBody: string) {
      const metadata = {
        auth_algo: headers.get('paypal-auth-algo'),
        cert_url: headers.get('paypal-cert-url'),
        transmission_id: headers.get('paypal-transmission-id'),
        transmission_sig: headers.get('paypal-transmission-sig'),
        transmission_time: headers.get('paypal-transmission-time'),
        webhook_id: webhookId,
      }
      if (
        !Object.values(metadata).every(text) ||
        !/^https:\/\/api(?:-m)?\.sandbox\.paypal\.com\/v1\/notifications\/certs\/[\w-]+$/.test(
          metadata.cert_url ?? '',
        ) ||
        !text(rawBody) ||
        new TextEncoder().encode(rawBody).length > 262144
      )
        throw new PayPalError('webhook')
      let event: unknown
      try {
        event = JSON.parse(rawBody)
      } catch {
        throw new PayPalError('webhook')
      }
      if (!object(event) || !text(event.id) || !text(event.event_type) || !object(event.resource)) {
        throw new PayPalError('webhook')
      }
      const body = JSON.stringify(metadata).slice(0, -1) + ',"webhook_event":' + rawBody + '}'
      const result = await decode(await authorized('/notifications/verify-webhook-signature', body))
      if (result.verification_status === 'FAILURE') throw new PayPalError('webhook')
      if (result.verification_status !== 'SUCCESS') throw new PayPalError('response')
      return { id: event.id, eventType: event.event_type, resource: event.resource }
    },
  }
}
