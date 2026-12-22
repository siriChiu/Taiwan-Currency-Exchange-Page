import test from 'node:test'
import assert from 'node:assert/strict'
import { paypalSandbox, PayPalError, type PayPalSandboxEnv } from '../worker/paypal.ts'

const env: PayPalSandboxEnv = {
  PAYPAL_SANDBOX_CLIENT_ID: 'client',
  PAYPAL_SANDBOX_CLIENT_SECRET: 'secret',
  PAYPAL_SANDBOX_WEBHOOK_ID: 'TESTAPP',
  PAYPAL_SANDBOX_PLAN_M1: 'P-' + 'M'.repeat(24),
  PAYPAL_SANDBOX_PLAN_M3: 'P-' + 'Q'.repeat(24),
  PAYPAL_SANDBOX_PLAN_Y1: 'P-' + 'Y'.repeat(24),
}
const checkoutId = 'abcdef01-1234-4001-8119-abcdef012345'
const id = 'I-TEST12345678'
const path = '/billing/subscriptions'
const approvalUrl = 'https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=demo'
const subscription = {
  id,
  status: 'APPROVAL_PENDING',
  custom_id: checkoutId,
  plan_id: env.PAYPAL_SANDBOX_PLAN_M1,
  links: [{ rel: 'approve', href: approvalUrl }],
}

// No test uses the real fetch transport, including configuration failure paths.
function fixture(...responses: Response[]) {
  const calls: {
    url: string
    method?: string
    headers: Headers
    body?: BodyInit | null
    redirect?: string
  }[] = []
  const client = paypalSandbox(env, async (url, { method, headers, body, redirect }) => {
    calls.push({ url, method, headers: new Headers(headers), body, redirect })
    const response = responses.shift()
    if (!response) throw new Error('mock transport exhausted')
    return response
  })
  return { client, calls }
}
const token = () => Response.json({ access_token: 'mocktoken' })
const base = 'https://api-m.sandbox.paypal.com/v1'

test('PayPal uses server plans, stable checkout UUIDs and OAuth only on sandbox', async () => {
  for (const cycle of ['M1', 'M3', 'Y1'] as const) {
    const plan_id = env[`PAYPAL_SANDBOX_PLAN_${cycle}`]
    const record = { ...subscription, plan_id }
    const { client, calls } = fixture(
      token(),
      Response.json(record, { status: 201 }),
      token(),
      Response.json(record),
    )
    const start = Date.UTC(2030, 4, 1)
    const result = await client.createSubscription(cycle, checkoutId, start)
    assert.deepEqual(result, { id, checkoutId, planId: plan_id, status: 'APPROVAL_PENDING', approvalUrl })
    await client.createSubscription(cycle, checkoutId, start)
    assert.deepEqual(
      calls.map((c) => c.url),
      [base + '/oauth2/token', base + path, base + '/oauth2/token', base + path],
    )
    assert.ok(calls.every((c) => c.redirect === 'error' && c.method === 'POST'))
    assert.equal(calls[0].headers.get('authorization'), 'Basic ' + btoa('client:secret'))
    assert.equal(calls[0].body, 'grant_type=client_credentials')
    for (const c of [calls[1], calls[3]]) {
      assert.equal(c.headers.get('authorization'), 'Bearer mocktoken')
      assert.equal(c.headers.get('paypal-request-id'), checkoutId)
      assert.equal(c.headers.get('prefer'), 'return=representation')
      assert.deepEqual(JSON.parse(String(c.body)), {
        plan_id,
        custom_id: checkoutId,
        start_time: '2030-05-01T00:00:00.000Z',
      })
    }
  }
})

test('PayPal queries historical plans and requires 204 when cancelling', async () => {
  const old = 'P-' + 'Z'.repeat(24)
  const { client, calls } = fixture(
    token(),
    Response.json({ ...subscription, plan_id: old }),
    token(),
    new Response(null, { status: 204 }),
  )
  assert.equal((await client.getSubscription(id)).planId, old)
  await client.cancelSubscription(id, 'Customer request')
  assert.equal(calls[1].url, base + path + '/' + id)
  assert.equal(calls[1].method, 'GET')
  assert.equal(calls[1].body, undefined)
  assert.equal(calls[3].url, base + path + '/' + id + '/cancel')
  assert.equal(calls[3].method, 'POST')
  assert.equal(calls[3].body, '{"reason":"Customer request"}')
  await assert.rejects(
    fixture(token(), Response.json({})).client.cancelSubscription(id, 'Stop'),
    /paypal_response/,
  )
})

