import { createRoot } from 'react-dom/client'
import { useEffect, useState, useRef, useCallback } from 'react'
import {
  ArrowLeftRight,
  Monitor,
  MonitorSmartphone,
  WalletCards,
  Settings2,
  WandSparkles,
  ChevronRight,
  ChevronDown,
  Bell,
  Globe2,
  ArrowLeft,
  Expand,
  PanelTop,
  ShieldCheck,
  Timer,
  CheckCircle2,
  ChevronUp,
} from 'lucide-react'
import './app.css'
import { demoStore, initialCatalog } from './rates'
import type { Store, Catalog, Context, Lang, Text, Page, Publication } from './types'
import { Mark, Dialog, access } from './ui'
import { Rates } from './RateManager'
import { Appearance, Board } from './Board'
import { Kiosk } from './Kiosk'
import { Devices, Settings } from './Devices'
import { Billing } from './Billing'
import { Setup } from './Setup'
import { Admin } from './Admin'
import { api, logout, sourceFresh, live } from './live'
import { Auth, LiveAdmin } from './Auth'
const paths: Record<Page, string> = {
  rates: '/app',
  appearance: '/app/appearance',
  setup: '/setup',
  devices: '/app/devices',
  billing: '/app/billing',
  admin: '/admin',
  display: '/display',
  settings: '/app/settings',
  login: '/login',
  register: '/signup',
  pair: '/pair',
}
const offline = location.protocol === 'file:'
const pageNow = () =>
  (Object.keys(paths) as Page[]).find(
    (p) => paths[p] === (offline ? location.hash.slice(1) : location.pathname).replace(/\/$/, ''),
  ) ?? 'rates'
