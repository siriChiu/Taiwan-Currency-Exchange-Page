import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  CircleDollarSign,
  Copy,
  History,
  LockKeyhole,
  LogOut,
  Plus,
  ReceiptText,
  Search,
  ShieldCheck,
  Store as Shop,
  TicketPercent,
  UsersRound,
  X,
} from 'lucide-react'
import {
  afterDiscount,
  amount,
  analyze,
  couponError,
  cycles,
  day,
  emblemPatch,
  examples,
  isoDay,
  labels,
} from './adminLogic'
import type { Context, Coupon, Cycle, Plan } from './types'
import { readLogo } from './Board'
import './Admin.css'

const tabs = [
  { label: '營運分析', icon: ChartNoAxesCombined },
  { label: '商家與訂閱', icon: UsersRound },
  { label: '方案售價', icon: CircleDollarSign },
  { label: '優惠碼', icon: TicketPercent },
  { label: '異動紀錄', icon: History },
]
const blankCode: Coupon = {
  code: '',
  active: true,
  cycles: [...cycles],
  kind: 'amount',
  value: 100,
  periods: 1,
  limit: 0,
  used: 0,
  ends: '',
}
type Note = { at: number; event: string }
type Desk = Context & { log: (s: string) => void }
const names = ['禾青珠寶', '星川銀樓', '晴和金飾', '南風兌換', '玉森珠寶', '喜日銀樓', '東林珠寶']
type Business = {
  name: string
  contact: string
  email: string
  approved: boolean
  emblemAllowed: boolean
  demoEmblem?: string
  state: string
  tier: string
  due: number
  active: number
  limit: number
  paid: number
  renew: number
  grant: number
}
function fixtures(date: number): Business[] {
  const ledger = examples(date)
  return names.map((name, i) => {
    const p = ledger[i]
    return {
      name,
      contact: ['余小姐', '李先生', '蔡先生', '鄭小姐', '林小姐', '王小姐', '徐小姐'][i],
      email: 'sample' + (i + 1) + '@example.com',
      approved: i !== 6,
      emblemAllowed: false,
      state: i === 6 ? '待審核' : i === 5 ? '試用中' : i === 3 ? '已取消待到期' : '訂閱中',
      tier: p ? labels[p.cycle] : '—',
      due: i === 6 ? 0 : date + [31, 363, 85, 19, 344, 3][i] * day,
      active: [2, 4, 2, 1, 3, 1, 0][i],
      limit: 5,
      paid: p?.net ?? 0,
      renew: [599, 5990, 1699, 0, 5990, 0, 0][i],
      grant: 0,
    }
  })
}
const planLabels: Record<Plan['status'], string> = {
  new: '尚未啟用',
  trial: '試用中',
  paid: '訂閱中',
  scheduled: '預約扣款',
  expired: '已到期',
}
function merchant(store: Context['store']): Business {
  const p = store.plan
  const active = p.status === 'paid' || p.status === 'scheduled'
  return {
    name: store.company,
    contact: store.contact,
    email: store.email,
    approved: store.approved,
    emblemAllowed: !!store.emblemAllowed,
    demoEmblem: store.demoEmblem,
    state: store.approved
      ? p.status === 'paid' && !p.auto
        ? '已取消待到期'
        : planLabels[p.status]
      : '待審核',
    tier: active ? labels[p.cycle] : '—',
    due: p.end,
    active: store.devices.length,
    limit: store.limit,
    paid: p.paid,
    renew: p.auto ? p.original : 0,
    grant: 0,
  }
}
function useStored<T>(name: string, init: () => T) {
  const [value, set] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(name) ?? 'null') ?? init()
    } catch {
      return init()
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(name, JSON.stringify(value))
    } catch {
      /* In-memory demo fallback */
    }
  }, [name, value])
  return [value, set] as const
}

export function Admin(ctx: Context) {
  const [access, enter] = useState(false)
  if (!ctx.demo)
    return (
      <div className="cw-admin">
        <h1>管理員驗證</h1>
        <p>請使用平台管理員帳號登入。</p>
      </div>
    )
  if (!access)
    return (
      <div className="cw-admin">
        <section className="panel am-gate">
          <span className="am-symbol">
            <ShieldCheck size={35} strokeWidth={1.7} />
          </span>
          <h1>平台管理中心</h1>
          <p>檢視訂閱收入、審核商家，管理方案與優惠碼。</p>
          <div className="am-hint">
            <LockKeyhole size={18} />
            正式環境限管理員帳號及雙重驗證登入。示範變更只儲存在這台裝置。
          </div>
          <button className="btn primary" onClick={() => enter(true)}>
            進入示範後台
            <ArrowRight size={17} />
          </button>
          <button className="btn ghost" onClick={() => ctx.go('rates')}>
            返回商家介面
          </button>
        </section>
      </div>
    )
  return <Dashboard {...ctx} leave={() => enter(false)} />
}

