import { useEffect, useState } from 'react'
import { Expand, RotateCw, Smartphone, KeyRound, Monitor, ChevronLeft } from 'lucide-react'
import QRCode from 'qrcode'
import { createClient } from '@supabase/supabase-js'
import { live } from './live'
import { Mark, access } from './ui'
import { Board } from './Board'
import type { Publication, Store, Text } from './types'
import './kiosk.css'
type Ticket = { secret: string; code: string; expiresAt: number }
type View = { status: 'pending' | 'ready' | 'stopped'; pub?: Publication; demoEmblem?: string }
function demoNavigate(to: '/app/devices' | '/pair') {
  const offline = location.protocol === 'file:'
  location.assign((offline ? '#' : '') + to)
  if (offline) location.reload()
}
const key = 'cw.dev1.screen'
const simulated = 'DEMO12345678'
export const getCode = () =>
  live
    ? location.hash
        .slice(1)
        .replace(/[^a-z0-9]/gi, '')
        .toUpperCase()
        .slice(0, 12)
    : simulated
export const spaced = (code: string) => code.match(/.{1,4}/g)?.join(' ') || ''
async function publicPost<T>(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const r = await fetch('/api/pair/' + path, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  })
  const data = (await r.json()) as T & { error?: string }
  if (!r.ok) throw Error(data.error || 'unavailable')
  return data
}
// Never persist a Supabase merchant session on a dedicated display.
async function direct(email: string, password: string, code: string, name: string) {
  const ephemeral = createClient(
    import.meta.env.VITE_SUPABASE_URL,
    import.meta.env.VITE_SUPABASE_ANON_KEY,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'cw.transient',
      },
    },
  )
  const { data, error } = await ephemeral.auth.signInWithPassword({ email, password })
  if (error || !data.session) throw Error('login')
  const headers = {
    'X-Device-Id': crypto.randomUUID(),
    'X-Device-Type': 'manage',
    Authorization: 'Bearer ' + data.session.access_token,
  }
  try {
    await publicPost('claim', { code, name }, headers)
  } finally {
    await fetch('/api/logout', { method: 'POST', headers }).catch(() => {})
    await ephemeral.auth.signOut({ scope: 'local' }).catch(() => {})
  }
}
export function Kiosk({ t }: { t: Text }) {
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [view, setView] = useState<View | null>(null)
  const [qr, setQr] = useState(''),
    [now, clock] = useState(Date.now),
    [last, tick] = useState(0)
  const [manual, login] = useState(false),
    [error, fail] = useState(''),
    [reset, retry] = useState(0)
  const [busy, wait] = useState(false),
    [formError, warn] = useState('')
  const [controls, show] = useState(false)
  const pending = view?.status === 'pending'
  const expires = ticket ? Math.max(0, Math.ceil((ticket.expiresAt - now) / 1000)) : 0
  const timedOut = live && pending && expires <= 0
  useEffect(() => {
    if (!controls) return
    const id = setTimeout(() => show(false), 3200)
    return () => clearTimeout(id)
  }, [controls])
  useEffect(() => {
    let ended = false,
      timer = 0
    const interval = window.setInterval(() => clock(Date.now()), 1000)
    function wake() {
      clock(Date.now())
      if (document.hidden) tick(0)
    }
    document.addEventListener('visibilitychange', wake)
    let token: Ticket | null = null
    async function poll() {
      let delay = 3000
      try {
        if (!live) {
          const store: Store | null = JSON.parse(localStorage.getItem('cw.dev1.store') || 'null')
          const demoId = localStorage.getItem(key + '.demo')
          if (store && demoId && store.devices.some((d) => d.id === demoId))
            setView(
              access(store.plan.end, store.plan.status, store.approved)
                ? {
                    status: 'ready',
                    pub: store.pub,
                    demoEmblem: store.emblemAllowed ? store.demoEmblem : undefined,
                  }
                : { status: 'stopped' },
            )
          else {
            setTicket({ code: simulated, secret: '', expiresAt: 0 })
            setView({ status: 'pending' })
          }
          delay = 750
        } else {
          if (!token) {
            token = JSON.parse(localStorage.getItem(key) || 'null') as Ticket | null
            if (!token?.secret) token = await publicPost<Ticket>('start', {})
            if (ended) return
            localStorage.setItem(key, JSON.stringify(token))
            setTicket(token)
          }
          const result = await publicPost<View>('view', { secret: token.secret })
          if (ended) return
          if (result.status === 'pending' && token.code) {
            const url = location.origin + '/pair#' + token.code
            const image = await QRCode.toDataURL(url, {
              width: 480,
              margin: 4,
              errorCorrectionLevel: 'M',
              color: { dark: '#0b2522' },
            })
            if (ended) return
            setQr(image)
          } else if (result.status !== 'pending' && token.code) {
            token = { ...token, code: '', expiresAt: 0 }
            localStorage.setItem(key, JSON.stringify(token))
            setTicket(token)
            setQr('')
          }
          setView(result)
        }
        tick(Date.now())
        fail('')
      } catch (e) {
        if (ended) return
        const reason = e instanceof Error ? e.message : ''
        if (['expired', 'unauthorized', 'revoked'].includes(reason)) {
          localStorage.removeItem(key)
          setView(null)
          fail('expired')
          return
        }
        fail('connection')
        delay = reason === 'rate_limited' ? 30000 : 6500
      }
      if (!ended) timer = window.setTimeout(poll, delay)
    }
    void poll()
    return () => {
      ended = true
      clearInterval(interval)
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [reset])
  function renew() {
    setQr('')
    setTicket(null)
    setView(null)
    fail('')
    login(false)
    warn('')
    retry((i) => i + 1)
  }
  if (view && view.status !== 'pending') {
    return (
      <div className="playback" onPointerMove={() => show(true)} onPointerDown={() => show(true)}>
        {view.status === 'ready' && view.pub && now - last < 45000 ? (
          <Board pub={view.pub} demo={!live} demoEmblem={view.demoEmblem} />
        ) : (
          <div className="stop">{t('暫停報價', 'Rates unavailable', 'レート表示休止中')}</div>
        )}
        <div className={'play-controls' + (controls ? ' visible' : '')}>
          {!live && (
            <button
              className="icon-btn"
              aria-label="Exit"
              onClick={() => {
                demoNavigate('/app/devices')
              }}
            >
              <ChevronLeft />
            </button>
          )}
          {document.fullscreenEnabled && (
            <button
              aria-label="Fullscreen"
              className="icon-btn"
              onClick={() =>
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen()
              }
            >
              <Expand size={17} />
            </button>
          )}
        </div>
      </div>
    )
  }
  return (
    <main className="kiosk">
      <section>
        <div className="kiosk-logo">
          <Mark size={43} />
          Corewise <small>Currency</small>
        </div>
        <h1>{t('連接店內看板', 'Connect this screen', '店舗の画面を接続')}</h1>
        <p>
          {live
            ? t(
                '用手機掃描 QR Code，登入商家帳號並確認這台螢幕。',
                'Scan with your phone. Sign in and confirm this screen.',
                'スマホで読み取り、店舗アカウントで画面を確認します。',
              )
            : t(
                '示範版可在這個瀏覽器體驗配對流程。跨裝置掃碼需連線至測試伺服器。',
                'Try pairing in this browser. QR pairing requires a server.',
                'このブラウザでデモを体験できます。',
              )}
        </p>
        {live && (
          <div className="kiosk-line">
            <Smartphone />{' '}
            {t(
              '也可在「裝置管理」輸入右側配對碼。',
              'Or enter the code under Devices.',
              '端末管理からコードでも接続できます。',
            )}
          </div>
        )}
        {!live && (
          <a
            className="kiosk-line"
            href={location.protocol === 'file:' ? '#/app/devices' : '/app/devices'}
            onClick={(e) => {
              e.preventDefault()
              demoNavigate('/app/devices')
            }}
          >
            <ChevronLeft />
            {t('回到裝置管理', 'Back to devices', '端末管理に戻る')}
          </a>
        )}
      </section>
      <div className="kiosk-pass">
        {timedOut || error === 'expired' ? (
          <>
            <h2>{t('配對已失效', 'Pairing expired', '接続が失効しました')}</h2>
            <button className="btn primary" onClick={renew}>
              <RotateCw size={16} />
              {t('產生新配對碼', 'New code', 'コードを再発行')}
            </button>
          </>
        ) : !ticket || error ? (
          <p role="status">
            {error
              ? t('連線中斷，正在重試…', 'Reconnecting…', '再接続中…')
              : t('正在連接…', 'Connecting…', '接続中…')}
          </p>
        ) : manual ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              wait(true)
              warn('')
              try {
                await direct(
                  String(data.get('email')).trim(),
                  String(data.get('password')),
                  ticket.code,
                  String(data.get('name')).trim(),
                )
                login(false)
              } catch (e) {
                warn(
                  e instanceof Error && e.message === 'device_limit'
                    ? t(
                        '已達上限，請用手機換機。',
                        'Replace a display on your phone.',
                        'スマホで端末を交換してください。',
                      )
                    : t(
                        '無法連接，請檢查帳密及訂閱。',
                        'Check login and subscription.',
                        'アカウントと契約を確認してください。',
                      ),
                )
              } finally {
                wait(false)
              }
            }}
          >
            <h2>{t('使用商家帳密', 'Merchant sign-in', '店舗ログイン')}</h2>
            <label>
              Email
              <input className="field full" name="email" type="email" autoComplete="off" required />
            </label>
            <label>
              {t('密碼', 'Password', 'パスワード')}
              <input className="field full" name="password" type="password" autoComplete="off" required />
            </label>
            <label>
              {t('裝置名稱', 'Display name', '端末名')}
              <input
                className="field full"
                name="name"
                maxLength={40}
                defaultValue={t('店內看板', 'Store display', '店舗用画面')}
                required
              />
            </label>
            {formError && (
              <p className="bad" role="alert">
                {formError}
              </p>
            )}
            <button className="btn primary" disabled={busy}>
              {t('連接看板', 'Connect', '接続')}
            </button>
            <button type="button" className="btn ghost" onClick={() => login(false)}>
              QR Code
            </button>
          </form>
        ) : (
          <>
            {qr ? (
              <img src={qr} width={236} height={236} alt="QR Code" />
            ) : (
              <Monitor size={70} strokeWidth={1.3} color="#067966" />
            )}
            <div>
              <strong>{spaced(ticket.code)}</strong>
              <small>
                {live
                  ? t('配對碼有效時間', 'Expires in', '有効期限') +
                    ' ' +
                    Math.floor(expires / 60) +
                    ':' +
                    String(expires % 60).padStart(2, '0')
                  : t('本機配對示範', 'Local demo', 'ローカルデモ')}
              </small>
            </div>
            {live ? (
              <button className="btn full" onClick={() => login(true)}>
                <KeyRound size={17} />
                {t('直接輸入帳密', 'Sign in manually', 'アカウントで接続')}
              </button>
            ) : (
              <button
                className="btn primary full"
                onClick={() => {
                  demoNavigate('/pair')
                }}
              >
                {t('模擬手機確認', 'Simulate confirmation', '接続の確認へ')}
              </button>
            )}
          </>
        )}
      </div>
    </main>
  )
}
