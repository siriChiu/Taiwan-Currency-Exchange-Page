import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  Check,
  Copy,
  Plus,
  Eye,
  EyeOff,
  Info,
  LoaderCircle,
  LogOut,
  MailCheck,
  RefreshCw,
  Search,
  ShieldCheck,
  Store as StoreIcon,
} from 'lucide-react'
import QRCode from 'qrcode'
import type { AdminPermission, Page, Store, Text } from './types'
import { Mark } from './ui'
import { adminSession, api, client, live, logout, takeAdminInviteHash } from './live'
import { FeedStatus } from './FeedStatus'
import { PlatformBanner } from './PlatformBanner'
import { AdminMembers, roleNames } from './AdminMembers'
import './Auth.css'

type AuthProps = {
  register: boolean
  admin: boolean
  resumeAdmin?: boolean
  t: Text
  go: (p: Page) => void
  done: () => void
  onDemoRegister?: (company: string, contact: string, email: string) => void
}
type Step = 'email' | 'password' | 'code' | 'admin-link' | 'admin-access' | 'new-password' | 'register' | 'totp'
type EmailFlow = 'signup' | 'recovery' | 'admin-invite'
const EMAIL_CODE_LENGTH = 8

// The verification link can open a second tab. Save form data only while
// waiting for the same browser to complete the PKCE exchange.
const pendingKey = 'cw.live.pending-email'
type PendingEmail = {
  email: string
  company: string
  contact: string
  signup: boolean
  invited?: boolean
  admin?: boolean
  until: number
  pair: string
}
function pendingForm(): PendingEmail | null {
  try {
    const entry = JSON.parse(localStorage.getItem(pendingKey) || 'null')
    if (
      entry &&
      typeof entry.until === 'number' &&
      entry.until > Date.now() &&
      typeof entry.email === 'string' &&
      typeof entry.company === 'string' &&
      typeof entry.contact === 'string' &&
      typeof entry.signup === 'boolean'
    )
      return entry
    localStorage.removeItem(pendingKey)
  } catch {}
  return null
}
function forgetPending() {
  try {
    localStorage.removeItem(pendingKey)
  } catch {}
}

export function Auth(props: AuthProps) {
  return <Credentials key={props.admin ? 'admin' : props.register ? 'register' : 'login'} {...props} />
}