const event = '{ "id": "WH-1",  "event_type":"PAYMENT.SALE.COMPLETED",\n"resource":{"id":"sale-1"} }'
const headers = new Headers({
  'PayPal-Auth-Algo': 'SHA256withRSA',
  'PayPal-Cert-Url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-123',
  'PayPal-Transmission-Id': 'demo',
  'PayPal-Transmission-Sig': 'signature',
  'PayPal-Transmission-Time': '2030-01-01T00:00:00Z',
})

test('PayPal postback sends the original event and trusted webhook ID, never downloads a certificate', async () => {
  const { client, calls } = fixture(token(), Response.json({ verification_status: 'SUCCESS' }))
  const result = await client.verifyWebhook(headers, event)
  assert.deepEqual(result, { id: 'WH-1', eventType: 'PAYMENT.SALE.COMPLETED', resource: { id: 'sale-1' } })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].url, base + '/notifications/verify-webhook-signature')
  const body = String(calls[1].body)
  assert.ok(body.endsWith('"webhook_event":' + event + '}'))
  assert.deepEqual(JSON.parse(body), {
    webhook_event: JSON.parse(event),
    webhook_id: 'TESTAPP',
    auth_algo: 'SHA256withRSA',
    cert_url: headers.get('paypal-cert-url'),
    transmission_id: 'demo',
    transmission_sig: 'signature',
    transmission_time: '2030-01-01T00:00:00Z',
  })
})

test('PayPal rejects invalid configuration, IDs, reasons and webhook requests before transport', async () => {
  const { client, calls } = fixture()
  assert.throws(
    () =>
      paypalSandbox({ ...env, PAYPAL_SANDBOX_PLAN_M1: env.PAYPAL_SANDBOX_PLAN_Y1 }, async () =>
        Response.error(),
      ),
    /paypal_config/,
  )
  await assert.rejects(client.createSubscription('M3', 'not-a-checkout'), /paypal_input/)
  await assert.rejects(client.createSubscription('M1', checkoutId, NaN), /paypal_input/)
  await assert.rejects(client.getSubscription('../plans'), /paypal_input/)
  await assert.rejects(client.cancelSubscription(id, 'X'.repeat(129)), /paypal_input/)
  await assert.rejects(client.verifyWebhook(new Headers(), event), /paypal_webhook/)
  await assert.rejects(client.verifyWebhook(headers, event + '!'), /paypal_webhook/)
  const foreign = new Headers(headers)
  foreign.set('paypal-cert-url', 'https://example.com/cert')
  await assert.rejects(client.verifyWebhook(foreign, event), /paypal_webhook/)
  assert.equal(calls.length, 0)
})

test('PayPal rejects signature failure, incomplete responses, unexpected links and mismatched references', async () => {
  for (const status of ['FAILURE', undefined, 'success']) {
    const { client } = fixture(token(), Response.json({ verification_status: status }))
    await assert.rejects(client.verifyWebhook(headers, event), PayPalError)
  }
  for (const record of [
    { ...subscription, custom_id: 'another' },
    { ...subscription, plan_id: env.PAYPAL_SANDBOX_PLAN_M3 },
    { ...subscription, links: [{ rel: 'approve', href: 'https://www.sandbox.paypal.com.example.com' }] },
    { ...subscription, links: [{ rel: 'approve', href: 'https://www.paypal.com/' }] },
  ]) {
    await assert.rejects(
      fixture(token(), Response.json(record)).client.createSubscription('M1', checkoutId),
      /paypal_response/,
    )
  }
  await assert.rejects(
    fixture(token(), Response.json(subscription)).client.getSubscription('I-OTHER'),
    /paypal_response/,
  )
})

test('PayPal does not echo provider bodies or automatically retry ambiguous writes', async () => {
  const { client, calls } = fixture(token(), new Response('confidential data', { status: 503 }))
  await assert.rejects(client.cancelSubscription(id, 'Stop'), {
    message: 'paypal_upstream',
    upstreamStatus: 503,
  })
  assert.equal(calls.length, 2)
  await assert.rejects(fixture(token()).client.createSubscription('M1', checkoutId), /paypal_transport/)
})
