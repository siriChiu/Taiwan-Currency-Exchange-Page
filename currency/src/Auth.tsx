import { useEffect, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Info,
  LoaderCircle,
  LogOut,
  MailCheck,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react'
import type { Page, Store, Text } from './types'
import { Mark } from './ui'
import { api, client, live, logout } from './live'
import './Auth.css'

type AuthProps = {
  register: boolean
  admin: boolean
  t: Text
  go: (p: Page) => void
  done: () => void
  onDemoRegister?: (company: string, contact: string, email: string) => void
}
type Step = 'email' | 'password' | 'code' | 'new-password' | 'register' | 'totp'

export function Auth(props: AuthProps) {
  return <Credentials key={props.admin ? 'admin' : props.register ? 'register' : 'login'} {...props} />
}

function Credentials({ register, admin, t, go, done, onDemoRegister }: AuthProps) {
  const signup = register && !admin
  const [step, advance] = useState<Step>(signup ? 'email' : 'password')
  const [email, mail] = useState(''),
    [company, shop] = useState(''),
    [contact, person] = useState('')
  const [password, secret] = useState(''),
    [visible, reveal] = useState(false)
  const [otp, code] = useState(''),
    [factor, setFactor] = useState('')
  const [error, warn] = useState(''),
    [busy, spin] = useState(false)
  const login = step === 'password',
    setPass = step === 'new-password',
    verify = step === 'code' || step === 'totp'
  const missing = live && !client
  const text = {
    email: t('註冊商家', 'Create your account', '店舗登録'),
    password: admin
      ? t('管理員登入', 'Admin sign in', '管理者ログイン')
      : t('登入商家帳號', 'Merchant sign in', '店舗ログイン'),
    code: t('驗證電子郵件', 'Verify your email', 'メールアドレスの確認'),
    'new-password': t('設定登入密碼', 'Create your password', 'パスワードを設定'),
    register: t('完成商家申請', 'Complete registration', '登録申請の完了'),
    totp: t('雙重驗證', 'Two-factor verification', '二要素認証'),
  }
  const action = {
    email: live
      ? t('寄送驗證碼', 'Send code', '認証コードを送信')
      : t('建立示範商家', 'Create demo account', 'デモ店舗を作成'),
    password: live
      ? t('登入', 'Sign in', 'ログイン')
      : t('進入示範帳號', 'Enter demo account', 'デモアカウントへ'),
    code: t('驗證信箱', 'Verify email', '認証する'),
    'new-password': signup
      ? t('設定密碼並送審', 'Set password and submit', 'パスワードを設定して申請')
      : t('更新密碼', 'Update password', 'パスワードを変更'),
    register: t('重新提交', 'Retry registration', '申請を再送信'),
    totp: t('驗證並登入', 'Verify and sign in', '認証してログイン'),
  }
  const message = {
    email: t(
      '僅需三項資料。驗證信箱後再設定密碼。',
      'Verify your email before creating a password.',
      'メール認証後にパスワードを設定します。',
    ),
    password: admin
      ? t('限已授權的管理員使用。', 'Authorized administrators only.', '管理者専用です。')
      : t(
          '管理收購價、看板與訂閱。',
          'Manage your rates, displays and plan.',
          '買取レート、画面、契約を管理します。',
        ),
    code: t(
      '請輸入寄到下列信箱的驗證碼。',
      'Enter the code sent to this email.',
      'メールに届いた認証コードを入力してください。',
    ),
    'new-password': t(
      '請使用至少 8 個字元。',
      'Use at least 8 characters.',
      '8 文字以上で入力してください。',
    ),
    register: t(
      '密碼已設定，請重試提交公司資料。',
      'Your password was saved. Retry submitting company details.',
      'パスワードは保存されました。店舗情報を再送信してください。',
    ),
    totp: t(
      '輸入驗證器上的 6 位數驗證碼。',
      'Enter the 6-digit code from your authenticator.',
      '認証アプリの 6 桁のコードを入力してください。',
    ),
  }
  async function handle(event: FormEvent, recover = false) {
    event.preventDefault()
    if (busy) return
    const addr = email.trim().toLowerCase()
    warn('')
    if (step === 'email' && (!company.trim() || !contact.trim())) {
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
    spin(true)
    try {
      const auth = client.auth
      if (step === 'email' || recover) {
        if (!addr) {
          warn(t('請先填寫 Email。', 'Enter your email first.', 'メールアドレスを入力してください。'))
          return
        }
        const { error } = await auth.signInWithOtp({
          email: addr,
          options: { shouldCreateUser: signup },
        })
        if (error) throw error
        mail(addr)
        code('')
        secret('')
        reveal(false)
        advance('code')
        return
      }
      if (step === 'code') {
        const { error } = await auth.verifyOtp({ email: addr, token: otp, type: 'email' })
        if (error) throw error
        code('')
        advance('new-password')
        return
      }
      if (setPass) {
        const { error } = await auth.updateUser({ password })
        if (error) throw error
        secret('')
        if (!signup) {
          done()
          return
        }
        advance('register')
      }
      if (step === 'register' || setPass) {
        await api('/register', 'POST', { company: company.trim(), contact: contact.trim(), email: addr })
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
        const factors = await auth.mfa.listFactors()
        const totp = factors.data?.totp.find((f) => f.status === 'verified')
        if (!totp) {
          await auth.signOut({ scope: 'local' })
          warn(
            t(
              '此管理員尚未啟用驗證器，請聯絡平台管理員。',
              'An enrolled authenticator is required. Contact your operator.',
              '認証アプリの登録が必要です。管理者にご連絡ください。',
            ),
          )
          return
        }
        setFactor(totp.id)
        code('')
        advance('totp')
      } else if (step === 'totp') {
        const { error } = await auth.mfa.challengeAndVerify({ factorId: factor, code: otp })
        if (error) throw error
        code('')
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
      else if (verify)
        warn(t('驗證碼錯誤或已過期。', 'Invalid or expired code.', 'コードが無効または期限切れです。'))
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
      spin(false)
    }
  }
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
          {verify && (step === 'totp' ? <ShieldCheck size={26} /> : <MailCheck size={26} />)}
          <h1>{text[step]}</h1>
          <p>
            {!live
              ? t(
                  '本機示範，請勿輸入真實個人資料。',
                  'Local demo. Do not enter personal information.',
                  'ローカルデモです。個人情報は入力しないでください。',
                )
              : message[step]}
          </p>
          {verify && <b>{email}</b>}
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
            {step === 'email' && (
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
            {(step === 'email' || (login && live)) && (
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
            {verify && (
              <label>
                {t('驗證碼', 'Verification code', '認証コード')}
                <input
                  type="text"
                  className="field au-otp"
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern={step === 'totp' ? '[0-9]{6}' : '[0-9]{6,10}'}
                  maxLength={step === 'totp' ? 6 : 10}
                  value={otp}
                  onChange={(e) => code(e.target.value.replace(/[^0-9]/g, ''))}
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
            {login && live && !admin && (
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={(e) => handle(e, true)}
              >
                {t('忘記密碼？', 'Reset password', 'パスワードを忘れた場合')}
              </button>
            )}
            {verify && (
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => {
                  if (step === 'totp') void logout().catch(() => {})
                  warn('')
                  code('')
                  advance(signup ? 'email' : 'password')
                }}
              >
                {t('返回上一步', 'Go back', '戻る')}
              </button>
            )}
          </form>
        )}
        {!admin && (step === 'email' || login) && (
          <button
            className="btn ghost"
            disabled={busy}
            onClick={() => go(register ? 'login' : 'register')}
          >
            {signup
              ? t('已有帳號？登入', 'Sign in instead', 'ログインはこちら')
              : t('註冊新商家', 'Register your company', '店舗を登録')}
          </button>
        )}
        {admin && (
          <button className="btn ghost" disabled={busy} onClick={() => go('login')}>
            {t('商家登入', 'Merchant sign in', '店舗ログイン')}
          </button>
        )}
      </section>
    </main>
  )
}

type AdminProps = Pick<AuthProps, 't' | 'go'>
export function LiveAdmin({ t, go }: AdminProps) {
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
      setList([])
      pick(null)
      fail('需要平台管理員與有效的雙重驗證。請重新登入。')
    } else if (code === 'not_configured') fail('請檢查 Supabase 連線設定')
    else if (code === 'conflict') fail('資料已更新，請重新整理後再試。')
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
    api<Store[]>('/admin/companies')
      .then((data) => {
        if (!active) return
        if (!Array.isArray(data)) throw Error('service_error')
        setList(data)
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
  async function commit() {
    if (!selected || !valid || busy) return
    pending(true)
    fail('')
    show('')
    try {
      const updated = await api<Store>(
        '/admin/companies/' + encodeURIComponent(selected.email),
        'PATCH',
        {
          ...(enabled !== selected.approved ? { approved: enabled } : {}),
          ...(limit !== selected.limit ? { limit } : {}),
          ...(emblemAllowed !== !!selected.emblemAllowed ? { emblemAllowed } : {}),
        },
      )
      setList((rows) => rows.map((old) => (old.email === selected.email ? updated : old)))
      show('已更新 ' + updated.company + ' 的商家設定。')
      pick(null)
    } catch (e) {
      onError(e)
    } finally {
      pending(false)
    }
  }
  const invalidCap = !!selected && limit < selected.devices.length && enabled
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
                go('login')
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
      {authDenied && (
        <button className="btn" onClick={() => go('login')}>
          返回登入
        </button>
      )}
      {!authDenied && (
        <div className="panel au-list">
          <div className="au-summary">
            <div>
              <h2>商家審核</h2>
              <p className="muted">
                {list.length} 家公司 · {list.filter((c) => !c.approved).length} 家未核准
              </p>
            </div>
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
          {!busy && !error && visible.length === 0 && <p className="muted">沒有符合條件的公司。</p>}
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
                <button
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
                </button>
              </div>
              {selected?.email === c.email && (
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
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => approve(e.target.checked)}
                    />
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
                    <p className="au-error">上限須介於 1 到 100 且不低於目前使用量。</p>
                  )}
                  {c.approved && !enabled && (
                    <p className="au-error">取消核准後商家將無法繼續使用看板。</p>
                  )}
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
                        (enabled === c.approved &&
                          limit === c.limit &&
                          emblemAllowed === !!c.emblemAllowed)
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