const prefix = 'cw.dev1.'
function stored<T>(key: string, defaultValue: T): T {
  try {
    return JSON.parse(localStorage.getItem(prefix + key) ?? 'null') ?? defaultValue
  } catch {
    return defaultValue
  }
}
function write(key: string, v: unknown) {
  try {
    localStorage.setItem(prefix + key, JSON.stringify(v))
    return true
  } catch {
    return false
  }
}
function App() {
  const [page, route] = useState(pageNow),
    [lang, setLang] = useState<Lang>(() => stored('lang', 'zh'))
  const t: Text = (zh, en, ja) => ({ zh, en, ja })[lang]
  const [store, setStore] = useState<Store>(() => (live ? demoStore() : stored('store', demoStore())))
  const [catalog, changeCatalog] = useState<Catalog>(() =>
    live ? initialCatalog : stored('catalog', initialCatalog),
  )
  const [message, note] = useState(''),
    [inbox, alerts] = useState(false),
    [loaded, ready] = useState(!live)
  const [connected, seen] = useState(0),
    [error, setError] = useState(''),
    [now, clock] = useState(Date.now)
  const [asAdmin, setAdmin] = useState(false)
  const [loggedIn, login] = useState<boolean>(() => live || stored('signedIn', true))
  const timer = useRef<number>(0),
    revision = useRef(0)
  const notify = useCallback((s: string) => {
    clearTimeout(timer.current)
    note(s)
    timer.current = window.setTimeout(() => note(''), 3300)
  }, [])
  const go = useCallback((p: Page) => {
    if (p !== pageNow()) history.pushState(null, '', (offline ? '#' : '') + paths[p])
    route(p)
    alerts(false)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [])
  const update = useCallback((s: Store) => {
    setStore(s)
    seen(Date.now())
    ready(true)
    setError('')
  }, [])
  const load = useCallback(async () => {
    const rev = ++revision.current
    try {
      const s = await api<Store>('/me')
      if (rev === revision.current) update(s)
    } catch (e) {
      if (rev !== revision.current) return
      const err = e instanceof Error ? e.message : 'error'
      if (['unauthorized', 'not_configured', 'not_registered', 'device_limit', 'forbidden'].includes(err))
        ready(false)
      setError(err)
    }
  }, [update])
  useEffect(() => {
    if (page !== 'admin') setAdmin(false)
  }, [page])
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : lang
    write('lang', lang)
  }, [lang])
  useEffect(() => {
    const onNav = () => {
      route(pageNow())
      alerts(false)
    }
    const onStorage = (e: StorageEvent) => {
      if (!live) {
        if (e.key === prefix + 'store') setStore(stored('store', demoStore()))
        if (e.key === prefix + 'catalog') changeCatalog(stored('catalog', initialCatalog))
        if (e.key === prefix + 'signedIn') login(stored('signedIn', false))
      }
    }
    window.addEventListener('popstate', onNav)
    window.addEventListener('storage', onStorage)
    if (!live && !stored('store', null)) write('store', store)
    const id = setInterval(() => clock(Date.now()), 1000)
    return () => {
      window.removeEventListener('popstate', onNav)
      window.removeEventListener('storage', onStorage)
      clearInterval(id)
    }
  }, [])
  useEffect(() => {
    if (!live || ['admin', 'register', 'login'].includes(page)) return
    if (!connected) {
      ready(false)
      setError('')
    }
    let closed = false,
      id = 0
    const poll = async () => {
      await load()
      if (!closed) id = window.setTimeout(poll, page === 'display' ? 3000 : 12000)
    }
    void poll()
    const refresh = () => {
      if (!document.hidden) {
        clock(Date.now())
        if (page === 'display') seen(0)
        load()
      }
    }
    document.addEventListener('visibilitychange', refresh)
    return () => {
      closed = true
      revision.current++
      clearTimeout(id)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [page, load])
  const save = (patch: Partial<Store>) => {
    if (live) {
      if (patch.pub) void publish(patch.pub)
      return
    }
    const s = { ...stored('store', store), ...patch }
    if (!write('store', s)) notify(t('無法儲存，請檢查瀏覽器空間', 'Storage unavailable', '保存できません'))
    setStore(s)
  }
  const setCatalog = (d: Catalog) => {
    if (!live) {
      changeCatalog(d)
      write('catalog', d)
    }
  }
  const fresh = !live || (sourceFresh && now - connected < 45000)
  const publish = async (pub: Publication) => {
    if (!access(store.plan.end, store.plan.status, store.approved) || !fresh) {
      notify(t('請檢查使用權或行情', 'Check access and source', '利用権・データを確認'))
      return false
    }
    if (live) {
      try {
        const s = await api<Store>('/publication', 'PUT', { pub, expectedId: store.pub.id })
        revision.current++
        update(s)
        return true
      } catch {
        notify(
          t(
            '未發布，請刷新核對版本與行情',
            'Publication failed. Check source and version.',
            '公開できません。最新情報を確認してください',
          ),
        )
        await load()
        return false
      }
    }
    const before = stored('store', store)
    if (before.pub.id !== pub.id - 1) {
      setStore(before)
      notify(t('版本不同，請重新整理', 'Version changed', '再読み込みしてください'))
      return false
    }
    const next = { ...before, pub, history: [before.pub, ...before.history].slice(0, 20) }
    if (!write('store', next)) {
      notify(t('儲存失敗，請檢查儲存空間', 'Storage error', '保存エラー'))
      return false
    }
    setStore(next)
    return true
  }
  const reset = () => {
    for (const storage of [sessionStorage, localStorage])
      Object.keys(storage)
        .filter((k) => k.startsWith(prefix) || k.startsWith('cw.setup.v1.demo.'))
        .forEach((k) => storage.removeItem(k))
    go('rates')
    location.reload()
  }
  const signOut = async () => {
    try {
      if (live) await logout()
      else {
        write('signedIn', false)
        login(false)
      }
      setAdmin(false)
      ready(!live)
      seen(0)
      go('login')
    } catch {
      notify(t('無法登出，請再試', 'Sign out failed', 'ログアウトできません'))
    }
  }
  const ctx: Context = { store, save, catalog, setCatalog, notify, go, t, lang, demo: !live }
  const showAdmin = page === 'admin'
  const auth =
    page === 'login' ||
    page === 'register' ||
    (!live && !loggedIn && !showAdmin) ||
    (live &&
      (showAdmin
        ? !asAdmin
        : !loaded && ['unauthorized', 'not_configured', 'not_registered'].includes(error)))
  if (auth)
    return (
      <Auth
        admin={showAdmin}
        register={page === 'register' || (live && error === 'not_registered' && page !== 'login')}
        go={go}
        t={t}
        done={() => {
          if (showAdmin) {
            ready(false)
            seen(0)
            setAdmin(true)
            return
          }
          if (live) {
            ready(false)
            seen(0)
          }
          write('signedIn', true)
          login(true)
          setError('')
          if (page === 'login' || page === 'register') go(page === 'register' ? 'setup' : 'rates')
          else if (live) void load()
        }}
        onDemoRegister={(company, contact, email) => {
          const d = demoStore()
          d.company = company
          d.contact = contact
          d.email = email
          d.pub.look.shop = company
          d.approved = false
          d.plan = { ...d.plan, status: 'new', start: 0, end: 0, trialStart: 0 }
          d.devices = d.devices.slice(0, 1)
          save(d)
          write('signedIn', true)
          login(true)
          go('setup')
        }}
      />
    )
  if (showAdmin && live) return <div className="live-admin">{<LiveAdmin t={t} go={go} />}</div>
  if (!loaded)
    return (
      <div className="load">
        <Mark />
        <h2>
          {error
            ? error === 'device_limit'
              ? t('已達裝置上限', 'Device limit reached', '端末上限に達しました')
              : t('無法載入帳號', 'Unavailable', '接続できません')
            : t('正在確認帳號', 'Checking account', '確認中')}
        </h2>
        {error && (
          <div className="flex">
            <button className="btn" onClick={() => void load()}>
              {t('重試', 'Retry', '再試行')}
            </button>
            <button className="btn" onClick={signOut}>
              {t('登出', 'Sign out', 'ログアウト')}
            </button>
          </div>
        )}
      </div>
    )
  if (page === 'display')
    return (
      <Playback
        c={ctx}
        available={
          access(store.plan.end, store.plan.status, store.approved, now) &&
          fresh &&
          (!live || store.history.length > 0)
        }
      />
    )
  const links = [
    ['rates', ArrowLeftRight, t('匯率管理', 'Exchange rates', 'レート管理'), t('匯率', 'Rates', 'レート')],
    ['appearance', PanelTop, t('看板外觀', 'Appearance', '看板デザイン'), t('外觀', 'Board', 'デザイン')],
    ['devices', MonitorSmartphone, t('裝置管理', 'Devices', '端末管理'), t('裝置', 'Devices', '端末')],
    ['billing', WalletCards, t('訂閱與付款', 'Subscription', '契約と支払い'), t('訂閱', 'Plan', '契約')],
    ['settings', Settings2, t('帳號設定', 'Settings', '設定'), t('更多', 'More', 'その他')],
    ['setup', WandSparkles, t('初始設定精靈', 'Setup guide', '初期設定'), ''],
    ['admin', ShieldCheck, t('平台管理', 'Platform admin', '管理者'), ''],
  ] as const
  const nav = (phone = false) =>
    links.slice(0, phone ? 5 : undefined).map(([key, Icon, title, short], i) => (
      <div className="nav-wrap" key={key}>
        {!phone && (i === 0 || i === 3 || i === 6) && (
          <small>
            {i === 0
              ? t('工作區', 'WORKSPACE', 'ワークスペース')
              : i === 3
                ? t('帳號', 'ACCOUNT', 'アカウント')
                : t('平台', 'PLATFORM', 'プラットフォーム')}
          </small>
        )}
        <button
          className={
            page === key ||
            (page === 'pair' && key === 'devices') ||
            (phone && i === 4 && ['admin', 'setup'].includes(page))
              ? 'current'
              : ''
          }
          title={title}
          onClick={() => go(key)}
        >
          <Icon size={phone ? 22 : 19} />
          <span>{phone ? short : title}</span>
          {!phone && key === 'devices' && <i>{store.devices.length}</i>}
        </button>
      </div>
    ))
  const days = Math.max(0, Math.ceil((store.plan.end - now) / 86400000))
  const trial = ['trial', 'scheduled'].includes(store.plan.status)
  const active = days > 0 && store.approved
  const badge = active
    ? trial
      ? t('免費試用中', 'Free trial', '無料体験中')
      : t('已訂閱', 'Subscribed', '契約中')
    : !store.approved
      ? t('等待審核', 'Pending', '審査中')
      : t('查看方案', 'View plans', 'プラン')
  const toast = message && (
    <div className="toast" role="status">
      <CheckCircle2 size={18} />
      {message}
    </div>
  )
  const brand = (
    <>
      <Mark />
      <div>
        <b>Corewise</b>
        <small>Currency</small>
      </div>
    </>
  )
  return (
    <div className="shell">
      <aside className="side">
        <button className="brand" onClick={() => go('rates')}>
          {brand}
        </button>
        <nav className="side-nav">{nav()}</nav>
        <div className="bottom-side">
          <button className="try-summary" onClick={() => go('billing')}>
            <span>
              <Timer size={16} />
              <b>{badge}</b>
              <ChevronRight size={14} />
            </span>
            {active && (
              <>
                {trial && (
                  <div className="progress">
                    <i style={{ width: Math.min(100, (days / 7) * 100) + '%' }} />
                  </div>
                )}
                <span>{t('剩餘 ' + days + ' 天', days + ' days left', '残り ' + days + ' 日')}</span>
              </>
            )}
          </button>
          <button className="account-link" onClick={() => go('settings')}>
            <div className="avatar">{store.company.charAt(0)}</div>
            <span>
              {store.company}
              <small>{store.email}</small>
            </span>
            <ChevronUp size={15} />
          </button>
        </div>
      </aside>
      <header className="shell-top">
        <div className="crumb">
          <span className="muted">{store.company}</span>
          <ChevronRight size={14} />
          {links.find((l) => l[0] === (page === 'pair' ? 'devices' : page))?.[2]}
        </div>
        <button className="brand phone" onClick={() => go('rates')}>
          {brand}
        </button>
        <div className="top-tools">
          {!live && (
            <button className="demo-pill" onClick={() => go('settings')}>
              {offline ? t('示範模式', 'Demo', 'デモ') : t('DEV 測試', 'DEV Demo', 'DEV デモ')}
            </button>
          )}
          <div className="lang">
            <Globe2 size={16} />
            {{ zh: '繁體中文', en: 'English', ja: '日本語' }[lang]} <ChevronDown size={13} />
            <select aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
              <option value="zh">繁體中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
            </select>
          </div>
          <span className="sep" />
          <button
            className="icon-btn"
            aria-label={t('通知', 'Notifications', '通知')}
            onClick={() => alerts(true)}
          >
            <Bell size={19} />
          </button>
          <button className="btn desktop" onClick={() => go('display')}>
            <Monitor size={17} />
            {t('開啟看板', 'Open board', '看板を開く')}
          </button>
        </div>
      </header>
      <main className="content" key={page + store.email}>
        {!store.approved && !showAdmin && (
          <div className="warning">
            {t(
              '等待平台審核，通過後可試用、付款及發布。',
              'Approval required before trial and publishing.',
              '審査の完了をお待ちください。',
            )}
          </div>
        )}
        {page === 'rates' ? (
          <Rates {...ctx} publish={publish} fresh={fresh} />
        ) : page === 'appearance' ? (
          <Appearance {...ctx} publishLook={publish} />
        ) : page === 'setup' ? (
          <Setup {...ctx} publish={publish} />
        ) : page === 'billing' ? (
          <Billing
            {...ctx}
            onTrial={async () => {
              const s = await api<Store>('/trial/start', 'POST')
              revision.current++
              update(s)
              await load()
            }}
          />
        ) : page === 'admin' ? (
          <Admin {...ctx} />
        ) : page === 'settings' ? (
          <Settings c={ctx} signOut={signOut} reset={reset} />
        ) : (
          <Devices {...ctx} pairing={page === 'pair'} refresh={load} />
        )}
      </main>
      <nav className="bottom-nav">{nav(true)}</nav>
      {inbox && (
        <Dialog title={t('通知中心', 'Notifications', '通知')} close={() => alerts(false)}>
          <div className="well">
            <b>{badge}</b>
            {active ? ' · ' + days + t(' 天', ' days', ' 日') : ''}
          </div>
          <p>
            {fresh
              ? t('目前無行情異常通知。', 'No alerts.', '通知はありません。')
              : t('來源無法核實，已暫停。', 'Feed unavailable.', '情報取得停止中')}
          </p>
          <button className="btn full" onClick={() => go('billing')}>
            {t('管理訂閱', 'Manage subscription', '契約管理')}
          </button>
        </Dialog>
      )}
      {toast}
    </div>
  )
}
function Playback({ c, available }: { c: Context; available: boolean }) {
  const [visible, set] = useState(true)
  const timer = useRef(0)
  const show = useCallback(() => {
    set(true)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => set(false), 3200)
  }, [])
  useEffect(() => {
    show()
    const key = (e: KeyboardEvent) => {
      show()
      if (e.key === 'Escape') c.go('rates')
    }
    window.addEventListener('keydown', key)
    return () => {
      clearTimeout(timer.current)
      window.removeEventListener('keydown', key)
    }
  }, [show, c.go])
  return (
    <div className="playback" onPointerMove={show} onPointerDown={show}>
      {available ? (
        <Board pub={c.store.pub} demo={c.demo} />
      ) : (
        <div className="stop">{c.t('暫停報價', 'Rates unavailable', 'レート表示休止中')}</div>
      )}
      <div className={'play-controls' + (visible ? ' visible' : '')}>
        <button
          className="icon-btn"
          aria-label="Exit"
          onClick={() => {
            if (document.fullscreenElement) document.exitFullscreen()
            c.go('rates')
          }}
        >
          <ArrowLeft size={18} />
        </button>
        {document.fullscreenEnabled && (
          <button
            className="icon-btn"
            aria-label="Fullscreen"
            onClick={() =>
              document.fullscreenElement
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen()
            }
          >
            <Expand size={18} />
          </button>
        )}
      </div>
    </div>
  )
}
const screenPage = (offline ? location.hash.slice(1) : location.pathname).replace(/\/$/, '') === '/screen'
const kioskLang = stored<Lang>('lang', 'zh')
createRoot(document.getElementById('root')!).render(
  screenPage ? <Kiosk t={(zh, en, ja) => ({ zh, en, ja })[kioskLang]} /> : <App />,
)