function Dashboard({ leave, ...ctx }: Context & { leave: () => void }) {
  const [tab, select] = useState(0)
  const [events, setEvents] = useStored<Note[]>('cw.dev1.admin.audit', () => [])
  const [origin] = useStored<number>('cw.dev1.admin.origin', Date.now)
  const [others, setOthers] = useStored<Business[]>('cw.dev1.admin.shops', () => fixtures(origin))
  const [search, setSearch] = useState('')
  const [filterCode, setFilterCode] = useState('')
  const companies = [merchant(ctx.store), ...others]
  const pending = companies.filter((b) => b.state === '待審核').length
  function log(event: string) {
    setEvents((old) => [{ at: Date.now(), event }, ...old].slice(0, 100))
    ctx.notify(event)
  }
  const desk = { ...ctx, log }
  return (
    <div className="cw-admin">
      <div className="am-heading">
        <div>
          <h1>平台管理中心</h1>
          <p>商家與訂閱營運 · 本機示範</p>
        </div>
        <button className="btn" onClick={leave}>
          <LogOut size={16} />
          登出後台
        </button>
      </div>
      <div className="am-tabs" role="group" aria-label="後台導覽">
        {tabs.map(({ label, icon: Icon }, i) => (
          <button
            key={i}
            aria-pressed={tab === i}
            onClick={(e) => {
              select(i)
              setSearch('')
              setFilterCode('')
              e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' })
            }}
          >
            <Icon size={17} />
            {label}
            {i === 1 && !!pending && <span>{pending}</span>}
          </button>
        ))}
      </div>
      <div key={tab} className="am-page">
        {tab === 0 && (
          <Analysis
            stamp={origin}
            code={filterCode}
            onClear={() => setFilterCode('')}
            inspect={(name) => {
              select(1)
              setSearch(name)
            }}
          />
        )}
        {tab === 1 && <Companies {...desk} {...{ companies, setOthers, search, setSearch }} />}
        {tab === 2 && <Pricing {...desk} />}
        {tab === 3 && (
          <Promos
            {...desk}
            view={(code) => {
              setFilterCode(code)
              select(0)
            }}
          />
        )}
        {tab === 4 && (
          <section className="panel am-card">
            <h2>管理員異動紀錄</h2>
            <p>顯示最近 100 筆本機操作 · 臺北時間</p>
            {events.length === 0 && <p className="am-empty">還沒有管理員操作紀錄。</p>}
            {events.map(({ event, at }, i) => (
              <div className="am-log" key={at + '-' + i}>
                <BadgeCheck size={18} />
                <div>
                  {event}
                  <small>
                    {new Date(at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}
                  </small>
                </div>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  )
}

const palette = ['#057e69', '#7dbeab', '#d8ad6b']
function Analysis({
  stamp,
  code,
  onClear,
  inspect,
}: {
  stamp: number
  code: string
  onClear: () => void
  inspect: (name: string) => void
}) {
  const [duration, choose] = useState(30)
  const [cycle, setCycle] = useState<Cycle | 'all'>('all')
  const [start, from] = useState(isoDay(stamp - 29 * day)),
    [end, to] = useState(isoDay(stamp))
  const stats = analyze(examples(stamp), start, end, cycle, code)
  const max = Math.max(1, ...stats.series.map((b) => b.net))
  let pct = 0
  const rings = stats.groups
    .map(({ net }, i) => {
      const x = pct
      pct += stats.total ? (net * 100) / stats.total : 0
      return palette[i] + ' ' + x + '% ' + pct + '%'
    })
    .join(',')
  const [hover, setHover] = useState(-1)
  const focus = stats.series[hover]
  return (
    <>
      <div className="am-row">
        <div className="am-seg">
          {[1, 7, 30, 0].map((n) => (
            <button
              key={n}
              aria-pressed={duration === n}
              onClick={() => {
                choose(n)
                setHover(-1)
                if (n) {
                  from(isoDay(stamp - (n - 1) * day))
                  to(isoDay(stamp))
                }
              }}
            >
              {n === 1 ? '今日' : n ? '近 ' + n + ' 天' : '自訂'}
            </button>
          ))}
        </div>
        <select
          aria-label="篩選計費週期"
          value={cycle}
          onChange={(e) => setCycle(e.target.value as Cycle | 'all')}
        >
          <option value="all">所有週期</option>
          {cycles.map((c) => (
            <option value={c} key={c}>
              {labels[c]}
            </option>
          ))}
        </select>
        {code && (
          <button className="btn" onClick={onClear}>
            {code}
            <X size={15} />
          </button>
        )}
      </div>
      {!duration && (
        <div className="am-row">
          <label>
            開始日期
            <input
              type="date"
              min="2000-01-01"
              max={end}
              value={start}
              onChange={(e) => {
                if (e.target.value && e.target.value <= end) from(e.target.value)
              }}
            />
          </label>
          <label>
            結束日期
            <input
              type="date"
              min={start}
              max={isoDay(stamp)}
              value={end}
              onChange={(e) => {
                if (e.target.value >= start && e.target.value <= isoDay(stamp)) to(e.target.value)
              }}
            />
          </label>
        </div>
      )}
      <div className="am-grid">
        <section className="panel am-card">
          <div className="am-row">
            <h2>期間實收</h2>
            <span className="am-chip">{stats.list.length} 筆入帳</span>
          </div>
          <div className="am-total" aria-live="polite">
            {amount(stats.total)}
          </div>
          <div className="am-caption">
            {focus
              ? focus.from + ' — ' + focus.to + ' · ' + amount(focus.net)
              : start + ' — ' + end + ' · 臺北時間'}
          </div>
          <div className="am-plot">
            {stats.series.map((b, i) => (
              <button
                key={b.from}
                aria-label={b.from + ' 至 ' + b.to + ' ' + amount(b.net)}
                onClick={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(-1)}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(-1)}
                aria-pressed={hover === i}
              >
                <i style={{ height: Math.max(2, (b.net / max) * 100) + '%' }} />
              </button>
            ))}
          </div>
          <div className="am-axis">
            <span>{start.slice(5)}</span>
            <span>{end.slice(5)}</span>
          </div>
        </section>
        <section className="panel am-card">
          <h2>收入組成</h2>
          <div className="am-breakdown">
            <div
              className="am-ring"
              style={{ background: stats.total ? 'conic-gradient(' + rings + ')' : '#e9efec' }}
            >
              <div>
                <strong>{stats.companies}</strong>
                <small>付費公司</small>
              </div>
            </div>
            <div>
              {stats.groups.map(({ cycle: c, net }, i) => (
                <button
                  key={c}
                  onClick={() => setCycle(cycle === c ? 'all' : c)}
                  aria-pressed={cycle === c}
                >
                  <i style={{ backgroundColor: palette[i] }} />
                  {labels[c]}
                  <strong>{amount(net)}</strong>
                </button>
              ))}
            </div>
          </div>
          <div className="am-line">
            <span>使用優惠碼實收</span>
            <b>{amount(stats.withCode)}</b>
          </div>
        </section>
      </div>
      <section className="panel am-card">
        <h2>交易明細</h2>
        <p>固定示範帳本，不含本機試訂閱。點選交易可查閱商家訂閱。</p>
        {stats.list.length === 0 && <p className="am-empty">這段期間沒有符合條件的入帳。</p>}
        {stats.list.map((p) => (
          <button key={p.id} className="am-entry" onClick={() => inspect(p.company)}>
            <span className="am-icon">
              <ReceiptText size={19} />
            </span>
            <span>
              <strong>{p.company}</strong>
              <small>
                {isoDay(p.at)} · {p.id}
              </small>
            </span>
            <span className="am-flex">{labels[p.cycle]}</span>
            {p.coupon && <span className="am-code">{p.coupon}</span>}
            <b>{amount(p.net)}</b>
            <ChevronRight size={16} />
          </button>
        ))}
      </section>
    </>
  )
}

type CompanyProps = Desk & {
  companies: Business[]
  setOthers: (b: Business[]) => void
  search: string
  setSearch: (s: string) => void
}
function Companies(props: CompanyProps) {
  const { companies, setOthers, search, setSearch, log, save, store } = props
  const [index, pick] = useState(-1)
  const [view, filter] = useState('全部狀態')
  const b = companies[index],
    own = index === 0
  const visible = companies
    .map((b, i) => ({ b, i }))
    .filter(
      ({ b }) =>
        (view === '全部狀態' || view === b.state) &&
        [b.name, b.email, b.contact].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
    )
  function update(next: Business, reason: string) {
    if (own) {
      const p = store.plan
      const trial = p.status === 'new' || p.status === 'expired'
      save({
        ...emblemPatch(store, next.emblemAllowed && store.demoEmblem === next.demoEmblem),
        emblemAllowed: next.emblemAllowed,
        demoEmblem: next.emblemAllowed ? next.demoEmblem : '',
        approved: next.approved,
        limit: next.limit,
        ...(next.due !== p.end
          ? {
              plan: {
                ...p,
                end: next.due,
                ...(trial ? { status: 'trial' as const, trialStart: Date.now() } : {}),
              },
            }
          : {}),
      })
    } else setOthers(companies.slice(1).map((o, i) => (i === index - 1 ? next : o)))
    log(b.name + ' · ' + reason)
    pick(-1)
  }
  return (
    <section className="panel am-card">
      <div className="am-row">
        <div className="am-search">
          <Search size={17} />
          <input
            type="search"
            placeholder="公司、聯絡人或信箱"
            aria-label="搜尋商家"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select value={view} aria-label="商家狀態" onChange={(e) => filter(e.target.value)}>
          {['全部狀態', ...new Set(companies.map((b) => b.state))].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <p>{visible.length} 家商家 · 選擇商家以調整登入上限或展延授權</p>
      {!visible.length && (
        <button
          className="btn"
          onClick={() => {
            setSearch('')
            filter('全部狀態')
          }}
        >
          清除篩選
        </button>
      )}
      {visible.map(({ b, i }) => (
        <button key={i} className="am-entry" onClick={() => pick(i)}>
          <span className="am-icon">
            <Shop size={18} />
          </span>
          <span>
            <strong>
              {b.name}
              {i === 0 ? ' · 本店' : ''}
            </strong>
            <small>
              {b.contact} · {b.active}／{b.limit} 台
            </small>
          </span>
          <span className="am-flex">{b.tier}</span>
          <span className={'am-chip' + (!b.approved ? ' wait' : '')}>{b.state}</span>
          <ChevronRight size={16} />
        </button>
      ))}
      {b && <MerchantDetail b={b} own={own} update={update} close={() => pick(-1)} />}
    </section>
  )
}

function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: React.ReactNode
}) {
  return (
    <dialog
      className="am-modal"
      ref={(el) => {
        if (el && !el.open) el.showModal()
      }}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="am-form">
        <div className="am-row">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="關閉" onClick={close}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
function MerchantDetail({
  b,
  own,
  update,
  close,
}: {
  b: Business
  own: boolean
  update: (b: Business, s: string) => void
  close: () => void
}) {
  const [limit, cap] = useState(b.limit),
    [days, grant] = useState(7)
  const [reason, write] = useState('')
  const [emblemAllowed, allow] = useState(!!b.emblemAllowed)
  const [demoEmblem, setEmblem] = useState(b.demoEmblem)
  const [reading, setReading] = useState(false)
  const [assetError, setAssetError] = useState(false)
  const emblemChange = !!b.emblemAllowed === emblemAllowed ? '' : emblemAllowed ? '開放行徽' : '撤銷行徽'
  const bad = !Number.isSafeInteger(limit) || limit < Math.max(1, b.active)
  const due = Math.max(Date.now(), b.due) + days * day
  const canGift = Number.isSafeInteger(days) && days > 0 && days <= 3650 && b.approved && b.renew === 0
  return (
    <Modal title={b.name} close={close}>
      <p>
        {b.contact} · {b.email}
      </p>
      <div className="am-summary">
        <div className="am-line">
          <strong>{b.state}</strong>
          <span>{b.tier}</span>
        </div>
        <div className="am-line">
          使用期限<b>{b.due ? isoDay(b.due) : '尚未啟用'}</b>
        </div>
        <div className="am-line">
          最近實付<b>{amount(b.paid)}</b>
        </div>
        <div className="am-line">
          續約原價<b>{b.renew ? amount(b.renew) : '未排定'}</b>
        </div>
      </div>
      <label>
        異動原因
        <input
          placeholder="例如 確認商家資料"
          maxLength={60}
          value={reason}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <label>
        同時登入上限 · 使用中 {b.active} 台
        <input type="number" min={1} step={1} value={limit || ''} onChange={(e) => cap(+e.target.value)} />
      </label>
      {bad && <p className="am-error">上限需為正整數，低於現有用量前請先登出裝置。</p>}
      <div className="am-summary">
        <label className="am-check">
          <input type="checkbox" checked={emblemAllowed} onChange={(e) => allow(e.target.checked)} />
          允許使用臺灣銀行行徽
        </label>
        <p>
          {b.emblemAllowed && !emblemAllowed
            ? '儲存後會關閉目前和歷史版本的行徽。再次開放後，商家須重新勾選。'
            : '可預先開放。平台備妥授權圖檔後，商家可自行選擇是否顯示。'}
        </p>
        {emblemAllowed && (
          <>
            <label>
              行徽圖檔 · 僅供本機測試
              <input
                aria-label="行徽圖檔"
                type="file"
                accept="image/png,image/webp"
                disabled={reading}
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0]
                  e.currentTarget.value = ''
                  if (!file) return
                  setReading(true)
                  setAssetError(false)
                  try {
                    setEmblem(await readLogo(file))
                  } catch {
                    setAssetError(true)
                  } finally {
                    setReading(false)
                  }
                }}
              />
            </label>
            {assetError && <p className="am-error">請使用 2 MB 以內的 PNG 或 WebP。</p>}
            {demoEmblem && (
              <div className="am-line">
                <img
                  src={demoEmblem}
                  alt="行徽預覽"
                  width="42"
                  height="42"
                  style={{ objectFit: 'contain' }}
                />
                <button
                  className="btn"
                  disabled={reading}
                  onClick={() => {
                    setEmblem('')
                    setAssetError(false)
                  }}
                >
                  移除圖檔
                </button>
              </div>
            )}
          </>
        )}
      </div>
      <div className="am-row">
        {!own && !b.approved && b.state === '待審核' && (
          <button
            className="btn"
            disabled={!reason.trim()}
            onClick={() => update({ ...b, state: '待補件' }, '要求補件 · ' + reason)}
          >
            退回補件
          </button>
        )}
        <button
          className="btn primary"
          disabled={bad || !reason.trim() || reading}
          onClick={() =>
            update(
              {
                ...b,
                approved: true,
                limit,
                emblemAllowed,
                demoEmblem: emblemAllowed ? demoEmblem : '',
                state: b.approved ? b.state : '尚未啟用',
              },
              [
                (b.approved ? '登入上限' : '核准') + ' ' + limit + ' 台',
                emblemChange,
                demoEmblem !== b.demoEmblem ? '更新行徽圖檔' : '',
                reason,
              ]
                .filter(Boolean)
                .join(' · '),
            )
          }
        >
          {b.approved ? '儲存設定' : '核准商家'}
        </button>
      </div>
      {b.approved && (
        <>
          <h3>人工授權</h3>
          {b.renew > 0 ? (
            <p>此合約已有扣款安排，請先核對並解除自動續訂，再進行展延。</p>
          ) : (
            <>
              <label>
                贈送天數
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={days || ''}
                  onChange={(e) => grant(+e.target.value)}
                />
              </label>
              <p>
                {canGift ? '展延至 ' + isoDay(due) + '，不增加實收金額。' : '請輸入 1 至 3,650 天的整數。'}
              </p>
              <button
                className="btn"
                disabled={!canGift || !reason.trim()}
                onClick={() =>
                  update(
                    {
                      ...b,
                      due,
                      grant: b.grant + days,
                      state: b.state === '試用中' ? '試用中' : '人工授權',
                    },
                    '贈送 ' + days + ' 天 · ' + reason,
                  )
                }
              >
                確認贈送並展延
              </button>
            </>
          )}
        </>
      )}
    </Modal>
  )
}

function Pricing({ catalog, setCatalog, log }: Desk) {
  const [prices, edit] = useState(catalog.prices)
  const [review, show] = useState(false)
  useEffect(() => {
    edit(catalog.prices)
    show(false)
  }, [catalog.prices])
  const changed = cycles.filter((c) => prices[c] !== catalog.prices[c])
  const bad = cycles.some((c) => !Number.isSafeInteger(prices[c]) || prices[c] <= 0 || prices[c] > 9999999)
  const conflict = catalog.coupons.find(
    (c) => c.active && (!c.ends || c.ends >= isoDay(Date.now())) && couponError(c, prices),
  )
  const change = changed
    .map((c) => labels[c] + ' ' + amount(catalog.prices[c]) + ' → ' + amount(prices[c]))
    .join('、')
  return (
    <section className="panel am-card">
      <h2>每家公司訂閱費</h2>
      <p>各期獨立定價。發布後只影響新訂、重新訂閱及變更週期。</p>
      <div className="am-prices">
        {cycles.map((c, i) => (
          <label key={c} className="am-summary">
            {labels[c]} · 每期新臺幣
            <input
              type="number"
              min={1}
              value={prices[c] || ''}
              onChange={(e) => edit({ ...prices, [c]: +e.target.value })}
            />
            <small>平均每月 {amount(Math.round(prices[c] / [1, 3, 12][i]))}</small>
          </label>
        ))}
      </div>
      {bad ? (
        <p className="am-error">價格需為 1 到 9,999,999 的整數。</p>
      ) : conflict ? (
        <p className="am-error">請先調整與新價衝突的優惠碼 {conflict.code}。</p>
      ) : null}
      <div className="am-actions">
        <button className="btn" disabled={!changed.length} onClick={() => edit(catalog.prices)}>
          還原
        </button>
        <button
          className="btn primary"
          disabled={!changed.length || bad || !!conflict}
          onClick={() => show(true)}
        >
          檢查並發布
        </button>
      </div>
      {review && (
        <Modal title="確認調整售價" close={() => show(false)}>
          <div className="am-summary">{change}</div>
          <p>既有訂閱保留簽約價格。歷史實收不會改變。</p>
          <button
            className="btn primary"
            onClick={() => {
              setCatalog({ ...catalog, prices })
              show(false)
              log('已發布新價 · ' + change)
            }}
          >
            立即發布新價
          </button>
        </Modal>
      )}
    </section>
  )
}

const term = (c: Coupon) =>
  !c.periods ? '持續優惠' : c.periods === 1 ? '僅首期' : '前 ' + c.periods + ' 期'
function Promos({ catalog, setCatalog, log, view }: Desk & { view: (code: string) => void }) {
  const [item, pick] = useState<{ value: Coupon; index: number } | null>(null)
  const [scope, setScope] = useState('one')
  function open(c: Coupon, index: number) {
    pick({ value: { ...c }, index })
    setScope(!c.periods ? 'all' : c.periods === 1 ? 'one' : 'n')
  }
  const c = item?.value
  const change = (p: Partial<Coupon>) => {
    if (item) pick({ ...item, value: { ...item.value, ...p } })
  }
  const problem =
    c &&
    (couponError(c, catalog.prices) ||
      (item?.index === -1 && catalog.coupons.some((old) => old.code === c.code) ? '此代碼已存在。' : '') ||
      (scope === 'n' && c.periods < 2 ? '多期優惠至少須有 2 期。' : '') ||
      (c.active && c.ends && c.ends < isoDay(Date.now()) ? '有效期限已過，請更新或停用此碼。' : ''))
  const close = () => pick(null)
  function commit(updated: Coupon, index: number) {
    const coupons = [...catalog.coupons]
    if (index === -1) coupons.unshift(updated)
    else coupons[index] = updated
    setCatalog({ ...catalog, coupons })
    close()
    log((index === -1 ? '已新增' : updated.active ? '已儲存' : '已停用') + '優惠碼 ' + updated.code)
  }
  return (
    <>
      <div className="am-row">
        <p>{catalog.coupons.length} 組代碼 · 停用後已成交的優惠照常生效。</p>
        <button className="btn primary" onClick={() => open(blankCode, -1)}>
          <Plus size={17} />
          新增優惠碼
        </button>
      </div>
      {catalog.coupons.map((v, i) => {
        const expired = v.ends && v.ends < isoDay(Date.now()),
          full = v.limit > 0 && v.used >= v.limit
        return (
          <section className="panel am-card" key={v.code}>
            <div className="am-row">
              <h2>
                <TicketPercent size={19} /> {v.code}
              </h2>
              <span className={'am-chip' + (!v.active || expired || full ? ' wait' : '')}>
                {!v.active ? '已停用' : expired ? '已到期' : full ? '已用完' : '啟用中'}
              </span>
            </div>
            <p>
              {v.kind === 'amount' ? '折抵 ' + amount(v.value) : '折抵 ' + v.value + '%'} ·{' '}
              {v.cycles.map((z) => labels[z]).join('、')} · {term(v)}
            </p>
            <div className="am-line">
              已核銷 {v.used}／{v.limit || '不限'}
              <span>{v.ends ? '至 ' + v.ends : '無截止日'}</span>
            </div>
            <div className="am-actions">
              <button className="btn ghost" onClick={() => view(v.code)}>
                <Activity size={16} />
                看實收
              </button>
              <button className="btn" onClick={() => open({ ...v, code: '', used: 0 }, -1)}>
                <Copy size={16} />
                複製
              </button>
              {v.active && (
                <button className="btn danger" onClick={() => commit({ ...v, active: false }, i)}>
                  停用
                </button>
              )}
              <button className="btn" onClick={() => open(v, i)}>
                編輯
              </button>
            </div>
          </section>
        )
      })}
      {item && c && (
        <Modal title={item.index === -1 ? '新增優惠碼' : '編輯優惠碼'} close={close}>
          <label>
            代碼
            <input
              maxLength={32}
              value={c.code}
              disabled={item.index >= 0}
              placeholder="例如 WELCOME100"
              onChange={(e) => change({ code: e.target.value.toUpperCase().trim() })}
            />
          </label>
          <div className="am-pair">
            <label>
              方式
              <select
                value={c.kind}
                onChange={(e) =>
                  change({
                    kind: e.target.value as Coupon['kind'],
                    value: e.target.value === 'amount' ? 100 : 10,
                  })
                }
              >
                <option value="amount">固定金額</option>
                <option value="percent">折抵百分比</option>
              </select>
            </label>
            <label>
              {c.kind === 'amount' ? '折抵金額（元）' : '折抵比例（%）'}
              <input
                type="number"
                min="1"
                value={c.value || ''}
                onChange={(e) => change({ value: +e.target.value })}
              />
            </label>
          </div>
          <div className="am-picker" aria-label="適用週期" role="group">
            {cycles.map((k) => (
              <button
                className="btn"
                aria-pressed={c.cycles.includes(k)}
                key={k}
                onClick={() =>
                  change({
                    cycles: cycles.filter((z) => (z === k ? !c.cycles.includes(z) : c.cycles.includes(z))),
                  })
                }
              >
                {c.cycles.includes(k) && <Check size={16} />}
                {labels[k]}
              </button>
            ))}
          </div>
          <div className="am-pair">
            <label>
              折抵期數
              <select
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value)
                  change({ periods: e.target.value === 'one' ? 1 : e.target.value === 'all' ? 0 : 2 })
                }}
              >
                <option value="one">僅首期</option>
                <option value="n">前幾期</option>
                <option value="all">持續優惠</option>
              </select>
            </label>
            {scope === 'n' && (
              <label>
                優惠期數
                <input
                  type="number"
                  min="2"
                  value={c.periods || ''}
                  onChange={(e) => change({ periods: +e.target.value })}
                />
              </label>
            )}
            <label>
              次數上限
              <input
                type="number"
                min="0"
                placeholder="不限"
                value={c.limit || ''}
                onChange={(e) => change({ limit: +e.target.value })}
              />
            </label>
            <label>
              截止日期（選填）
              <input type="date" value={c.ends} onChange={(e) => change({ ends: e.target.value })} />
            </label>
            <label className="am-check">
              <input
                type="checkbox"
                checked={c.active}
                onChange={(e) => change({ active: e.target.checked })}
              />
              開放使用
            </label>
          </div>
          {problem ? (
            <p role="alert" className="am-error">
              {problem}
            </p>
          ) : (
            <div className="am-summary">
              {c.cycles.map((k) => (
                <div className="am-line" key={k}>
                  {labels[k]}
                  <b>
                    {term(c)} {amount(afterDiscount(c, catalog.prices[k]))}
                  </b>
                </div>
              ))}
            </div>
          )}
          <button className="btn primary" disabled={!!problem} onClick={() => commit(c, item.index)}>
            儲存優惠碼
          </button>
        </Modal>
      )}
    </>
  )
}
