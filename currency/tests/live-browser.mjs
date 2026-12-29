// Run against a connected-mode production build. All HTTP is intercepted, so
// this tests the compiled UI + real Auth SDK without touching any accounts.
import { chromium, expect } from '@playwright/test'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const dist = resolve(process.env.CW_LIVE_DIST || 'dist')
const app = 'https://board.example.test'
const auth = 'https://fixture.supabase.co'
const owner = 'shop@example.test',
  reviewer = 'admin@example.test'
// Browser contexts share server data, but never the current identity or AAL.
const browserAccount = (email, adminRole, factors = []) => ({
  user: { id: crypto.randomUUID(), email, factors },
  adminRole, challenge: false, admins: 0, adminMeDenials: 0, mfaChecks: 0,
})
const primary = browserAccount(owner, 'super_admin')
const session = (user) => ({
  access_token: 'fixture-session-' + user.id,
  refresh_token: 'fixture-refresh-' + user.id,
  expires_in: 3600,
  token_type: 'bearer',
  user,
})
const pub = {
  id: 1,
  at: Date.now(),
  look: { theme: 'jade', dark: true, flags: true, lang: 'zh', shop: '測試店', size: 1, logo: '' },
  rates: [
    {
      code: 'USD',
      base: '31.50',
      enabled: true,
      paused: false,
      precision: 2,
      deduction: '0',
      mode: 'fixed',
    },
    {
      code: 'JPY',
      base: '0.2140',
      enabled: true,
      paused: false,
      precision: 4,
      deduction: '0',
      mode: 'fixed',
    },
  ],
}
const store = {
  accessMode: 'approval',
  approved: false,
  limit: 5,
  devices: [],
  company: '測試店',
  contact: '王小姐',
  email: owner,
  pub,
  history: [],
  plan: { status: 'new', end: 0 },
}
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_BROWSER,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
})
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  reducedMotion: 'reduce',
  serviceWorkers: 'block',
})
context.setDefaultTimeout(8000)

const errors = [],
  posts = []
let fresh = true,
  registered = false,
  linkRequested = false,
  otpEmail = '',
  otpType = 'email',
  adminRecoveryRequested = false,
  merchantRecoveryRequested = false,
  enrolls = 0,
  failAdminAccessOnce = false,
  emailVerifications = 0,
  authLogouts = 0
