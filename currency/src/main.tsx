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
  Settings as Gear,
  Check,
  RefreshCw,
  Expand,
  PanelTop,
  ShieldCheck,
  Timer,
  CheckCircle2,
  ChevronUp,
} from 'lucide-react'
import './app.css'
import { demoStore, initialCatalog } from './rates'
import type { Store, Catalog, Context, Lang, Text, Page, BoardPatch } from './types'
import { BoardWrites, nextBoard, type SaveState } from './board-save'
import { Mark, Dialog, boardAccess } from './ui'
import { Rates } from './RateManager'
import { Appearance, Board } from './Board'
import { Kiosk } from './Kiosk'
import { Devices, Settings } from './Devices'
import { Billing } from './Billing'
import { Setup } from './Setup'
import { Admin } from './Admin'
import { adminSession, api, logout, sourceFresh, live, client } from './live'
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
const pageNow = (): Page => {
  const target =
    (Object.keys(paths) as Page[]).find(
      (p) => paths[p] === (offline ? location.hash.slice(1) : location.pathname).replace(/\/$/, ''),
    ) ?? 'display'
  return live && target === 'billing' ? 'settings' : target
}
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
  const [sync, setSync] = useState<SaveState>('idle')
  const boardStore = useRef(store)
  boardStore.current = store
  const writer = useRef<BoardWrites | null>(null)
  const savedAt = useRef(0)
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
  const [resumeAdmin, setResumeAdmin] = useState(false)
  const [loggedIn, login] = useState<boolean>(() => live || stored('signedIn', true))
  const timer = useRef<number>(0),
    revision = useRef(0)
  const notify = useCallback((s: string) => {
    clearTimeout(timer.current)
    note(s)
    timer.current = window.setTimeout(() => note(''), 3300)
  }, [])
  const go = useCallback((p: Page) => {
    if (live && p === 'admin' && boardStore.current.hasAdmin) {
      if (writer.current?.pending) {
        void writer.current.flush()
        notify('正在儲存，請稍後切換')
        return
      }
      // Recheck the current grant before showing any privileged information.
      revision.current++
      ready(false)
      seen(0)
      setResumeAdmin(true)
    }
    if (p !== pageNow()) history.pushState(null, '', (offline ? '#' : '') + paths[p])
    route(p)
    alerts(false)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [notify])
  const update = useCallback((s: Store) => {
    boardStore.current = s
    setStore(s)
    seen(Date.now())
    ready(true)
    setError('')
  }, [])
  const load = useCallback(async () => {
    if (writer.current?.pending) return
    const rev = ++revision.current
    try {
      const s = await api<Store>('/me')
      if (s.accessMode !== 'approval') throw Error('service_error')
      if (rev === revision.current && !writer.current?.pending) update(s)
    } catch (e) {
      if (rev !== revision.current) return
      const err = e instanceof Error ? e.message : 'error'
      if (err === 'forbidden' && live && client) {
        // A manager can arrive here through the ordinary login/reset form.
        // Check active membership only. /admin/access could consume an invitation.
        const originPage = pageNow()
        if (['admin', 'register', 'login'].includes(originPage)) return
        const access = await adminSession().catch(() => null)
        if (rev !== revision.current || pageNow() !== originPage) return
        if (access) {
          revision.current++
          ready(false)
          seen(0)
          setError('')
          history.replaceState(null, '', paths.admin)
          setResumeAdmin(access === 'mfa')
          setAdmin(access === 'verified')
          route('admin')
          return
        }
      }
      if (['unauthorized', 'not_configured', 'not_registered', 'device_limit', 'forbidden'].includes(err))
        ready(false)
      setError(err)
    }
  }, [update])
  useEffect(() => {
    if (page !== 'admin') {
      setAdmin(false)
      setResumeAdmin(false)
    }
    if (live && location.pathname.replace(/\/$/, '') === paths.billing)
      history.replaceState(null, '', paths.settings)
  }, [page])
  useEffect(() => {
    if (!live || !client) return
    // Supabase broadcasts account switches across tabs. Drop queued edits and
    // unmount either dashboard before using a different identity.
    let previousUser: string | undefined
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const user = session?.user.id
      const switched = event === 'SIGNED_IN' && !!previousUser && user !== previousUser
      previousUser = user
      if (event !== 'SIGNED_OUT' && !switched) return
      revision.current++
      writer.current?.cancel()
      setSync('idle')
      ready(false)
      seen(0)
      setAdmin(false)
      setResumeAdmin(false)
      setError('unauthorized')
    })
    return () => data.subscription.unsubscribe()
  }, [])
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
        if (e.key === prefix + 'store') {
          setStore(stored('store', demoStore()))
          setSync('idle')
        }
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
  // Pause refresh while entering a verification code. A new auth session can
  // already exist before the user has completed password setup.
  const needsCredentials =
    live && !loaded && ['unauthorized', 'not_configured', 'not_registered'].includes(error)
  useEffect(() => {
    if (!live || needsCredentials || ['admin', 'register', 'login'].includes(page)) return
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
      if (document.hidden) void writer.current?.flush()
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
  }, [page, load, needsCredentials])
  const save = (patch: Partial<Store>) => {
    if (live) {
      if (patch.pub) changeBoard({ look: patch.pub.look, rates: patch.pub.rates })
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
  function saved() {
    savedAt.current = Date.now()
    setSync('saved')
  }
  const changeBoard = useCallback(
    (patch: BoardPatch) => {
      const current = boardStore.current
      const appearanceOnly = !!patch.look && !patch.rates
      if (!boardAccess(current, !live) || (!fresh && !appearanceOnly)) {
        setSync('failed')
        notify(
          live
            ? t('請確認審核狀態及行情', 'Check approval and feed', '承認状況とレートをご確認ください')
            : t('請檢查方案或行情', 'Check plan or feed', '契約とレートを確認してください'),
        )
        return
      }
      const pub = nextBoard(current, patch)
      if (!pub) {
        setSync('failed')
        return
      }
      if (!live) {
        const base = stored('store', current)
        if (
          base.pub.id !== current.pub.id ||
          base.email !== current.email ||
          base.emblemAllowed !== current.emblemAllowed ||
          !boardAccess(base, true)
        ) {
          setStore(base)
          boardStore.current = base
          setSync('failed')
          notify(
            t(
              '資料已變更，請再調整一次',
              'Updated elsewhere. Try again.',
              '最新の状態で再度お試しください',
            ),
          )
          return
        }
        const next = { ...base, pub, history: [base.pub, ...base.history].slice(0, 20) }
        if (!write('store', next)) {
          setSync('failed')
          notify(t('儲存空間不足', 'Storage full', '容量が足りません'))
          return
        }
        boardStore.current = next
        setStore(next)
        saved()
        return
      }
      if (!writer.current)
        writer.current = new BoardWrites(
          async (data, expectedId, appearanceOnly) => {
            const result = appearanceOnly
              ? await api<Store>('/appearance', 'PATCH', { look: data.look, expectedId })
              : await api<Store>('/publication', 'PUT', { pub: data, expectedId })
            if (!boardAccess(result, false) || (!appearanceOnly && !result.history.length)) throw Error('not_saved')
            return result
          },
          (result, remaining) => {
            revision.current++
            const next = remaining ? { ...result, pub: { ...remaining, id: result.pub.id } } : result
            if (!boardStore.current.history.length && result.history.length) {
              try {
                sessionStorage.removeItem('cw.setup.v1.live.' + result.email)
              } catch {}
            }
            update(next)
            if (!remaining) saved()
          },
          () => {
            setSync('failed')
            ready(false)
            void load()
          },
        )
      revision.current++
      const optimistic = { ...current, pub: { ...pub, id: current.pub.id } }
      boardStore.current = optimistic
      setStore(optimistic)
      setSync('saving')
      writer.current.offer(pub, current.pub.id, appearanceOnly)
    },
    [fresh, lang, load, update, notify],
  )
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (writer.current?.pending) {
        void writer.current.flush()
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      writer.current?.cancel()
    }
  }, [])
  useEffect(() => {
    if (page === 'display') void writer.current?.flush()
  }, [page])
  const reset = () => {
    for (const storage of [sessionStorage, localStorage])
      Object.keys(storage)
        .filter((k) => k.startsWith(prefix) || k.startsWith('cw.setup.v1.demo.'))
        .forEach((k) => storage.removeItem(k))
    go('display')
    location.reload()
  }
  const signOut = async () => {
    if (writer.current?.pending) {
      void writer.current.flush()
      notify(t('正在儲存', 'Saving', '保存中'))
      return
    }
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
  const ctx: Context = { store, changeBoard, save, catalog, setCatalog, notify, go, t, lang, demo: !live }
  const showAdmin = page === 'admin'
  const auth =
    page === 'login' ||
    page === 'register' ||
    (!live && !loggedIn && !showAdmin) ||
    (live && (showAdmin ? !asAdmin : needsCredentials))
  if (auth)
    return (
      <Auth
        admin={showAdmin}
        resumeAdmin={showAdmin && resumeAdmin}
        register={page === 'register' || (live && error === 'not_registered' && page !== 'login')}
        go={go}
        t={t}
        done={() => {
          if (showAdmin) {
            if (live) history.replaceState(null, '', paths.admin)
            ready(false)
            seen(0)
            setResumeAdmin(false)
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
          if (page === 'login' || page === 'register') go(page === 'register' ? 'setup' : 'display')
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
  if (showAdmin && live) return <div className="live-admin"><LiveAdmin t={t} openShop={() => {
    revision.current++
    ready(false)
    seen(0)
    setError('')
    go('rates')
  }} /></div>
  const platformButton = live && store.hasAdmin && (
    <button className="btn" onClick={() => go('admin')}>
      <ShieldCheck size={18} />{t('平台管理', 'Platform admin', '管理者')}
    </button>
  )
  if (!loaded)
    return (
      <div className="load">
        <Mark />
        <h2>
          {error
            ? error === 'device_limit'
              ? t('已達裝置上限', 'Device limit reached', '端末上限に達しました')
              : error === 'forbidden'
                ? t('此帳號無法進入商家後台', 'Merchant access unavailable', '店舗の管理画面を利用できません')
                : t('無法載入帳號', 'Unavailable', '接続できません')
            : t('正在確認帳號', 'Checking account', '確認中')}
        </h2>
        {error && (
          <div className="flex">
            {(error === 'forbidden' || error === 'device_limit') && <button className="btn primary" onClick={() => go('admin')}>
              {t('管理員登入', 'Admin sign in', '管理者ログイン')}
            </button>}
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
  if (live && !boardAccess(store, false))
    return (
      <main className="cw-auth">
        <section className="panel au-card">
          <Mark size={44} />
          <div className="au-heading" role="status">
            <h1>{t('等待審核', 'Pending approval', '承認待ち')}</h1>
            <b>{store.company}</b>
            <p>
              {t(
                '通過後會自動開啟看板設定。',
                'Your board opens automatically after approval.',
                '承認後に自動で設定画面が開きます。',
              )}
            </p>
          </div>
          <button className="btn primary" onClick={() => void load()}>
            <RefreshCw size={18} />
            {t('查看進度', 'Check status', '状況を確認')}
          </button>
          {platformButton}
          <button className="btn ghost" onClick={signOut}>
            {t('登出', 'Sign out', 'ログアウト')}
          </button>
        </section>
      </main>
    )
  const boardPage = ['display', 'rates', 'setup', 'appearance'].includes(page)
  const firstSetup = live && fresh && !store.history.length && boardPage && page !== 'appearance'
  if (firstSetup)
    return (
      <main className="live-first">
        <header>
          <div className="brand">
            <Mark />
            <div>
              <b>Corewise</b>
              <small>Currency</small>
            </div>
          </div>
          {platformButton}
          <button className="btn" onClick={() => go('devices')}>
            <MonitorSmartphone size={18} />
            {t('裝置', 'Devices', '端末')}
          </button>
          <button className="btn ghost" onClick={signOut}>
            {t('登出', 'Sign out', 'ログアウト')}
          </button>
        </header>
        {sync === 'failed' && (
          <div className="warning" role="alert">
            {t(
              '未儲存，請再確認價格。',
              'Not saved. Check rates and try again.',
              '未保存です。レートをご確認ください。',
            )}
          </div>
        )}
        {sync === 'saving' ? (
          <p role="status">{t('儲存中', 'Saving', '保存中')}</p>
        ) : (
          <Setup key={store.email} {...ctx} />
        )}
      </main>
    )
  if (page === 'display')
    return (
      <Playback
        c={ctx}
        available={boardAccess(store, !live, now) && fresh && (!live || store.history.length > 0)}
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
    links
      .filter(([key], i) => (!live || key !== 'billing') &&
        (phone ? [0, 1, 4].includes(i) : key !== 'admin' || (live && store.hasAdmin)))
      .map(([key, Icon, title, short], i) => (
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
              (phone &&
                key === 'settings' &&
                ['admin', 'setup', 'billing', 'devices', 'pair'].includes(page))
                ? 'current'
                : ''
            }
            title={title}
            aria-label={phone ? short : title}
            aria-current={page === key ? 'page' : undefined}
            onClick={() => go(key)}
          >
            <Icon size={phone ? 22 : 19} />
            <span>{phone ? short : title}</span>
            {!phone && key === 'devices' && <i>{store.devices.length}</i>}
          </button>
        </div>
      ))
  const days = live ? 0 : Math.max(0, Math.ceil((store.plan.end - now) / 86400000))
  const trial = !live && ['trial', 'scheduled'].includes(store.plan.status)
  const active = days > 0 && store.approved
  const badge = live
    ? t('已核准', 'Approved', '承認済み')
    : active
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
  const saveIndicator = (
    <span className={'sync-label ' + sync} role="status" aria-live="polite">
      {sync === 'saving' ? (
        <>
          <RefreshCw size={16} />
          {t('儲存中', 'Saving', '保存中')}
        </>
      ) : sync === 'failed' ? (
        t('未儲存', 'Not saved', '未保存')
      ) : sync === 'saved' && now - savedAt.current < 2500 ? (
        <>
          <Check size={17} />
          {t('已儲存', 'Saved', '保存済み')}
        </>
      ) : null}
    </span>
  )
  return (
    <div className="shell">
      <aside className="side">
        <button className="brand" onClick={() => go('display')}>
          {brand}
        </button>
        <nav className="side-nav">{nav()}</nav>
        <div className="bottom-side">
          {!live && (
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
          )}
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
        <div className="top-tools">
          {!live && (
            <button
              className="demo-pill"
              onClick={() => go('settings')}
              aria-label={t('測試版本', 'Demo version', 'デモ版')}
            >
              DEV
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
        </div>
        <div className="board-action">
          {saveIndicator}
          <button className="btn primary show-board" onClick={() => go('display')}>
            <Monitor size={22} />
            {t('顯示看板', 'Show board', '看板を表示')}
          </button>
        </div>
      </header>
      <main className="content" key={page + store.email}>
        {sync === 'failed' && (
          <div className="warning" role="alert">
            {t('未儲存，請重試', 'Not saved. Please retry.', '保存できません。再度お試しください。')}
            <button
              className="btn"
              onClick={() => {
                setSync('idle')
                if (live) void load()
              }}
            >
              {t('重新整理', 'Refresh', '再読込')}
            </button>
          </div>
        )}
        {!store.approved && !showAdmin && (
          <div className="warning">
            {t('等待審核', 'Pending approval.', '審査の完了をお待ちください。')}
          </div>
        )}
        {live && boardPage && !fresh && page !== 'appearance' ? (
          <div className="warning" role="status">
            {t(
              '暫無臺銀行情，恢復後即可調整匯率。',
              'Bank rates unavailable. Rate editing will resume automatically.',
              '現在レートが取得できません。再開までお待ちください。',
            )}
            <div className="actions">
              <button className="btn" onClick={() => void load()}>{t('重試', 'Retry', '再試行')}</button>
              <button className="btn primary" onClick={() => go('appearance')}>{t('調整外觀', 'Edit appearance', 'デザイン設定')}</button>
            </div>
          </div>
        ) : page === 'rates' ? (
          <Rates {...ctx} fresh={fresh} />
        ) : page === 'appearance' ? (
          <>
            {live && !fresh && <div className="warning" role="status">
              {t('行情暫停，外觀仍可調整。', 'Rates unavailable. Appearance can still be edited.', 'レート休止中。デザインは変更できます。')}
            </div>}
            <Appearance {...ctx} store={live && !fresh ? { ...store, pub: { ...store.pub, rates: store.pub.rates.map(r => ({ ...r, base: '' })) } } : store} />
          </>
        ) : page === 'setup' ? (
          <Setup {...ctx} />
        ) : !live && page === 'billing' ? (
          <Billing {...ctx} />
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
          {!live && (
            <button className="btn full" onClick={() => go('billing')}>
              {t('管理訂閱', 'Manage subscription', '契約管理')}
            </button>
          )}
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
    timer.current = window.setTimeout(() => set(false), 2800)
  }, [])
  const settings = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    c.go('rates')
  }, [c.go])
  useEffect(() => {
    show()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') settings()
      else if (e.key === 'Tab') show()
      else if ((e.key === 'Enter' || e.key === ' ') && e.target === document.body) {
        e.preventDefault()
        settings()
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      clearTimeout(timer.current)
      window.removeEventListener('keydown', key)
    }
  }, [show, settings])
  const transparent = available && c.store.pub.look.background === 'none'
  const label = c.t('設定', 'Settings', '設定')
  return (
    <main
      className={'playback merchant-board' + (transparent ? ' no-paper' : '')}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse') show()
      }}
    >
      {available ? (
        <Board
          pub={c.store.pub}
          demo={c.demo}
          demoEmblem={c.store.emblemAllowed ? c.store.demoEmblem : undefined}
        />
      ) : (
        <div className="stop">
          <Monitor size={40} />
          <h2>{c.t('暫停報價', 'Rates unavailable', 'レート表示休止中')}</h2>
        </div>
      )}
      <button className="board-hit" aria-label={label} onClick={settings}>
        <span className={'board-key ' + (visible || !available ? 'visible' : '')}>
          <Gear size={19} />
          {label}
        </span>
      </button>
      {document.fullscreenEnabled && (
        <button
          className={'board-expand ' + (visible ? 'visible' : '')}
          aria-label={c.t('全螢幕', 'Fullscreen', '全画面')}
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
            else void document.documentElement.requestFullscreen().catch(() => {})
            show()
          }}
        >
          <Expand size={20} />
        </button>
      )}
    </main>
  )
}
const screenPage = (offline ? location.hash.slice(1) : location.pathname).replace(/\/$/, '') === '/screen'
const kioskLang = stored<Lang>('lang', 'zh')
createRoot(document.getElementById('root')!).render(
  screenPage ? <Kiosk t={(zh, en, ja) => ({ zh, en, ja })[kioskLang]} /> : <App />,
)