function Credentials({ register, admin, resumeAdmin, t, go, done, onDemoRegister }: AuthProps) {
  const signup = register && !admin
  const [invited, setInvited] = useState(live && signup && new URLSearchParams(location.search).get('invite') === '1')
  const receivedInvite = live && admin && new URLSearchParams(location.search).get('invite') === '1'
  const [inviteHash, setInviteHash] = useState(() => receivedInvite ? takeAdminInviteHash() : null)
  const [step, advance] = useState<Step>(inviteHash ? 'admin-link' : receivedInvite ? 'code' : signup ? 'email' : 'password')
  const [emailFlow, setEmailFlow] = useState<EmailFlow>(receivedInvite ? 'admin-invite' : signup ? 'signup' : 'recovery')
  const [resendAt, setResendAt] = useState(0)
  const [resendSeconds, setResendSeconds] = useState(0)
  const submitting = useRef(false)
  const [email, mail] = useState(''),
    [company, shop] = useState(''),
    [contact, person] = useState('')
  const [password, secret] = useState(''),
    [visible, reveal] = useState(false)
  const [otp, code] = useState(''),
    [factor, setFactor] = useState('')
  const [error, warn] = useState(inviteHash === ''
    ? t('邀請連結不完整，請改用信中的驗證碼。', 'This link is incomplete. Enter the code in the email.', '招待リンクが不完全です。メールの認証コードを入力してください。')
    : ''),
    [busy, spin] = useState(false)
  const [enrollment, enroll] = useState<{ qr: string; key: string } | null>(null)
  const [returnPair, restorePair] = useState('')
  const [resuming, setResuming] = useState(Boolean(resumeAdmin))
  const [checkExisting, setCheckExisting] = useState(false)
  const login = step === 'password',
    setPass = step === 'new-password',
    verify = step === 'code' || step === 'totp'
  const missing = live && !client
  const text = {
    email: admin ? t('管理員驗證信箱', 'Verify admin email', '管理者メール認証') : invited ? t('啟用商家帳號', 'Activate your account', '店舗アカウントの有効化') : t('註冊商家', 'Create your account', '店舗登録'),
    password: admin
      ? t('管理員登入', 'Admin sign in', '管理者ログイン')
      : t('登入商家帳號', 'Merchant sign in', '店舗ログイン'),
    code: t('驗證電子郵件', 'Verify your email', 'メールアドレスの確認'),
    'admin-link': t('管理員邀請', 'Administrator invitation', '管理者への招待'),
    'admin-access': t('信箱已驗證', 'Email verified', 'メール認証完了'),
    'new-password': t('設定登入密碼', 'Create your password', 'パスワードを設定'),
    register: invited ? t('完成帳號啟用', 'Activate account', 'アカウントを有効化') : t('完成商家申請', 'Complete registration', '登録申請の完了'),
    totp: t('雙重驗證', 'Two-factor verification', '二要素認証'),
  }
  const action = {
    email: live
      ? t('寄送驗證信', 'Send verification email', '認証メールを送信')
      : t('建立示範商家', 'Create demo account', 'デモ店舗を作成'),
    password: live
      ? t('登入', 'Sign in', 'ログイン')
      : t('進入示範帳號', 'Enter demo account', 'デモアカウントへ'),
    code: t('驗證信箱', 'Verify email', '認証する'),
    'admin-link': t('接受邀請', 'Accept invitation', '招待を承認'),
    'admin-access': t('重試權限檢查', 'Retry access check', '権限確認を再試行'),
    'new-password': admin && emailFlow === 'admin-invite'
      ? t('設定密碼', 'Set password', 'パスワードを設定')
      : signup
      ? invited ? t('設定密碼並啟用', 'Set password and activate', 'パスワードを設定して有効化') : t('設定密碼並送審', 'Set password and submit', 'パスワードを設定して申請')
      : t('更新密碼', 'Update password', 'パスワードを変更'),
    register: checkExisting ? t('繼續', 'Continue', '続ける') : t('重新提交', 'Retry registration', '申請を再送信'),
    totp: t('驗證並登入', 'Verify and sign in', '認証してログイン'),
  }
  const message = {
    email: admin ? t('使用已授權的 Email。', 'Use your authorized email.', '許可されたメールアドレスを使用してください。') : invited ? t('輸入平台邀請的 Email。', 'Enter the email invited by the platform.', '招待されたメールアドレスを入力してください。') : t(
      '僅需三項資料。驗證信箱後再設定密碼。',
      'Verify your email before creating a password.',
      'メール認証後にパスワードを設定します。',
    ),
    password: admin
      ? t('限已授權的管理員使用。', 'Authorized administrators only.', '管理者専用です。')
      : t('管理收購價與店內螢幕。', 'Manage your rates and displays.', '買取レートと画面を管理します。'),
    code: admin && emailFlow === 'admin-invite'
      ? t('輸入受邀的 Email 與邀請信中的 8 位數驗證碼。', 'Enter your invited email and the 8-digit code in your invitation email.', '招待されたメールアドレスと招待メールの8桁のコードを入力してください。')
      : emailFlow === 'recovery'
      ? t('請輸入最新「密碼設定驗證碼」郵件的 8 位數。', 'Enter the 8 digits from the latest password setup email.', '最新のパスワード設定メールに記載の8桁を入力してください。')
      : t('請輸入最新郵件的 8 位數驗證碼。', 'Enter the 8-digit code from your latest email.', '最新のメールの8桁のコードを入力してください。'),
    'admin-link': t(
      '已有商家帳號可沿用密碼。接受邀請後，請完成雙重驗證。',
      'Keep your existing merchant password. Complete two-factor verification after accepting.',
      '店舗のパスワードを引き続き使えます。招待を承認して二要素認証を行ってください。',
    ),
    'admin-access': t(
      '正在確認管理員權限。不需再次輸入驗證碼。',
      'Checking administrator access. No new verification code is needed.',
      '管理者権限を確認しています。認証コードの再入力は不要です。',
    ),
    'new-password': t(
      '請使用至少 8 個字元。',
      'Use at least 8 characters.',
      '8 文字以上で入力してください。',
    ),
    register: checkExisting ? t('沿用原帳號，無需變更密碼。', 'Keep your current sign-in and password.', '既存のアカウントとパスワードを使います。') : t(
      '密碼已設定，請重試提交公司資料。',
      'Your password was saved. Retry submitting company details.',
      'パスワードは保存されました。店舗情報を再送信してください。',
    ),
    totp: enrollment
      ? t(
          '用驗證器掃描，再輸入 6 位數驗證碼。',
          'Scan with your authenticator and enter its 6-digit code.',
          '認証アプリで読み取り、6 桁のコードを入力してください。',
        )
      : t(
          '輸入驗證器上的 6 位數驗證碼。',
          'Enter the 6-digit code from your authenticator.',
          '認証アプリの 6 桁のコードを入力してください。',
        ),
  }
  useEffect(() => {
    if (!resendAt) return
    const tick = () => setResendSeconds(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [resendAt])
  useEffect(() => {
    if (!live || !client || !['/signup', '/login', '/admin'].includes(location.pathname.replace(/\/$/, '')))
      return
    const form = pendingForm()
    const params = new URLSearchParams(location.search)
    const authCode = params.get('code')
    if (!authCode && !params.has('error') && !location.hash.startsWith('#error=')) return
    history.replaceState(null, '', location.pathname)
    const retry = t(
      '請用原瀏覽器開啟最新的驗證信，或重新寄送。',
      'Open the latest link in the same browser or request another email.',
      '同じブラウザで最新のメールを開くか、再送信してください。',
    )
    if (!authCode || !form || form.signup !== signup || Boolean(form.admin) !== admin) {
      warn(retry)
      return
    }
    const flowId = params.get('sb_flow_id')
    const auth = client.auth
    spin(true)
    void auth
      .exchangeCodeForSession(authCode, flowId ? { flowId } : undefined)
      .then(async ({ data, error }) => {
        if (error) throw error
        if (!data.user.email || data.user.email.toLowerCase() !== form.email) {
          await auth.signOut({ scope: 'local' })
          throw Error('invalid')
        }
        mail(form.email)
        shop(form.company)
        person(form.contact)
        setInvited(signup && Boolean(form.invited))
        if (!signup && /^[A-Z0-9]{12}$/.test(form.pair)) restorePair(form.pair)
        forgetPending()
        if (admin) await finishAdminEmail(auth, data.session?.access_token)
        else await finishShopEmail(data.session?.access_token, form)
      })
      .catch(() => warn(retry))
      .finally(() => spin(false))
  }, [])
  async function finishShopEmail(token?: string, form?: PendingEmail) {
    if (!signup) { advance('new-password'); return }
    // Signup and recovery are separate. Never replace a platform password
    // just to add a merchant membership. A failed lookup can be retried.
    setCheckExisting(true)
    advance('register')
    if (!await adminSession(token)) {
      setCheckExisting(false)
      advance('new-password')
      return
    }
    if (form?.invited ?? invited) await api('/register/invited', 'POST', {}, token)
    else await api('/register', 'POST', {
      email: form?.email ?? email.trim().toLowerCase(),
      company: form?.company ?? company.trim(), contact: form?.contact ?? contact.trim(),
    }, token)
    done()
  }
  async function requireAdminAccess(accessToken?: string) {
    const access = await api<{ allowed: boolean; hasMerchant?: boolean }>('/admin/access', 'GET', undefined, accessToken)
    if (access?.allowed !== true) throw Error('forbidden')
    return access
  }
  // An OTP is consumed once GoTrue accepts it. A subsequent Worker/network
  // failure is NOT an OTP failure, and must not discard a verified session.
  // Retrying this step does not grant any access: only the Worker can claim
  // the invited identity and all admin data still requires AAL2.
  async function finishAdminEmail(auth: NonNullable<typeof client>['auth'], accessToken?: string) {
    advance('admin-access')
    forgetPending()
    code('')
    try {
      const access = await requireAdminAccess(accessToken)
      if (access.hasMerchant && emailFlow === 'admin-invite') {
        await startAdminMfa(auth, true)
        return
      }
      advance('new-password')
    } catch (e) {
      if (e instanceof Error && (e.message === 'forbidden' || e.message === 'unverified')) {
        await auth.signOut({ scope: 'local' }).catch(() => {})
        advance('email')
        warn(t('這個帳號沒有管理權限。', 'Administrator access required.', '管理者権限が必要です。'))
      } else {
        warn(t(
          '信箱已驗證，但暫時無法確認管理員權限。請重試。',
          'Email verified, but administrator access could not be checked. Please retry.',
          'メール認証は完了しましたが、管理者権限を確認できません。再試行してください。',
        ))
      }
    }
  }
  useEffect(() => {
    if (!admin || !resumeAdmin || !client) return
    const auth = client.auth
    let active = true
    void adminSession().then(async access => {
      if (!active) return
      if (access === 'verified') done()
      else if (access === 'mfa') await startAdminMfa(auth, true)
      else warn(t('這個帳號沒有管理權限。', 'Administrator access required.', '管理者権限が必要です。'))
    }).catch(() => {
      if (active) warn(t('請重新登入管理中心。', 'Please sign in again.', '再度ログインしてください。'))
    }).finally(() => { if (active) setResuming(false) })
    return () => { active = false }
  }, [])
  async function startAdminMfa(auth: NonNullable<typeof client>['auth'], continuing = false) {
    try {
      if (!continuing) await requireAdminAccess()
      const factors = await auth.mfa.listFactors()
      if (factors.error) throw factors.error
      const totp = factors.data.totp.find((f) => f.status === 'verified')
      if (totp) {
        enroll(null)
        setFactor(totp.id)
      } else {
        // Never remove or replace a verified factor. Clear only this
        // application's own interrupted first-time enrollment.
        const friendlyName = 'Corewise Currency'
        for (const factor of factors.data.all) {
          if (
            factor.factor_type === 'totp' &&
            factor.status === 'unverified' &&
            factor.friendly_name === friendlyName
          ) {
            const removed = await auth.mfa.unenroll({ factorId: factor.id })
            if (removed.error) throw removed.error
          }
        }
        const started = await auth.mfa.enroll({ factorType: 'totp', friendlyName, issuer: 'Corewise' })
        if (started.error) throw started.error
        const qr = await QRCode.toDataURL(started.data.totp.uri, { width: 320, margin: 4 })
        enroll({ qr, key: started.data.totp.secret })
        setFactor(started.data.id)
      }
    } catch (e) {
      await auth.signOut({ scope: 'local' }).catch(() => {})
      if (e instanceof Error && e.message === 'invite_verification_required') {
        setEmailFlow('admin-invite')
        code('')
        advance('code')
        warn(t('首次啟用請使用管理員邀請信中的連結或驗證碼。', 'Use the link or code in the admin invitation.', '管理者の招待メールを確認してください。'))
        return
      }
      advance('password')
      warn(
        e instanceof Error && e.message === 'forbidden'
          ? t('這個帳號沒有管理權限。', 'Administrator access required.', '管理者権限が必要です。')
          : t(
              '暫時無法啟動雙重驗證，請稍後重試。',
              'Could not start two-factor verification. Please try again.',
              '二要素認証を開始できません。もう一度お試しください。',
            ),
      )
      return
    }
    code('')
    advance('totp')
  }
  async function handle(event: FormEvent, recover = false, resend = false) {
    event.preventDefault()
    if (submitting.current || (resend && Date.now() < resendAt)) return
    const addr = email.trim().toLowerCase()
    warn('')
    if (step === 'email' && !admin && !invited && (!company.trim() || !contact.trim())) {
      warn(
        t(
          '請輸入公司名稱及聯絡人。',
          'Enter a company name and contact.',
          '会社名と担当者を入力してください。',
        ),
      )
      return
    }
    if (!live) {
      if (signup && onDemoRegister) onDemoRegister(company.trim(), contact.trim(), addr)
      else done()
      return
    }
    if (!client) return
    submitting.current = true
    spin(true)
    try {
      const auth = client.auth
      if (step === 'admin-link') {
        // Only exchange the one-time credential on explicit acceptance. A mail
        // scanner or link preview must not sign in or consume the invitation.
        if (!inviteHash) { advance('code'); return }
        const { data, error } = await auth.verifyOtp({ token_hash: inviteHash, type: 'email' })
        if (error) {
          if (!error.status || error.status === 429 || error.status >= 500) throw error
          setInviteHash(null)
          advance('code')
          warn(t(
            '連結已失效或已使用。請確認是最新的邀請信，或重新寄送。',
            'This link is invalid or already used. Check the latest invitation or request a new email.',
            'リンクが無効または使用済みです。最新の招待メールを確認するか、再送信してください。',
          ))
          return
        }
        setInviteHash(null)
        const verifiedEmail = data.user?.email?.trim().toLowerCase()
        if (!verifiedEmail || !data.session?.access_token ||
            data.session.user.email?.toLowerCase() !== verifiedEmail) {
          if (data.session) await auth.signOut({ scope: 'local' }).catch(() => {})
          advance('code')
          warn(t('無法確認受邀信箱，請改用驗證碼。', 'Could not verify the invited email. Use the code instead.', '招待先を確認できません。認証コードを使用してください。'))
          return
        }
        mail(verifiedEmail)
        await finishAdminEmail(auth, data.session.access_token)
        return
      }
      if (step === 'email' || recover || resend) {
        if (!addr) {
          warn(t('請先填寫 Email。', 'Enter your email first.', 'メールアドレスを入力してください。'))
          return
        }
        const flow = recover ? 'recovery' : emailFlow
        const redirectTo = location.origin + (admin ? '/admin' : signup ? '/signup' : '/login')
        // A password setup/reset for an existing account is a recovery
        // challenge, not a registration or magic-link challenge. Supabase
        // sends a distinct recovery email and verifies it with its matching
        // recovery type. A new invited admin can still use email signup.
        const { error } = flow === 'recovery'
          ? await auth.resetPasswordForEmail(addr, { redirectTo })
          : await auth.signInWithOtp({ email: addr, options: { shouldCreateUser: true, emailRedirectTo: redirectTo } })
        if (error) throw error
        setEmailFlow(flow)
        setResendAt(Date.now() + 60_000)
        setResendSeconds(60)
        const pair =
          location.pathname === '/pair' && /^#[A-Z0-9]{12}$/.test(location.hash)
            ? location.hash.slice(1)
            : ''
        try {
          localStorage.setItem(
            pendingKey,
            JSON.stringify({
              email: addr,
              signup,
              invited,
              admin,
              company: company.trim(),
              contact: contact.trim(),
              until: Date.now() + 3600000,
              pair,
            } satisfies PendingEmail),
          )
        } catch {}
        mail(addr)
        code('')
        secret('')
        reveal(false)
        advance('code')
        return
      }
      if (step === 'admin-access') {
        await finishAdminEmail(auth)
        return
      }
      if (step === 'code') {
        const { data, error } = await auth.verifyOtp({
          email: addr, token: otp, type: emailFlow === 'recovery' ? 'recovery' : 'email',
        })
        if (error) throw error
        forgetPending()
        code('')
        if (admin) await finishAdminEmail(auth, data.session?.access_token)
        else await finishShopEmail(data.session?.access_token)
        return
      }
      if (step === 'register' && checkExisting) {
        await finishShopEmail()
        return
      }
      if (setPass) {
        const current = await auth.getSession()
        if (current.error || current.data.session?.user.email?.toLowerCase() !== addr)
          throw Error('unauthorized')
        const { error } = await auth.updateUser({ password })
        if (error) throw error
        secret('')
        if (admin) {
          await startAdminMfa(auth)
          return
        }
        if (!signup) {
          if (returnPair) {
            location.replace('/pair#' + returnPair)
            return
          }
          done()
          return
        }
        advance('register')
      }
      if (step === 'register' || setPass) {
        if (invited) await api('/register/invited', 'POST', {})
        else await api('/register', 'POST', { company: company.trim(), contact: contact.trim(), email: addr })
        done()
        return
      }
      if (login) {
        const { error } = await auth.signInWithPassword({ email: addr, password })
        if (error) throw error
        secret('')
        reveal(false)
        if (!admin) {
          done()
          return
        }
        await startAdminMfa(auth)
      } else if (step === 'totp') {
        const { error } = await auth.mfa.challengeAndVerify({ factorId: factor, code: otp })
        if (error) throw error
        code('')
        enroll(null)
        done()
      }
    } catch (ex) {
      if (ex instanceof TypeError)
        warn(
          t(
            '連線中斷，請檢查網路後再試。',
            'Connection lost. Please try again.',
            '通信に失敗しました。もう一度お試しください。',
          ),
        )
      else if (step === 'admin-link')
        warn(t('暫時無法驗證連結，請稍後重試或改用驗證碼。', 'Unable to verify the link right now. Try again later or use the code.', 'リンクを確認できません。後ほど再試行するか、認証コードを使用してください。'))
      else if (ex instanceof Error && ex.message === 'not_invited')
        warn(t('找不到此 Email 的商家邀請，請聯絡平台管理員。', 'No invitation for this email. Contact the platform administrator.', 'このメールへの招待がありません。管理者にお問い合わせください。'))
      else if (resend)
        warn(t('暫時無法寄送，請稍後重試。', 'Could not send another email. Please try again later.', '再送信できません。しばらくしてからお試しください。'))
      else if (step === 'code')
        warn(t('驗證碼未通過。請確認是最新郵件的 8 位數，或重新寄送。', 'Code not accepted. Check the 8 digits in the latest email or resend.', 'コードを確認できません。最新メールの8桁を確認するか、再送信してください。'))
      else if (verify)
        warn(t('驗證器代碼未通過，請輸入目前的 6 位數。', 'Authenticator code not accepted. Enter the current 6 digits.', '認証アプリの現在の6桁を入力してください。'))
      else if (login && !recover)
        warn(
          t(
            '請檢查信箱與密碼，或稍後再試。',
            'Check your email and password or try again later.',
            'メールアドレスとパスワードをご確認ください。',
          ),
        )
      else if (setPass)
        warn(
          t(
            '請確認密碼強度及申請狀態，稍後再試。',
            'Check password strength or try submitting again.',
            'パスワードの強度を確認し、再度お試しください。',
          ),
        )
      else
        warn(
          t(
            '目前無法完成要求，請稍後重試。',
            'Cannot complete your request. Please try again.',
            'しばらくしてから再度お試しください。',
          ),
        )
    } finally {
      submitting.current = false
      spin(false)
    }
  }
  if (resuming) return <main className="cw-auth" role="status">{t('正在確認管理員身分', 'Checking administrator access', '管理者権限を確認しています')}</main>
  return (
    <main className="cw-auth">
      <section className="panel au-card">
        <div className="au-brand">
          <Mark size={44} />
          <span>
            Corewise<small>Currency</small>
          </span>
        </div>
        <div key={step} className="au-heading">
          {(verify || step === 'admin-link') && (step === 'totp' ? <ShieldCheck size={26} /> : <MailCheck size={26} />)}
          <h1>
            {enrollment ? t('設定驗證器', 'Set up your authenticator', '認証アプリを設定') : text[step]}
          </h1>
          <p>
            {!live
              ? t(
                  '本機示範，請勿輸入真實個人資料。',
                  'Local demo. Do not enter personal information.',
                  'ローカルデモです。個人情報は入力しないでください。',
                )
              : message[step]}
          </p>
          {(verify || step === 'admin-access' || (setPass && admin && emailFlow === 'admin-invite')) &&
            !(step === 'code' && admin && emailFlow === 'admin-invite') && <b>{email}</b>}
        </div>
        {missing && (
          <p className="au-error" role="alert">
            <Info size={18} />
            {t(
              '請檢查 Supabase 連線設定',
              'Check Supabase settings.',
              'Supabase の設定を確認してください。',
            )}
          </p>
        )}
        {!missing && (
          <form onSubmit={handle} aria-busy={busy}>
            {step === 'email' && !admin && !invited && (
              <>
                <label>
                  {t('公司名稱', 'Company name', '会社名')}
                  <input
                    className="field"
                    required
                    maxLength={80}
                    autoComplete={live ? 'organization' : 'off'}
                    value={company}
                    onChange={(e) => shop(e.target.value)}
                  />
                </label>
                <label>
                  {t('聯絡人', 'Contact name', '担当者名')}
                  <input
                    className="field"
                    required
                    maxLength={50}
                    autoComplete={live ? 'name' : 'off'}
                    value={contact}
                    onChange={(e) => person(e.target.value)}
                  />
                </label>
              </>
            )}
            {(step === 'email' || (login && live) || (step === 'code' && admin && emailFlow === 'admin-invite')) && (
              <label>
                Email
                <input
                  type="email"
                  className="field"
                  required
                  autoCapitalize="none"
                  maxLength={254}
                  autoComplete={live ? 'email' : 'off'}
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => mail(e.target.value)}
                />
              </label>
            )}
            {live && (login || setPass) && (
              <div className="au-secret">
                <label>
                  {t('密碼', 'Password', 'パスワード')}
                  <input
                    className="field"
                    type={visible ? 'text' : 'password'}
                    minLength={setPass ? 8 : 1}
                    autoComplete={login ? 'current-password' : 'new-password'}
                    required
                    value={password}
                    onChange={(e) => secret(e.target.value)}
                  />
                </label>
                <button
                  className="icon-btn"
                  type="button"
                  aria-label={t('顯示密碼', 'Show password', 'パスワードの表示')}
                  aria-pressed={visible}
                  onClick={() => reveal(!visible)}
                >
                  {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            )}
            {step === 'totp' && enrollment && (
              <div className="au-enroll">
                <img
                  src={enrollment.qr}
                  alt={t('驗證器配對碼', 'Authenticator QR code', '認証アプリの QR コード')}
                />
                <details>
                  <summary>
                    {t('手動輸入設定金鑰', 'Enter setup key manually', '設定キーを手動で入力')}
                  </summary>
                  <code>{enrollment.key}</code>
                </details>
              </div>
            )}
            {verify && (
              <label>
                {t('驗證碼', 'Verification code', '認証コード')}
                <input
                  type="text"
                  className="field au-otp"
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern={step === 'totp' ? '[0-9]{6}' : `[0-9]{${EMAIL_CODE_LENGTH}}`}
                  value={otp}
                  onChange={(e) => code(e.target.value.replace(/[^0-9]/g, '').slice(0, step === 'totp' ? 6 : EMAIL_CODE_LENGTH))}
                />
              </label>
            )}
            {error && (
              <p className="au-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? (
                <LoaderCircle className="au-busy" size={17} />
              ) : (
                <>
                  {action[step]}
                  <ArrowRight size={16} />
                </>
              )}
            </button>
            {step === 'admin-link' && (
              <button type="button" className="btn ghost" disabled={busy} onClick={() => {
                setInviteHash(null); warn(''); advance('code')
              }}>
                {t('改用驗證碼', 'Use verification code instead', '認証コードを使用')}
              </button>
            )}
            {signup && live && step === 'email' && (
              <button type="button" className="btn ghost" disabled={busy} onClick={() => { warn(''); setInvited(!invited) }}>
                {invited ? t('一般商家註冊', 'Standard registration', '通常の店舗登録') : t('已有平台邀請？啟用帳號', 'Invited? Activate account', '招待済み？アカウントを有効化')}
              </button>
            )}
            {login && live && admin && (
              <button type="button" className="btn" disabled={busy} onClick={() => {
                warn(''); secret(''); code(''); setEmailFlow('admin-invite'); advance('code')
              }}>
                {t('收到管理員邀請', 'Received an admin invitation', '管理者の招待を受け取った方')}
              </button>
            )}
            {login && live && admin && (
              <button type="button" className="btn ghost" disabled={busy} onClick={() => {
                warn('')
                secret('')
                setEmailFlow('recovery')
                advance('email')
              }}>
                {t('首次設定／忘記密碼', 'First-time setup / reset password', '初期設定・パスワード再設定')}
              </button>
            )}
            {login && live && !admin && (
              <button type="button" className="btn ghost" disabled={busy} onClick={(e) => handle(e, true)}>
                {t('忘記密碼？', 'Reset password', 'パスワードを忘れた場合')}
              </button>
            )}
            {admin && live && step === 'email' && (
              <button type="button" className="btn ghost" disabled={busy} onClick={() => {
                warn('')
                setEmailFlow(emailFlow === 'admin-invite' ? 'recovery' : 'admin-invite')
              }}>
                {emailFlow === 'admin-invite'
                  ? t('已有帳號？設定密碼', 'Existing account? Set password', '既存アカウント？パスワード設定')
                  : t('新管理員首次驗證', 'First verification for a new admin', '新規管理者の初回認証')}
              </button>
            )}
            {step === 'code' && live && (
              <button type="button" className="btn ghost" disabled={busy || resendSeconds > 0} onClick={(e) => handle(e, false, true)}>
                {t('重新寄送', 'Resend code', 'コードを再送信')}{resendSeconds > 0 ? ` (${resendSeconds}s)` : ''}
              </button>
            )}
            {(verify || step === 'admin-access' || step === 'admin-link') && (
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => {
                  if (step === 'totp' || step === 'admin-access') {
                    enroll(null)
                    void logout().catch(() => {})
                  } else forgetPending()
                  warn('')
                  code('')
                  if (admin) {
                    history.replaceState(null, '', '/admin')
                    setInviteHash(null)
                    setEmailFlow('recovery')
                  }
                  advance(signup ? 'email' : 'password')
                }}
              >
                {admin && receivedInvite && (step === 'code' || step === 'admin-link')
                  ? t('已有帳號？管理員登入', 'Already activated? Admin sign in', '設定済みの方は管理者ログイン')
                  : t('返回上一步', 'Go back', '戻る')}
              </button>
            )}
          </form>
        )}
        {!admin && (step === 'email' || login) && (
          <button className="btn ghost" disabled={busy} onClick={() => go(register ? 'login' : 'register')}>
            {signup
              ? t('已有帳號？登入', 'Sign in instead', 'ログインはこちら')
              : t('註冊新商家', 'Register your company', '店舗を登録')}
          </button>
        )}
        {admin && !verify && step !== 'admin-access' && step !== 'admin-link' && (
          <button className="btn ghost" disabled={busy} onClick={() => go('login')}>
            {t('商家登入', 'Merchant sign in', '店舗ログイン')}
          </button>
        )}
      </section>
    </main>
  )
}

type AdminProps = Pick<AuthProps, 't'> & { openShop: () => void }
type MerchantInvitation = { company: string; contact: string; email: string; limit: number }
const blankInvitation = (): MerchantInvitation => ({ company: '', contact: '', email: '', limit: 5 })

export function LiveAdmin({ t, openShop }: AdminProps) {
  const [permission, setPermission] = useState<AdminPermission | null>(null)
  const canEdit = !!permission && permission.role !== 'viewer'
  const [applying, setApplying] = useState(false)
  const [shopError, setShopError] = useState('')
  const [company, setCompany] = useState('')
  const [contact, setContact] = useState('')
  const ownShop = (email: string) => email.trim().toLowerCase() === permission?.email.toLowerCase()
  const [invites, setInvites] = useState<MerchantInvitation[]>([])
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<MerchantInvitation>(blankInvitation)
  const [cancelEmail, setCancelEmail] = useState('')
  const activationLink = location.origin + '/signup?invite=1'

  const [list, setList] = useState<Store[]>([])
  const [query, search] = useState('')
  const [message, show] = useState('')
  const [busy, pending] = useState(true)
  const [authDenied, deny] = useState(false)
  const [refresh, refreshList] = useState(0)
  const [selected, pick] = useState<Store | null>(null)
  const [limit, setLimit] = useState(1)
  const [enabled, approve] = useState(false)
  const [emblemAllowed, allow] = useState(false)
  const [error, fail] = useState('')
  const valid = Number.isSafeInteger(limit) && limit >= 1 && limit <= 100
  function onError(e: unknown) {
    const code = e instanceof Error ? e.message : ''
    if (['unauthorized', 'forbidden', 'mfa_required', 'unverified'].includes(code)) {
      deny(true)
      setPermission(null)
      setList([])
      setInvites([])
      setAdding(false)
      pick(null)
      fail('需要平台管理員與有效的雙重驗證。請重新登入。')
    } else if (code === 'not_configured') fail('請檢查 Supabase 連線設定')
    else if (code === 'conflict') fail('此 Email 已有商家或邀請，或資料已變更。請重新整理後確認。')
    else if (code === 'device_limit') fail('請先解除部分螢幕綁定，至少需保留一個管理名額。')
    else if (code === 'invalid') fail('請核對公司與裝置上限。')
    else fail('暫時無法連線，請檢查網路與後端服務。')
  }
  useEffect(() => {
    let active = true
    pending(true)
    fail('')
    show('')
    pick(null)
    setList([])
    setInvites([])
    setPermission(null)
    setShopError('')
    setApplying(false)
    Promise.all([api<Store[]>('/admin/companies'), api<MerchantInvitation[]>('/admin/invitations'), api<AdminPermission>('/admin/permissions')])
      .then(([data, invitations, permissions]) => {
        if (!active) return
        if (!Array.isArray(data) || !Array.isArray(invitations) || !permissions || !Object.hasOwn(roleNames, permissions.role)) throw Error('service_error')
        setList(data)
        setInvites(invitations)
        setPermission(permissions)
        deny(false)
      })
      .catch((e) => {
        if (active) onError(e)
      })
      .finally(() => {
        if (active) pending(false)
      })
    return () => {
      active = false
    }
  }, [refresh])
  const visible = list.filter((s) =>
    [s.company, s.email, s.contact].some((v) => v.toLowerCase().includes(query.toLowerCase().trim())),
  )
  const filteredInvites = invites.filter((s) =>
    [s.company, s.email, s.contact].some((v) => v.toLowerCase().includes(query.toLowerCase().trim())),
  )
  async function joinShop() {
    if (!permission || busy) return
    if (permission.hasMerchant) return openShop()
    if (!permission.hasMerchantInvite && (!company.trim() || !contact.trim())) {
      setShopError('請填寫公司名稱與聯絡人。')
      return
    }
    pending(true)
    setShopError('')
    try {
      if (permission.hasMerchantInvite) await api('/register/invited', 'POST', {})
      else await api('/register', 'POST', { company: company.trim(), contact: contact.trim(), email: permission.email })
      openShop()
    } catch (e) {
      const code = e instanceof Error ? e.message : ''
      if (code === 'unauthorized' || code === 'unverified') onError(e)
      else if (code === 'device_limit') setShopError('已達商家裝置上限。請先解除舊裝置。')
      else if (code === 'conflict' || code === 'forbidden' || code === 'not_invited') setShopError('商家或邀請狀態已變更，請重新整理。')
      else setShopError('暫時無法啟用商家，請重試。')
    } finally { pending(false) }
  }
  async function createMerchant(event: FormEvent) {
    event.preventDefault()
    if (!canEdit || busy || !Number.isInteger(draft.limit) || draft.limit < 1 || draft.limit > 100) return
    if (ownShop(draft.email)) {
      fail(permission?.hasMerchant ? '已經有商家帳號，請點「商家後台」。' : '請用頁首的商家按鈕，自己的商家須由其他管理員核准。')
      return
    }
    pending(true)
    fail('')
    show('')
    try {
      const created = await api<MerchantInvitation>('/admin/invitations', 'POST', draft)
      setInvites((rows) => [created, ...rows])
      show('已核准 ' + created.company + '，請提供啟用連結給商家。')
      setAdding(false)
      setDraft(blankInvitation())
      search('')
    } catch (e) { onError(e) }
    finally { pending(false) }
  }
  async function copyActivation() {
    try {
      await navigator.clipboard.writeText(activationLink)
      show('已複製商家啟用連結。')
    } catch {
      show('請複製啟用網址：' + activationLink)
    }
  }
  async function cancelInvitation(email: string) {
    if (!canEdit || busy) return
    pending(true)
    fail('')
    show('')
    try {
      await api('/admin/invitations', 'DELETE', { email })
      setInvites((rows) => rows.filter((row) => row.email !== email))
      setCancelEmail('')
      show('已取消商家邀請。')
    } catch (e) { onError(e) }
    finally { pending(false) }
  }
  async function commit() {
    if (!canEdit || !selected || !valid || busy) return
    pending(true)
    fail('')
    show('')
    try {
      const updated = await api<Store>('/admin/companies/' + encodeURIComponent(selected.email), 'PATCH', {
        ...(enabled !== selected.approved ? { approved: enabled } : {}),
        ...(limit !== selected.limit ? { limit } : {}),
        ...(emblemAllowed !== !!selected.emblemAllowed ? { emblemAllowed } : {}),
      })
      setList((rows) => rows.map((old) => (old.email === selected.email ? updated : old)))
      show('已更新 ' + updated.company + ' 的商家設定。')
      pick(null)
    } catch (e) {
      onError(e)
    } finally {
      pending(false)
    }
  }
  const invalidCap = !!selected && limit <= selected.devices.filter((d) => d.type === 'display').length
  return (
    <section className="cw-liveadmin">
      <div className="page-heading">
        <h1>{t('平台管理中心', 'Administration', '管理者画面')}</h1>
        <div className="actions">
          <button
            className="icon-btn"
            aria-label="重新整理"
            disabled={busy}
            onClick={() => refreshList((n) => n + 1)}
          >
            <RefreshCw size={18} />
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={async () => {
              try {
                await logout()
                location.replace('/admin')
              } catch (e) {
                onError(e)
              }
            }}
          >
            <LogOut size={16} />
            登出
          </button>
        </div>
      </div>
      {permission && <>
        <div className="au-role-switch">
          <p className="au-current-role">{roleNames[permission.role]} · {permission.email}</p>
          {permission.hasMerchant || permission.hasMerchantInvite
            ? <button className="btn" disabled={busy} onClick={joinShop}>
                <StoreIcon size={18} />{permission.hasMerchant ? t('商家後台', 'Merchant dashboard', '店舗管理') : t('啟用商家', 'Activate shop', '店舗を有効化')}
              </button>
            : <button className="btn" disabled={busy} aria-expanded={applying} onClick={() => {
                setApplying(!applying)
                setShopError('')
                setAdding(false)
              }}><StoreIcon size={18} />{t('申請商家', 'Apply for a shop', '店舗を申請')}</button>}
        </div>
        {applying && !permission.hasMerchant && !permission.hasMerchantInvite && <form className="au-create" onSubmit={e => {
          e.preventDefault()
          void joinShop()
        }}>
          <p className="muted">沿用此帳號與密碼，由其他管理員審核。</p>
          <label>公司名稱<input className="field" required maxLength={80} value={company} onChange={e => setCompany(e.target.value)} /></label>
          <label>聯絡人<input className="field" required maxLength={80} value={contact} onChange={e => setContact(e.target.value)} /></label>
          <div className="actions">
            <button className="btn" type="button" disabled={busy} onClick={() => { setApplying(false); setShopError('') }}>取消</button>
            <button className="btn primary" type="submit" disabled={busy}>送出申請</button>
          </div>
        </form>}
        {shopError && <p className="au-error" role="alert">{shopError}</p>}
      </>}
      {permission?.role === 'super_admin' && !authDenied && <AdminMembers key={refresh} />}
      {permission && !busy && !authDenied && !error && <FeedStatus readOnly={!canEdit} />}
      {permission && !authDenied && <PlatformBanner key={refresh} readOnly={!canEdit} />}
      {authDenied && (
        <button className="btn" onClick={() => location.replace('/admin')}>
          返回登入
        </button>
      )}
      {!authDenied && (
        <div className="panel au-list">
          <div className="au-summary">
            <div>
              <h2>商家管理</h2>
              <p className="muted">
                {list.length} 家公司 · {list.filter((c) => !c.approved).length} 家未核准 · {invites.length} 家待啟用
              </p>
            </div>
            {canEdit && <button className="btn primary au-add" disabled={busy} onClick={() => {
              setAdding(!adding)
              setApplying(false)
              setShopError('')
              setDraft(blankInvitation())
              fail('')
              show('')
            }}><Plus size={19} /> 新增商家</button>}
            <label>
              <Search size={16} />
              <input
                className="field"
                type="search"
                aria-label="搜尋商家"
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="商家、信箱或聯絡人"
              />
            </label>
          </div>
          {canEdit && adding && (
            <form className="au-create" onSubmit={createMerchant}>
              <h3>新增並核准商家</h3>
              <label>公司名稱<input className="field" required maxLength={80} value={draft.company} onChange={(e) => setDraft({ ...draft, company: e.target.value })} /></label>
              <label>聯絡人<input className="field" required maxLength={80} value={draft.contact} onChange={(e) => setDraft({ ...draft, contact: e.target.value })} /></label>
              <label>Email<input className="field" type="email" required maxLength={254} autoCapitalize="none" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></label>
              <label>裝置上限（含管理裝置）<input className="field" type="number" min={1} max={100} required value={draft.limit || ''} onChange={(e) => setDraft({ ...draft, limit: Number(e.target.value) })} /></label>
              <p className="muted">建立後直接核准。商家須驗證信箱，既有管理員可沿用原密碼。</p>
              <div className="actions">
                <button className="btn" type="button" disabled={busy} onClick={() => setAdding(false)}>取消</button>
                <button className="btn primary" type="submit" disabled={busy}><Check size={16} /> 建立並核准</button>
              </div>
            </form>
          )}
          {busy && (
            <div role="status">
              <LoaderCircle className="au-busy" size={19} /> 更新中
            </div>
          )}
          {message && (
            <p role="status" className="accent">
              {message}
            </p>
          )}
          {!!error && (
            <p className="au-error" role="alert">
              {error}
            </p>
          )}
          {!busy && !error && visible.length === 0 && filteredInvites.length === 0 && <p className="muted">沒有符合條件的公司。</p>}
          {filteredInvites.map((c) => (
            <div key={'invite:' + c.email} className="au-item">
              <div className="au-summary">
                <div>
                  <strong>{c.company}</strong>
                  <p className="muted">{c.contact} · {c.email}</p>
                  <p className="accent">已核准 · 待啟用 · 上限 {c.limit} 台</p>
                </div>
                <div className="actions au-invite-actions">
                  <button className="btn" onClick={copyActivation}><Copy size={16} /> 複製啟用連結</button>
                  {canEdit && <button className="btn ghost" disabled={busy} onClick={() => setCancelEmail(c.email)}>取消邀請</button>}
                </div>
              </div>
              {canEdit && cancelEmail === c.email && <div className="au-edit">
                <p>取消後，此商家不會自動核准。</p>
                <div className="actions">
                  <button className="btn" disabled={busy} onClick={() => setCancelEmail('')}>返回</button>
                  <button className="btn" disabled={busy} onClick={() => cancelInvitation(c.email)}>確認取消邀請</button>
                </div>
              </div>}
            </div>
          ))}
          {visible.map((c) => (
            <div key={c.email} className="au-item">
              <div className="au-summary">
                <div>
                  <strong>{c.company}</strong>
                  <p className="muted">
                    {c.contact} · {c.email}
                  </p>
                  <p className="muted">
                    {c.approved ? '已核准' : '未核准'} · 登入裝置 {c.devices.length}／{c.limit} 台
                  </p>
                </div>
                {ownShop(c.email) && <span className="muted">本人商家 · 由其他管理員管理</span>}
                {canEdit && !ownShop(c.email) && <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    pick(c)
                    setLimit(c.limit)
                    approve(c.approved)
                    allow(!!c.emblemAllowed)
                    show('')
                    fail('')
                  }}
                >
                  管理
                </button>}
              </div>
              {canEdit && !ownShop(c.email) && selected?.email === c.email && (
                <div className="au-edit">
                  <label>
                    同時登入上限
                    <input
                      type="number"
                      min={1}
                      max={100}
                      className="field"
                      value={limit || ''}
                      onChange={(e) => setLimit(+e.target.value)}
                    />
                  </label>
                  <label>
                    <input type="checkbox" checked={enabled} onChange={(e) => approve(e.target.checked)} />
                    核准此商家
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={emblemAllowed}
                      onChange={(e) => allow(e.target.checked)}
                    />
                    允許使用臺灣銀行行徽
                  </label>
                  <p className="muted">
                    {c.emblemAllowed && !emblemAllowed
                      ? '儲存後會關閉目前和歷史版本的行徽。再次開放後，商家須重新勾選。'
                      : '可預先開放。平台備妥授權圖檔後，商家可自行選擇是否顯示。'}
                  </p>
                  {(!valid || invalidCap) && (
                    <p className="au-error">上限須介於 1 到 100，並保留至少一個管理名額。</p>
                  )}
                  {c.approved && !enabled && <p className="au-error">取消核准後商家將無法繼續使用看板。</p>}
                  <div className="actions">
                    <button className="btn" disabled={busy} onClick={() => pick(null)}>
                      取消
                    </button>
                    <button
                      className="btn primary"
                      disabled={
                        !valid ||
                        invalidCap ||
                        busy ||
                        (enabled === c.approved && limit === c.limit && emblemAllowed === !!c.emblemAllowed)
                      }
                      onClick={commit}
                    >
                      <Check size={16} />
                      確認更新
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {authDenied && (
        <p role="alert" className="au-error">
          {error}
        </p>
      )}
    </section>
  )
}