const passwords = new Map()
const inviteLinks = new Map()
const invitations = []
let adminMail = 'accepted', adminInviteSends = 0, authOtpRequests = 0
const adminMembers = [
  {email:reviewer,role:'super_admin',status:'active',self:true},
  {email:'existing-admin@example.test',role:'admin',status:'active',self:false},
]
const appearancePosts = []
const firstBannerVersion = crypto.randomUUID()
let bannerVersion = null, bannerImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=','base64')
const storeReply = () => fresh ? store : { ...store, history: [], pub: {...store.pub, rates:store.pub.rates.map(r => ({...r,base:''}))} }
context.on('weberror', (e) => errors.push(e.error().message))
const intercept = (account) => async (route) => {
  const { user } = account
  const activeAdmin = adminMembers.some(r => r.email === user.email && r.status === 'active')
  const req = route.request(),
    url = new URL(req.url()),
    path = url.pathname
  const headers = {
    'access-control-allow-origin': app,
    'access-control-allow-methods': 'GET, PUT, POST, DELETE, PATCH, OPTIONS',
    'access-control-allow-headers': req.headers()['access-control-request-headers'] || '*',
  }
  const response = (json, status = 200) =>
    route.fulfill({ status, json, headers: { ...headers, 'X-Source-Fresh': fresh ? '1' : '0' } })
  if (req.method() === 'OPTIONS') return response({})
  if (url.origin === app && !path.startsWith('/api/')) {
    if (req.resourceType() === 'document') return route.fulfill({ path: resolve(dist, 'index.html') })
    if (/^\/assets\/[\w.-]+\.(?:js|css)$/.test(path))
      return route.fulfill({ path: resolve(dist, path.slice(1)) })
    return route.fulfill({ status: 404 })
  }
  if (url.origin === app) {
    if (path === '/api/config')
      return response({ url: auth, key: 'sb_publishable_example', accessMode: 'approval' })
    if (path === '/api/register/invited') {
      const index = invitations.findIndex((i) => i.email === user.email)
      if (index < 0) return response({error:'not_invited'},404)
      const invitation = invitations.splice(index,1)[0]
      Object.assign(store, invitation, {approved:true})
      return response(store)
    }
    if (path === '/api/register') {
      const data = req.postDataJSON()
      registered = data.email === owner && data.company === store.company && data.contact === store.contact
      return response(store)
    }
    if (path === '/api/me') {
      if (!activeAdmin) return response(storeReply())
      account.adminMeDenials++
      return response({error:'forbidden'}, 403)
    }
    if (path === '/api/appearance') {
      const data = req.postDataJSON()
      if (data.expectedId !== store.pub.id || !store.approved) return response({error:'conflict'},409)
      appearancePosts.push(data)
      if (store.history.length) store.history.unshift(store.pub)
      store.pub = { ...store.pub, look: data.look, id: data.expectedId + 1 }
      return response(storeReply())
    }
    if (path === '/api/admin/banner') {
      if (!account.challenge) return response({error:'mfa_required'},403)
      if (req.method() === 'PUT') {
        const body = req.postDataJSON()
        assert.equal(body.authorized,true)
        bannerImage = Buffer.from(body.image,'base64')
        bannerVersion = crypto.randomUUID()
        store.pub.bannerVersion = bannerVersion
      } else if (req.method() === 'DELETE') {
        bannerVersion = null
        delete store.pub.bannerVersion
        store.pub.look.bankEmblem = false
      }
      return response({version:bannerVersion})
    }
    if (path === '/api/banner/' + bannerVersion) return route.fulfill({status:200,contentType:'image/png',body:bannerImage,headers})

    if (path === '/api/publication') {
      const data = req.postDataJSON()
      if (data.expectedId !== store.pub.id || !fresh || !store.approved)
        return response({ error: 'conflict' }, 409)
      posts.push(data)
      store.history.unshift(store.pub)
      store.pub = { ...data.pub, id: data.expectedId + 1 }
      return response(store)
    }
    if (path === '/api/logout') return response({ ok: true })
    if (path === '/api/admin/access') {
      if (user.email === reviewer && failAdminAccessOnce) {
        failAdminAccessOnce = false
        return response({ error: 'service_error' }, 503)
      }
      const row = adminMembers.find(r=>r.email===user.email && r.status==='pending')
      if (row) { row.status='active'; account.adminRole=row.role; return response({allowed:true}) }
      return activeAdmin ? response({ allowed: true }) : response({ error: 'forbidden' }, 403)
    }
    if (path === '/api/admin/feed')
      return response({ observedAt: null, fresh: false, current: false, count: 0 })
    if (path === '/api/admin/permissions') {
      if (!activeAdmin) return response({error:'forbidden'}, 403)
      if (!account.challenge) {
        account.mfaChecks++
        return response({error:'mfa_required'}, 403)
      }
      return response({role:account.adminRole, email:user.email})
    }
    if (path === '/api/admin/members') {
      if (!account.challenge || account.adminRole !== 'super_admin') return response({error:'forbidden'},403)
      if (req.method() === 'GET') return response(adminMembers)
      const data = req.postDataJSON()
      if (req.method() === 'POST') {
        adminMembers.push({email:data.email,role:data.role,status:'pending',self:false})
        adminInviteSends++
        otpEmail=data.email; otpType='email'
        return response({ok:true,mail:adminMail})
      }
      if (req.method() === 'PATCH') {
        const row=adminMembers.find(r=>r.email===data.email)
        assert.equal(row.role,data.expectedRole)
        row.role=data.role
      }
      if (req.method() === 'DELETE') adminMembers.splice(adminMembers.findIndex(r=>r.email===data.email),1)
      return response({ok:true})
    }
    if (path === '/api/admin/members/resend') {
      if (!account.challenge || account.adminRole!=='super_admin') return response({error:'forbidden'},403)
      const {email}=req.postDataJSON()
      if (!adminMembers.some(r=>r.email===email&&r.status==='pending')) return response({error:'not_found'},404)
      adminInviteSends++; otpEmail=email; otpType='email'
      return response({ok:true,mail:adminMail})
    }
    if (path === '/api/admin/invitations') {
      if (!account.challenge) return response({ error: 'mfa_required' }, 403)
      if (req.method() === 'POST') {
        const invitation = req.postDataJSON()
        invitations.push(invitation)
        return response(invitation)
      }
      if (req.method() === 'DELETE') {
        invitations.splice(invitations.findIndex((i) => i.email === req.postDataJSON().email), 1)
        return response({ok:true})
      }
      return response(invitations)
    }
    if (path === '/api/admin/companies') {
      account.admins++
      return account.challenge ? response([store]) : response({ error: 'mfa_required' }, 403)
    }
  }
  if (url.origin === auth) {
    if (path === '/auth/v1/otp') {
      authOtpRequests++
      const data = req.postDataJSON()
      const redirect = new URL(url.searchParams.get('redirect_to'))
      otpEmail = data.email
      otpType = 'email'
      linkRequested = Boolean(
        data.code_challenge && redirect.origin === app && redirect.pathname === '/signup',
      )
      return response({})
    }
    if (path === '/auth/v1/recover') {
      const data = req.postDataJSON()
      const redirect = new URL(url.searchParams.get('redirect_to'))
      otpEmail = data.email
      otpType = 'recovery'
      if (redirect.pathname === '/admin') adminRecoveryRequested = data.email === reviewer
      if (redirect.pathname === '/login') merchantRecoveryRequested = data.email === owner
      return response({})
    }
    if (path === '/auth/v1/token') {
      const data = req.postDataJSON()
      if (url.searchParams.get('grant_type') === 'pkce' && !data.code_verifier)
        return response({ error: 'missing_verifier' }, 400)
      if (url.searchParams.get('grant_type') === 'password' && passwords.get(data.email) !== data.password)
        return response({ code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400)
      user.email = data.email || owner
      return response(session(user))
    }
    if (path === '/auth/v1/verify') {
      emailVerifications++
      const data = req.postDataJSON()
      if ('token_hash' in data) {
        const email = inviteLinks.get(data.token_hash)
        if (!email || data.type !== 'email' || 'email' in data || 'token' in data)
          return response({ code: 'otp_expired', msg: 'Token has expired or is invalid' }, 403)
        inviteLinks.delete(data.token_hash)
        user.email = email
        return response(session(user))
      }
      if (data.type !== otpType || !/^[0-9]{8}$/.test(data.token) || data.token === '00000000')
        return response({ code: 'otp_expired', msg: 'Token has expired or is invalid' }, 403)
      user.email = otpEmail || owner
      return response(session(user))
    }
    if (path === '/auth/v1/user') {
      if (req.method() === 'PUT') {
        const data = req.postDataJSON()
        if (typeof data.password === 'string') passwords.set(user.email, data.password)
      }
      return response(user)
    }
    if (path === '/auth/v1/logout') { account.challenge = false; authLogouts++; return route.fulfill({ status: 204, headers }) }
    if (path === '/auth/v1/factors') {
      enrolls++
      return response({
        type: 'totp',
        id: 'mock-factor',
        totp: { uri: 'otpauth://totp/Example', secret: 'EXAMPLE' },
      })
    }
    if (path === '/auth/v1/factors/mock-factor/challenge')
      return response({ id: 'test-challenge', type: 'totp' })
    if (path === '/auth/v1/factors/mock-factor/verify') {
      account.challenge = true
      return response(session(user))
    }
  }
  errors.push(req.method() + ' ' + path)
  return response({ error: 'unhandled' }, 400)
}
await context.route('**/*', intercept(primary))
const p = await context.newPage()
const button = (name) => p.getByRole('button', { name, exact: true })
const heading = (name) => expect(p.locator('h1')).toHaveText(name)
const login = async (email, password = 'local-fixture') => {
  await p.getByLabel('Email').fill(email)
  await p.locator('input[type=password]').fill(password)
  await button('登入').click()
}
const noBilling = async () =>
  expect(p.locator('body')).not.toContainText(/訂閱|付款|試用|查看方案|示範商家/)
async function adminSignOut(page) {
  // The SIGNED_OUT event already renders the login form before location.replace.
  // Wait for the replacement document as well before navigating again.
  await Promise.all([
    page.waitForEvent('framenavigated', frame => frame === page.mainFrame() && frame.url() === app + '/admin'),
    page.getByRole('button', { name: '登出', exact: true }).click(),
  ])
  await expect(page.locator('h1')).toHaveText('管理員登入')
  await expect(page).toHaveURL(app + '/admin')
}
async function testSecondAdmin() {
  const email = 'existing-admin@example.test'
  const second = browserAccount(email, 'admin', [{ id: 'mock-factor', factor_type: 'totp', status: 'verified' }])
  passwords.set(email, 'second-admin-fixture')
  const other = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  other.setDefaultTimeout(8000)
  other.on('weberror', (e) => errors.push(e.error().message))
  await other.route('**/*', intercept(second))
  const page = await other.newPage()
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  try {
    // A saved invitation URL without a token must offer ordinary admin login.
    await page.goto(app + '/admin?invite=1&utm_source=chatgpt.com')
    await click('已有帳號？管理員登入')
    await expect(page).toHaveURL(app + '/admin')
    await expect(page.locator('h1')).toHaveText('管理員登入')
    await page.getByLabel('Email').fill(email)
    await page.locator('input[type=password]').fill(passwords.get(email))
    await click('登入')
    await expect(page.locator('h1')).toHaveText('雙重驗證')
    await page.getByLabel('驗證碼').fill('111111')
    await click('驗證並登入')
    await expect(page.locator('.au-current-role')).toContainText(email)
    // Reload a merchant bookmark with an already verified admin session.
    await page.goto(app + '/app')
    await expect(page.locator('.au-current-role')).toContainText(email)
    await expect(page).toHaveURL(app + '/admin')
    await adminSignOut(page)
    await expect(p.locator('.au-current-role')).toContainText(reviewer)
    for (const recover of [false, true]) {
      // Reproduce both paths through the merchant form while the super-admin
      // stays signed in. Neither path can reveal a merchant or skip MFA.
      const before = second.admins
      const denials = second.adminMeDenials
      const checks = second.mfaChecks
      await page.goto(app + '/login')
      await page.getByLabel('Email').fill(email)
      if (recover) {
        await click('忘記密碼？')
        await page.getByLabel('驗證碼').fill('12345678')
        await click('驗證信箱')
        await page.locator('input[type=password]').fill('new-second-admin-fixture')
        await click('更新密碼')
      } else {
        await page.locator('input[type=password]').fill(passwords.get(email))
        await click('登入')
      }
      await expect(page.locator('h1')).toHaveText('雙重驗證')
      await expect(page).toHaveURL(app + '/admin')
      if (recover) assert.equal(passwords.get(email), 'new-second-admin-fixture')
      assert(second.adminMeDenials > denials && second.mfaChecks > checks)
      assert.equal(second.admins, before)
      await expect(page.locator('.cw-board, .au-enroll, .au-current-role')).toHaveCount(0)
      await page.getByLabel('驗證碼').fill('111111')
      await click('驗證並登入')
      await expect(page.locator('.au-current-role')).toContainText(email)
      await expect(page.locator('.au-members')).toHaveCount(0)
      assert.equal(second.admins, before + 1)
      await adminSignOut(page)
      await expect(p.locator('.au-current-role')).toContainText(reviewer)
      await expect(p.locator('.au-members')).toBeVisible()
      assert(primary.challenge && !second.challenge)
    }
  } finally {
    await other.close()
  }
}
async function testDualRoleAdmin() {
  const email = 'merchant-admin@example.test'
  const account = browserAccount(email, 'admin', [{ id: 'mock-factor', factor_type: 'totp', status: 'verified' }])
  const shop = { ...structuredClone(store), approved: true, email, company: '雙重身分銀樓', hasAdmin: true }
  shop.pub.look.shop = shop.company
  shop.history = [structuredClone(shop.pub)]
  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  })
  desktop.setDefaultTimeout(8000)
  desktop.on('weberror', (e) => errors.push(e.error().message))
  const fallback = intercept(account)
  const beforeEnrollment = enrolls, beforeMail = authOtpRequests
  const previousOtp = { otpEmail, otpType }
  otpEmail = email
  otpType = 'email'
  let verified = false, accessChecks = 0, permissionReads = 0, passwordWrites = 0, merchantReads = 0
  await desktop.route('**/*', async (route) => {
    const req = route.request()
    const { origin, pathname } = new URL(req.url())
    if (origin === auth && pathname === '/auth/v1/verify' && req.method() === 'POST') {
      const body = req.postDataJSON()
      verified = body.email === email && body.type === 'email' && body.token === '12345678'
    }
    if (origin === auth && pathname === '/auth/v1/user' && req.method() === 'PUT' &&
        Object.hasOwn(req.postDataJSON(), 'password')) passwordWrites++
    if (origin === app && req.method() === 'GET') {
      if (pathname === '/api/admin/access' && verified) {
        accessChecks++
        return route.fulfill({ json: { allowed: true, hasMerchant: true } })
      }
      if (pathname === '/api/admin/permissions' && verified && account.challenge) {
        permissionReads++
        return route.fulfill({ json: { role: 'admin', email, hasMerchant: true } })
      }
      if (pathname === '/api/admin/companies' && verified && account.challenge)
        return route.fulfill({ json: [shop, store] })
      if (pathname === '/api/me' && verified) {
        merchantReads++
        return route.fulfill({ json: shop, headers: { 'X-Source-Fresh': '1' } })
      }
    }
    return fallback(route)
  })
  try {
    const page = await desktop.newPage()
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    await page.goto(app + '/admin?invite=1')
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('驗證碼').fill('12345678')
    await click('驗證信箱')
    await expect(page.locator('h1')).toHaveText('雙重驗證')
    assert(verified && accessChecks > 0)
    assert.equal(permissionReads, 0)
    await expect(page.locator('input[type=password], .au-enroll')).toHaveCount(0)
    await page.getByLabel('驗證碼').fill('111111')
    await click('驗證並登入')
    await expect(page.locator('h1')).toHaveText('平台管理中心')
    await expect(page.locator('.au-current-role')).toContainText(email)
    const own = page.locator('.au-item').filter({ hasText: email })
    await expect(own).toContainText(shop.company)
    await expect(own.getByRole('button', { name: '管理', exact: true })).toHaveCount(0)
    await expect(own.locator('.au-edit')).toHaveCount(0)
    await expect(page.locator('.au-item').filter({ hasText: store.email })
      .getByRole('button', { name: '管理', exact: true })).toBeEnabled()
    await click('商家後台')
    await expect(page).toHaveURL(app + '/app')
    await expect(page.locator('.account-link')).toContainText(email)
    assert(merchantReads > 0)
    const beforeSwitch = permissionReads
    await page.locator('.side-nav').getByRole('button', { name: '平台管理', exact: true }).click()
    await expect(page).toHaveURL(app + '/admin')
    await expect(page.locator('.au-current-role')).toContainText(email)
    assert(permissionReads > beforeSwitch, 'returning to admin rechecks the active role')
    assert.equal(passwordWrites, 0)
    assert.equal(enrolls, beforeEnrollment)
    assert.equal(authOtpRequests, beforeMail)
  } finally {
    otpEmail = previousOtp.otpEmail
    otpType = previousOtp.otpType
    await desktop.close()
  }
}
async function testAdminAddsShop(invited) {
  const email = invited ? 'admin-with-invite@example.test' : 'admin-applicant@example.test'
  const account = browserAccount(email, 'admin', [{ id: 'mock-factor', factor_type: 'totp', status: 'verified' }])
  const password = 'existing-admin-fixture'
  passwords.set(email, password)
  const shop = {
    ...structuredClone(store), email, company: '新增身分銀樓', contact: '林店長',
    history: [], approved: invited, hasAdmin: true,
  }
  shop.pub.look.shop = shop.company
  const desktop = await browser.newContext({
    viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  })
  desktop.setDefaultTimeout(8000)
  desktop.on('weberror', (e) => errors.push(e.error().message))
  const fallback = intercept(account)
  const registrations = []
  const beforeMail = authOtpRequests
  let passwordWrites = 0
  await desktop.route('**/*', async (route) => {
    const req = route.request()
    const { origin, pathname } = new URL(req.url())
    if (origin === auth && pathname === '/auth/v1/user' && req.method() === 'PUT' &&
        Object.hasOwn(req.postDataJSON(), 'password')) passwordWrites++
    if (origin === app && pathname === '/api/admin/access')
      return route.fulfill({ json: { allowed: true } })
    if (origin === app && account.challenge) {
      const hasMerchant = registrations.length > 0
      if (pathname === '/api/admin/permissions') {
        const membership = hasMerchant ? { hasMerchant: true } : invited ? { hasMerchantInvite: true } : {}
        return route.fulfill({ json: { role: 'admin', email, ...membership } })
      }
      if (req.method() === 'POST' && ['/api/register/invited', '/api/register'].includes(pathname)) {
        registrations.push({ path: pathname, body: req.postDataJSON() })
        return route.fulfill({ json: shop, headers: { 'X-Source-Fresh': '1' } })
      }
      if (pathname === '/api/me') return hasMerchant
        ? route.fulfill({ json: shop, headers: { 'X-Source-Fresh': '1' } })
        : route.fulfill({ status: 403, json: { error: 'forbidden' } })
    }
    return fallback(route)
  })
  try {
    const page = await desktop.newPage()
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    await page.goto(app + '/admin')
    await page.getByLabel('Email').fill(email)
    await page.locator('input[type=password]').fill(password)
    await click('登入')
    await expect(page.locator('h1')).toHaveText('雙重驗證')
    await page.getByLabel('驗證碼').fill('111111')
    await click('驗證並登入')
    await expect(page.locator('.au-current-role')).toContainText(email)
    assert.equal(registrations.length, 0)
    if (invited) {
      await click('啟用商家')
    } else {
      await click('申請商家')
      await page.getByLabel('公司名稱', { exact: true }).fill(shop.company)
      await page.getByLabel('聯絡人', { exact: true }).fill(shop.contact)
      await click('送出申請')
    }
    await expect(page).toHaveURL(app + '/app')
    await expect(page.locator('h1')).toHaveText(invited ? '初始設定' : '等待審核')
    assert.deepEqual(registrations, [invited
      ? { path: '/api/register/invited', body: {} }
      : { path: '/api/register', body: { email, company: shop.company, contact: shop.contact } }])
    await click('平台管理')
    await expect(page).toHaveURL(app + '/admin')
    await expect(page.getByRole('button', { name: '商家後台', exact: true })).toBeVisible()
    assert.equal(registrations.length, 1)
    assert.equal(passwordWrites, 0)
    assert.equal(passwords.get(email), password)
    assert.equal(authOtpRequests, beforeMail)
  } finally {
    passwords.delete(email)
    await desktop.close()
  }
}
try {
  await p.goto(app + '/signup')
  await p.getByLabel('公司名稱').fill(store.company)
  await p.getByLabel('聯絡人').fill(store.contact)
  await p.getByLabel('Email').fill(owner)
  await button('寄送驗證信').click()
  await heading('驗證電子郵件')
  assert(linkRequested)
  await p.goto(app + '/signup?code=fixture')
  await heading('設定登入密碼')
  assert.equal(p.url(), app + '/signup')
  await p.locator('input[type=password]').fill('local-fixture')
  await button('設定密碼並送審').click()
  await heading('等待審核')
  assert(registered)
  await noBilling()
  await expect(p.locator('.cw-board')).toHaveCount(0)
  store.approved = true
  store.emblemAllowed = true
  bannerVersion = firstBannerVersion
  store.pub.bannerVersion = bannerVersion
  fresh = false
  await button('查看進度').click()
  await expect(p.locator('main')).toContainText('暫無臺銀行情')
  await expect(p.locator('main')).not.toContainText(/30\.80|31\.50/)
  await button('調整外觀').click()
  await heading('看板外觀')
  await expect(p.locator('body')).toContainText('行情暫停，外觀仍可調整')
  await expect(p.locator('.cw-board')).not.toContainText(/31\.50|0\.2140/)
  await p.getByLabel('臺灣銀行 Banner').check()
  await expect(p.locator('.sync-label')).toHaveText('已儲存')
  await expect(p.locator('.cw-bank-banner img')).toBeVisible()
  assert.equal(appearancePosts.length,1)
  assert.equal(store.history.length,0)
  assert.equal(store.pub.look.bankEmblem,true)
  await button('匯率').click()
  await expect(p.locator('main')).toContainText('暫無臺銀行情')
  fresh = true
  await button('重試').click()
  await heading('初始設定')
  await button('下一步').click()
  await button('下一步').click()
  await p.locator('.setup-entry input').fill('0.30')
  await button('下一步').click()
  await button('下一步').click()
  await expect(button('完成')).toBeDisabled()
  assert.equal(posts.length, 0)
  await p.locator('.setup-zero input').check()
  await button('完成').click()
  await expect(p.locator('.cw-board')).toContainText('31.20')
  await expect(p.locator('.cw-credit')).toContainText('資料來源：臺灣銀行')
  assert.equal(posts.length, 1)
  await p.goto(app + '/app/appearance')
  await heading('看板外觀')
  await p.getByLabel('顯示資料來源').uncheck()
  await expect(p.locator('.cw-credit')).toHaveCount(0)
  await expect(p.locator('.sync-label')).toHaveText('已儲存')
  assert.equal(store.pub.look.showCredit, false)
  await p.reload()
  await expect(p.getByLabel('顯示資料來源')).not.toBeChecked()
  await expect(p.locator('.cw-credit')).toHaveCount(0)
  await p.getByLabel('顯示資料來源').check()
  await expect(p.locator('.sync-label')).toHaveText('已儲存')
  await expect(p.locator('.cw-credit')).toContainText('資料來源：臺灣銀行')
  await button('顯示看板').click()
  await expect(p.locator('.cw-credit')).toContainText('資料來源：臺灣銀行')
  await button('設定').click()
  await noBilling()
  await button('USD 降低店價').click()
  await expect(p.locator('.sync-label')).toHaveText('已儲存')
  assert.equal(posts.length, 2)
  await button('顯示看板').click()
  await p.reload()
  await expect(p.locator('.cw-board')).toContainText('31.19')
  await p.goto(app + '/app/billing')
  await heading('帳號與設定')
  await noBilling()
  await button('登出').click()
  await heading('登入商家帳號')
  await p.goto(app + '/pair#ABCDEFGHIJKL')
  await p.getByLabel('Email').fill(owner)
  await button('忘記密碼？').click()
  await heading('驗證電子郵件')
  assert(merchantRecoveryRequested)
  await p.getByLabel('驗證碼').fill('10101010')
  await button('驗證信箱').click()
  await heading('設定登入密碼')
  await p.locator('input[type=password]').fill('local-fixture-updated')
  await button('更新密碼').click()
  await expect(p.getByRole('dialog').locator('.pair-code')).toHaveValue('ABCD EFGH IJKL')
  await noBilling()
  await p.goto(app + '/admin')
  await login(owner, 'local-fixture-updated')
  await expect(p.getByRole('alert')).toContainText('沒有管理權限')
  assert.equal(enrolls, 0)
  assert.equal(primary.admins, 0)
  await button('首次設定／忘記密碼').click()
  await heading('管理員驗證信箱')
  await expect(p.getByLabel('公司名稱')).toHaveCount(0)
  await p.getByLabel('Email').fill(reviewer)
  await button('寄送驗證信').click()
  await heading('驗證電子郵件')
  assert(adminRecoveryRequested)
  await expect(p.locator('main')).toContainText('密碼設定驗證碼')
  await p.getByLabel('驗證碼').fill('00000000')
  await button('驗證信箱').click()
  await expect(p.getByRole('alert')).toContainText('驗證碼未通過')
  await heading('驗證電子郵件')
  failAdminAccessOnce = true
  const beforeVerify = emailVerifications, beforeLogout = authLogouts
  await p.getByLabel('驗證碼').fill('12345678')
  await button('驗證信箱').click()
  await heading('信箱已驗證')
  await expect(p.getByRole('alert')).toContainText('暫時無法確認管理員權限')
  await expect(p.getByLabel('驗證碼')).toHaveCount(0)
  assert.equal(emailVerifications, beforeVerify + 1)
  assert.equal(authLogouts, beforeLogout)
  await button('重試權限檢查').click()
  await heading('設定登入密碼')
  assert.equal(emailVerifications, beforeVerify + 1)
  assert.equal(authLogouts, beforeLogout)
  assert.equal(primary.admins, 0)
  await p.locator('input[type=password]').fill('local-fixture-admin')
  await button('更新密碼').click()
  await heading('設定驗證器')
  assert.equal(passwords.get(reviewer), 'local-fixture-admin')
  await expect(p.locator('.au-enroll img')).toBeVisible()
  assert.equal(enrolls, 1)
  assert.equal(primary.admins, 0)
  await p.getByLabel('驗證碼').fill('111111')
  await button('驗證並登入').click()
  await heading('平台管理中心')
  await expect(p.locator('body')).toContainText(store.company)
  assert.equal(primary.admins, 1)
  const management = p.locator('section.au-members[aria-label="管理員管理"]')
  await expect(management).toContainText('2 位管理員')
  await testSecondAdmin()
  await management.getByRole('button',{name:'新增管理員'}).click()
  await management.getByLabel('管理員 Email').fill('new-admin@example.test')
  await management.getByLabel('管理員權限').selectOption('viewer')
  await management.getByRole('button',{name:'建立並寄送邀請'}).click()
  const newAdmin=management.locator('.au-item').filter({hasText:'new-admin@example.test'})
  await expect(newAdmin).toContainText('唯讀管理員')
  await expect(newAdmin).toContainText('待啟用')
  await expect(management).toContainText('邀請信已交付寄送服務')
  assert.equal(adminInviteSends,1)
  adminMail='failed'
  await newAdmin.getByRole('button',{name:'重新寄送邀請'}).click()
  await expect(management).toContainText('邀請信未能寄送')
  adminMail='accepted'
  await newAdmin.getByRole('button',{name:'重新寄送邀請'}).click()
  await expect(management).toContainText('邀請信已交付寄送服務')
  assert.equal(adminInviteSends,3)
  await newAdmin.getByRole('button',{name:'設定權限'}).click()
  await newAdmin.getByLabel('新權限').selectOption('admin')
  await newAdmin.getByRole('button',{name:'確認變更權限'}).click()
  await expect(newAdmin).toContainText('一般管理員')
  await newAdmin.getByRole('button',{name:'取消邀請'}).click()
  await newAdmin.getByRole('button',{name:'確認取消邀請'}).click()
  await expect(newAdmin).toHaveCount(0)
  const existingAdmin=management.locator('.au-item').filter({hasText:'existing-admin@example.test'})
  await existingAdmin.getByRole('button',{name:'移除',exact:true}).click()
  await existingAdmin.getByRole('button',{name:'確認移除管理員'}).click()
  await expect(existingAdmin).toHaveCount(0)
  await expect(management.locator('.au-item').filter({hasText:reviewer}).getByRole('button')).toHaveCount(0)
  await expect(button('立即更新')).toBeEnabled()
  const png = await p.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 120; canvas.height = 30
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0,0,120,30)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const oldBanner = bannerVersion
  await p.locator('.au-banner input[type=file]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await expect(button('儲存 Banner')).toBeDisabled()
  await p.getByLabel('已確認可使用此圖檔').check()
  await button('儲存 Banner').click()
  await expect(p.locator('.au-banner')).toContainText('已儲存，可開放商家使用')
  assert.notEqual(bannerVersion,oldBanner)
  await button('移除 Banner').click()
  await button('確認移除').click()
  await expect(p.locator('.au-banner')).toContainText('已移除 Banner')
  assert.equal(bannerVersion,null)
  await button('新增商家').click()
  await p.getByLabel('公司名稱').fill('新商家')
  await p.getByLabel('聯絡人').fill('測試聯絡人')
  await p.getByLabel('Email', {exact:true}).fill('invite@example.test')
  await p.getByLabel('裝置上限（含管理裝置）').fill('8')
  await button('建立並核准').click()
  await expect(p.locator('.au-item').filter({hasText:'新商家'})).toContainText('已核准 · 待啟用 · 上限 8 台')
  assert.equal(invitations.length,1)
  assert.equal(invitations[0].limit,8)
  await button('取消邀請').click()
  await button('確認取消邀請').click()
  await expect(p.locator('.au-item').filter({hasText:'新商家'})).toHaveCount(0)
  assert.equal(invitations.length,0)
  await noBilling()
  await adminSignOut(p)
  primary.user.factors = [{ id: 'mock-factor', factor_type: 'totp', status: 'verified' }]
  await p.goto(app + '/admin')
  await login(reviewer, 'local-fixture-admin')
  await heading('雙重驗證')
  await expect(p.locator('.au-enroll')).toHaveCount(0)
  assert.equal(primary.admins, 1)
  assert.equal(enrolls, 1)
  await p.getByLabel('驗證碼').fill('111111')
  await button('驗證並登入').click()
  await expect(p.locator('body')).toContainText(store.company)
  assert.equal(primary.admins, 2)
  await button('新增商家').click()
  await p.getByLabel('公司名稱').fill('受邀商家')
  await p.getByLabel('聯絡人').fill('林小姐')
  await p.getByLabel('Email', {exact:true}).fill('invite@example.test')
  await p.getByLabel('裝置上限（含管理裝置）').fill('9')
  await button('建立並核准').click()
  await expect(p.locator('body')).toContainText('已核准 · 待啟用 · 上限 9 台')
  // Start a fresh authenticated session after the server changes the role.
  // Verify the actual DOM, including all write actions, after MFA.
  await adminSignOut(p)
  primary.adminRole = 'viewer'
  await p.goto(app + '/admin')
  await login(reviewer, 'local-fixture-admin')
  await heading('雙重驗證')
  await p.getByLabel('驗證碼').fill('111111')
  await button('驗證並登入').click()
  await expect(p.locator('.au-current-role')).toContainText('唯讀管理員')
  await expect(p.locator('[aria-label="匯率來源"]')).toBeVisible()
  await expect(p.locator('[aria-label="平台設定"]')).toBeVisible()
  const permissionsUI = await p.evaluate(() => ({
    role: document.querySelector('.au-current-role')?.textContent,
    adminPanels: document.querySelectorAll('section.au-members').length,
    writeButtons: Array.from(document.querySelectorAll('button')).map(b=>b.textContent.trim())
      .filter(text=>['新增管理員','新增商家','立即更新','更換圖片','上傳圖片','移除 Banner','設定權限','確認更新'].includes(text)),
    readPanels: !!document.querySelector('[aria-label="匯率來源"]') && !!document.querySelector('[aria-label="平台設定"]'),
  }))
  console.log('Read-only UI:', JSON.stringify(permissionsUI))
  assert.equal(permissionsUI.adminPanels,0)
  assert.deepEqual(permissionsUI.writeButtons,[])
  assert.equal(permissionsUI.readPanels,true)
  await adminSignOut(p)
  await p.goto(app + '/signup?invite=1')
  await heading('啟用商家帳號')
  await expect(p.getByLabel('公司名稱')).toHaveCount(0)
  await p.getByLabel('Email').fill('invite@example.test')
  await button('寄送驗證信').click()
  await heading('驗證電子郵件')
  await p.getByLabel('驗證碼').fill('12345678')
  await button('驗證信箱').click()
  await heading('設定登入密碼')
  await p.locator('input[type=password]').fill('merchant-fixture-pass')
  await button('設定密碼並啟用').click()
  await expect.poll(() => invitations.length).toBe(0)
  assert.equal(passwords.get('invite@example.test'),'merchant-fixture-pass')
  assert.equal(store.limit,9)
  assert.equal(store.approved,true)
  // A recipient can use the OTP that was already sent by a super-admin.
  // No browser-side request may generate a replacement OTP before verification.
  await p.goto(app+'/app/billing')
  await heading('帳號與設定')
  await button('登出').click()
  await heading('登入商家帳號')
  primary.user.factors=[]
  const invitedAdmin='received-admin@example.test'
  adminMembers.push({email:invitedAdmin,role:'viewer',status:'pending',self:false})
  otpEmail=invitedAdmin; otpType='email'
  const beforeAuthOTP=authOtpRequests
  await p.goto(app+'/admin')
  await heading('管理員登入')
  await button('收到管理員邀請').click()
  await heading('驗證電子郵件')
  await p.getByLabel('Email',{exact:true}).fill(invitedAdmin)
  await p.getByLabel('驗證碼').fill('12345678')
  await button('驗證信箱').click()
  await heading('設定登入密碼')
  assert.equal(authOtpRequests,beforeAuthOTP)
  await p.locator('input[type=password]').fill('invited-admin-fixture-password')
  await button('設定密碼').click()
  await heading('設定驗證器')
  await p.getByLabel('驗證碼').fill('111111')
  await button('驗證並登入').click()
  await heading('平台管理中心')
  await expect(p.locator('.au-current-role')).toContainText('唯讀管理員')
  assert.equal(passwords.get(invitedAdmin),'invited-admin-fixture-password')
  assert.equal(authOtpRequests,beforeAuthOTP)
  await adminSignOut(p)
  primary.user.factors=[]
  const beforeLink = emailVerifications
  const linkedAdmin = 'linked-admin@example.test'
  const linkHash = 'b'.repeat(56)
  const linkUrl = app + '/admin?invite=1#token_hash=' + linkHash
  adminMembers.push({email:linkedAdmin,role:'viewer',status:'pending',self:false})
  inviteLinks.set(linkHash, linkedAdmin)
  await p.goto(linkUrl)
  await heading('管理員邀請')
  assert.equal(new URL(p.url()).hash,'')
  assert.equal(emailVerifications, beforeLink)
  assert.equal(inviteLinks.has(linkHash), true)
  await expect(p.getByLabel('驗證碼')).toHaveCount(0)
  await button('接受邀請').click()
  await heading('設定登入密碼')
  await expect(p.locator('.au-heading b')).toHaveText(linkedAdmin)
  assert.equal(emailVerifications, beforeLink+1)
  assert.equal(inviteLinks.has(linkHash), false)
  assert.equal(authOtpRequests,beforeAuthOTP)
  await p.locator('input[type=password]').fill('linked-admin-fixture-password')
  await button('設定密碼').click()
  await heading('設定驗證器')
  await p.getByLabel('驗證碼').fill('111111')
  await button('驗證並登入').click()
  await heading('平台管理中心')
  await expect(p.locator('.au-current-role')).toContainText('唯讀管理員')
  assert.equal(passwords.get(linkedAdmin),'linked-admin-fixture-password')
  await adminSignOut(p)
  // Replay of a used link falls back to code entry without generating a new code.
  await p.goto(linkUrl)
  await heading('管理員邀請')
  await button('接受邀請').click()
  await heading('驗證電子郵件')
  await expect(p.getByRole('alert')).toContainText('連結已失效')
  await expect(p.getByLabel('Email',{exact:true})).toBeVisible()
  await expect(p.getByLabel('驗證碼')).toBeVisible()
  assert.equal(emailVerifications, beforeLink+2)
  await p.goto(app+'/admin?invite=1&utm_source=invalid#token_hash=bad')
  await heading('驗證電子郵件')
  assert.equal(new URL(p.url()).hash,'')
  await expect(p.getByRole('alert')).toContainText('邀請連結不完整')
  assert.equal(emailVerifications, beforeLink+2)
  const cancelledHash = 'a'.repeat(56)
  inviteLinks.set(cancelledHash, 'cancelled-admin@example.test')
  await p.goto(app+'/admin?invite=1&utm_source=cancelled#token_hash='+cancelledHash)
  await heading('管理員邀請')
  await button('接受邀請').click()
  await expect(p.getByRole('alert')).toContainText('沒有管理權限')
  await expect(p.locator('input[type=password]')).toHaveCount(0)
  assert.equal(authOtpRequests,beforeAuthOTP)
  await testDualRoleAdmin()
  await testAdminAddsShop(true)
  await testAdminAddsShop(false)
  assert.deepEqual(errors, [])
  console.log(
    'Live UI with mocked HTTP: PKCE signup, email OTP recovery, review, missing rates, first setup, autosave, pairing, first admin email setup, isolated admin sessions, login and recovery routing, dual-role switching, admin MFA and no subscriptions passed.',
  )
} finally {
  await browser.close()
}
