import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Globe2,
  Minus,
  Monitor,
  Plus,
  Store as StoreIcon,
} from 'lucide-react'
import { BankChoice, Board } from './Board'
import { Flag } from './Flag'
import { currencyName, exchangeAmount, quote, step, switchRule, units } from './rates'
import { boardAccess } from './ui'
import type { Context, Lang, Look, Publication, Rate } from './types'
import './Setup.css'

const languages: [Lang, string][] = [
  ['zh', '繁體中文'],
  ['en', 'English'],
  ['ja', '日本語'],
]
const themes: Look['theme'][] = ['jade', 'classic', 'grid', 'focus']
type Draft = { index: number; pub: Publication }

function initial(storage: Storage | undefined, key: string, pub: Publication): Draft {
  try {
    const data = JSON.parse(storage?.getItem(key) || 'null') as Draft | null
    if (
      data &&
      data.pub.id === pub.id &&
      Number.isInteger(data.index) &&
      data.index >= 0 &&
      data.index <= 4 &&
      typeof data.pub.look.shop === 'string' &&
      themes.includes(data.pub.look.theme) &&
      languages.some(([id]) => data.pub.look.lang === id) &&
      Array.isArray(data.pub.rates)
    ) {
      const rates = pub.rates.map((r) => {
        const d = data.pub.rates.find((x) => x.code === r.code)
        return d && typeof d.deduction === 'string' && ['fixed', 'percent'].includes(d.mode)
          ? { ...r, enabled: Boolean(d.enabled), mode: d.mode, deduction: d.deduction }
          : r
      })
      const { lang, shop, theme } = data.pub.look
      return {
        index: data.index,
        pub: {
          ...pub,
          rates,
          look: { ...pub.look, lang, shop, theme, bankEmblem: !!data.pub.look.bankEmblem },
        },
      }
    }
  } catch {}
  return { index: 0, pub }
}

export function Setup({ store, t, lang, demo, changeBoard, go }: Context) {
  const allowed = boardAccess(store, demo)
  // Don't turn the initial zero-spread defaults into customer prices while
  // the merchant is still choosing currencies or typing the shop's name.
  const firstSetup = !demo && !store.history.length
  const staged = !allowed || firstSetup
  const source = firstSetup
    ? {
        ...store.pub,
        rates: store.pub.rates.map((r) => ({ ...r, enabled: r.enabled && !!r.base })),
      }
    : store.pub
  const key = 'cw.setup.v1.' + (demo ? 'demo.' : 'live.') + store.email
  const storage = (() => {
    try {
      return demo ? localStorage : sessionStorage
    } catch {
      return undefined
    }
  })()
  const [draft, set] = useState(() => initial(storage, key, source))
  const { index } = draft
  const [target, select] = useState('')
  const [local, persist] = useState(!!storage)
  const [typing, setTyping] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ code: string; value: string } | null>(null)
  const [confirmed, confirmZero] = useState('')
  // Refresh the feed without discarding choices made in the initial wizard.
  const base = firstSetup
    ? {
        ...draft.pub,
        id: store.pub.id,
        at: store.pub.at,
        bannerVersion: store.pub.bannerVersion,
        rates: draft.pub.rates.map((r) => ({
          ...r,
          base: store.pub.rates.find((current) => current.code === r.code)?.base ?? '',
        })),
      }
    : staged
      ? draft.pub
      : store.pub
  const pub = {
    ...base,
    look: {
      ...base.look,
      shop: typing ?? base.look.shop,
      bankEmblem: !!store.emblemAllowed && !!base.look.bankEmblem,
    },
    rates: editing
      ? base.rates.map((r) => (r.code === editing.code ? { ...r, deduction: editing.value } : r))
      : base.rates,
  }
  const [batch, setBatch] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const finished = useRef(false)
  const { rates, look } = pub
  const selected = rates.filter((r) => r.enabled)
  const chosen = selected.find((r) => r.code === target) ?? selected[0]
  const invalid = selected.find((r) => !quote({ ...r, paused: false }))
  const noSpread = firstSetup
    ? selected
        .filter((r) => !r.paused && units(r.deduction) === 0n)
        .map((r) => r.code)
        .join(', ')
    : ''
  const reviewKey = noSpread ? store.pub.id + ':' + noSpread : ''
  const complete = !!look.shop.trim() && selected.some((r) => quote(r)) && !invalid
  const detail = [
    [t('店家', 'Store', '店名'), t('店名與語言', 'Name and language', '店名と言語')],
    [t('幣別', 'Currencies', '通貨'), t('選擇幣別', 'Choose currencies', '通貨を選択')],
    [t('差價', 'Pricing', '差額'), t('調整差價', 'Adjust deductions', '差額を調整')],
    [t('版型', 'Layout', 'デザイン'), t('選擇版型', 'Choose layout', 'レイアウトを選択')],
    [t('確認', 'Review', '確認'), t('確認價格', 'Review rates', 'レートの確認')],
  ]
  const names = [
    t('珠寶雙欄', 'Jade', 'ジュエリー'),
    t('經典牌告', 'Classic', '標準一覧'),
    t('大字方格', 'Grid', '大字タイル'),
    t('主力幣放大', 'Spotlight', '注目通貨'),
  ]
  const jump = (n: number) => {
    confirmZero('')
    set({ index: n, pub })
    setEditing(null)
    setTyping(null)
    setBatch(false)
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true })
      title.current?.scrollIntoView({ block: 'nearest' })
    })
  }
  const editLook = (changes: Partial<Look>) => {
    if (staged) set({ index, pub: { ...pub, look: { ...look, ...changes } } })
    else if (changes.shop === undefined || changes.shop.trim()) changeBoard({ look: changes })
  }
  const editRates = (fn: (rate: Rate) => Rate) => {
    const next = rates.map(fn)
    if (staged) set({ index, pub: { ...pub, rates: next } })
    else if (next.some((r) => r.enabled) && next.every((r) => !r.enabled || quote({ ...r, paused: false })))
      changeBoard({ rates: next })
  }
  const editOne = (changes: Partial<Rate>) => {
    setBatch(false)
    const next = { ...chosen, ...changes }
    setEditing(quote({ ...next, paused: false }) ? null : { code: chosen.code, value: next.deduction })
    editRates((r) => (r.code === chosen.code ? next : r))
  }
  const nextOk = [
    !!look.shop.trim(),
    selected.length > 0 && selected.every((r) => units(r.base) > 0n),
    complete,
    complete,
    complete,
  ][index]
  const preview = chosen && quote({ ...chosen, paused: false })
  const paused = t('已暫停', 'Paused', '停止中')
  const applyAll = () => {
    editRates((r) => (r.enabled ? { ...r, mode: 'percent', deduction: chosen.deduction } : r))
    setBatch(true)
  }
  useEffect(() => {
    if (finished.current) return
    try {
      storage?.setItem(key, JSON.stringify({ index, pub: staged ? pub : store.pub }))
    } catch {
      persist(false)
    }
  }, [index, draft, staged, store.pub, key, storage])
  const finish = () => {
    if (!nextOk || (reviewKey && confirmed !== reviewKey)) return
    if (!allowed) {
      if (demo) go('billing')
      return
    }
    if (!store.history.length) changeBoard({ look: pub.look, rates: pub.rates })
    finished.current = true
    try {
      if (!firstSetup) storage?.removeItem(key)
    } catch {}
    go('display')
  }
  return (
    <section className="cw-setup">
      <div className="page-heading">
        <div>
          <h1 ref={title} tabIndex={-1}>
            {t('初始設定', 'Quick setup', '初期設定')}
          </h1>
          {!local && (
            <p className="muted">{t('無法保存進度', 'Progress unavailable', '進捗を保存できません')}</p>
          )}
        </div>
        {!firstSetup && (
          <button className="btn" onClick={() => go('rates')}>
            {t('稍後繼續', 'Finish later', 'あとで続ける')}
            <ChevronRight size={16} />
          </button>
        )}
      </div>
      <div className="panel setup-surface">
        <ol aria-label={t('設定進度', 'Progress', '進捗')}>
          {detail.map(([name], i) => (
            <li key={i} className={i <= index ? 'is-ready' : ''}>
              <button
                aria-label={name}
                aria-current={i === index ? 'step' : undefined}
                disabled={i >= index}
                onClick={() => jump(i)}
              >
                <i>{i < index ? <Check size={15} /> : i + 1}</i>
                <span>{name}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className="setup-layout">
          <div className="setup-step" key={index}>
            <div className="eyebrow">
              {detail[index][0]}　{index + 1} / 5
            </div>
            <h2>{detail[index][1]}</h2>

            {index === 0 && (
              <>
                <label className="setup-label" htmlFor="setup-name">
                  <StoreIcon size={16} />
                  {t('看板店名', 'Store name', '店名')}
                </label>
                <input
                  className="field"
                  id="setup-name"
                  value={look.shop}
                  maxLength={80}
                  onChange={(e) => {
                    setTyping(e.target.value)
                    if (!(e.nativeEvent as InputEvent).isComposing) editLook({ shop: e.target.value })
                  }}
                  onCompositionEnd={(e) => editLook({ shop: e.currentTarget.value })}
                  onBlur={() => {
                    if (typing?.trim()) setTyping(null)
                  }}
                />
                <div className="setup-label">
                  <Globe2 size={16} />
                  {t('看板語言', 'Display language', '看板の言語')}
                </div>
                <div className="setup-segment">
                  {languages.map(([id, l]) => (
                    <button key={id} aria-pressed={look.lang === id} onClick={() => editLook({ lang: id })}>
                      {l}
                    </button>
                  ))}
                </div>
              </>
            )}
            {index === 1 && (
              <>
                <div className="setup-label">
                  {t('已選擇', 'Selected', '選択中')} {selected.length} / {rates.length}
                </div>
                <div className="setup-money">
                  {rates.map((r) => (
                    <button
                      key={r.code}
                      aria-pressed={r.enabled}
                      disabled={r.enabled ? selected.length === 1 : units(r.base) <= 0n}
                      onClick={() =>
                        editRates((x) => (x.code === r.code ? { ...x, enabled: !x.enabled } : x))
                      }
                    >
                      <Flag code={r.code} size={24} />
                      <span>
                        <b>{r.code}</b>
                        <small>
                          {r.base ? currencyName(r.code, lang) : t('缺價', 'Unavailable', '未取得')}
                        </small>
                      </span>
                      <i>{r.enabled && <Check size={13} />}</i>
                    </button>
                  ))}
                </div>
              </>
            )}
            {index === 2 && chosen && (
              <>
                <div className="setup-picker">
                  {selected.map((r) => (
                    <button
                      key={r.code}
                      aria-pressed={chosen.code === r.code}
                      onClick={() => {
                        select(r.code)
                        setEditing(null)
                        setBatch(false)
                      }}
                    >
                      <Flag code={r.code} size={18} />
                      {r.code}
                      {!quote({ ...r, paused: false }) && <b className="bad">!</b>}
                    </button>
                  ))}
                </div>
                <div className="setup-segment">
                  <button
                    aria-pressed={chosen.mode === 'fixed'}
                    onClick={() => editOne(switchRule(chosen, 'fixed'))}
                  >
                    {t('固定額', 'Fixed', '定額')} · TWD
                  </button>
                  <button
                    aria-pressed={chosen.mode === 'percent'}
                    onClick={() => editOne(switchRule(chosen, 'percent'))}
                  >
                    {t('百分比', 'Percent', '割合')} · %
                  </button>
                </div>
                <div className="setup-entry">
                  <button
                    aria-label={t('減少扣減', 'Reduce deduction', '差額を減らす')}
                    disabled={units(chosen.deduction) <= 0n}
                    onClick={() => editOne({ deduction: step(chosen, -1) })}
                  >
                    <Minus size={18} />
                  </button>
                  <input
                    aria-label={t('差價', 'Deduction', '差額')}
                    inputMode="decimal"
                    value={chosen.deduction}
                    maxLength={13}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => editOne({ deduction: e.target.value.replace(/[。,]/, '.') })}
                  />
                  <button
                    aria-label={t('增加扣減', 'Increase deduction', '差額を増やす')}
                    onClick={() => editOne({ deduction: step(chosen, 1) })}
                  >
                    <Plus size={18} />
                  </button>
                </div>
                <div className="setup-example" aria-live="polite">
                  <div>
                    {chosen.code} <b>{chosen.base}</b>
                    <ArrowRight size={17} />
                    <strong>{preview || '—'}</strong>
                    {chosen.paused && paused}
                  </div>
                  {preview && (
                    <small>
                      100 {chosen.code} = {exchangeAmount(preview, '100')} TWD
                    </small>
                  )}
                </div>
                {chosen.mode === 'percent' && selected.length > 1 && (
                  <button className="btn full" disabled={!preview || batch} onClick={applyAll}>
                    {batch ? (
                      <>
                        <Check size={16} />
                        {t('已全部套用', 'Applied to all', '適用済み')}
                      </>
                    ) : (
                      t(
                        '套用此比例至所有已選幣別',
                        'Apply percentage to all selected',
                        '選択した全通貨に同じ割合を適用',
                      )
                    )}
                  </button>
                )}
              </>
            )}
            {index === 3 && (
              <div className="setup-patterns">
                {themes.map((theme, i) => (
                  <button
                    key={theme}
                    aria-pressed={theme === look.theme}
                    onClick={() => editLook({ theme })}
                  >
                    <div className="setup-mini" aria-hidden="true">
                      <Board
                        demoEmblem={store.emblemAllowed ? store.demoEmblem : undefined}
                        pub={{ ...pub, look: { ...look, theme } }}
                        demo={demo}
                      />
                    </div>
                    <span>
                      {names[i]}
                      {theme === look.theme && <CheckCircle2 size={16} />}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {index === 3 && (
              <BankChoice
                demoEmblem={store.demoEmblem}
                bannerVersion={store.pub.bannerVersion}
                allowed={store.emblemAllowed}
                look={look}
                t={t}
                patch={editLook}
              />
            )}
            {index === 4 && (
              <>
                <div className="setup-review">
                  {selected.map((r) => (
                    <button
                      key={r.code}
                      onClick={() => {
                        select(r.code)
                        jump(2)
                      }}
                    >
                      <Flag code={r.code} size={22} />
                      <b>{r.code}</b>
                      <span>
                        −{r.deduction}
                        {r.mode === 'percent' ? '%' : ''}
                      </span>
                      <strong>{r.paused ? paused : quote(r) || '—'}</strong>
                      <ChevronRight size={14} />
                    </button>
                  ))}
                </div>
                {reviewKey && (
                  <label className="setup-zero">
                    <input
                      type="checkbox"
                      checked={confirmed === reviewKey}
                      onChange={(e) => confirmZero(e.target.checked ? reviewKey : '')}
                    />
                    <span>
                      {t(
                        '確認以下幣別不扣差價',
                        'Use the bank rate without a deduction',
                        '下記の通貨は差額なしで表示',
                      )}
                      <b>{noSpread}</b>
                    </span>
                  </label>
                )}
                {demo && !allowed && (
                  <p className="muted">
                    {!store.approved
                      ? t('等待審核', 'Pending approval', '承認待ち')
                      : t('請啟用試用或訂閱', 'Start trial or subscribe', '体験または契約を開始')}
                  </p>
                )}
              </>
            )}
            {!nextOk && (
              <p className="setup-error" role="alert">
                {index === 0
                  ? t('請填寫店名', 'Enter a store name', '店名を入力してください')
                  : invalid
                    ? invalid.code +
                      ' · ' +
                      t('請檢查扣減與買入價', 'Check deduction and rate', '差額と買取レートを確認')
                    : t(
                        '至少選擇一種有報價且未暫停的幣別',
                        'Select at least one available currency.',
                        '有効な通貨を選択してください。',
                      )}
              </p>
            )}
          </div>
          <div className="setup-live">
            <div className="setup-label">
              <Monitor size={16} />
              {t('即時預覽', 'Preview', 'プレビュー')}
            </div>
            <div className="setup-screen">
              <Board
                demoEmblem={store.emblemAllowed ? store.demoEmblem : undefined}
                pub={pub}
                demo={demo}
              />
            </div>
            <p>
              {look.shop} · {names[themes.indexOf(look.theme)]} · {selected.length}{' '}
              {t('種幣別', 'currencies', '通貨')}
            </p>
          </div>
        </div>
        <div className="setup-footer">
          <button className="btn ghost" disabled={index === 0} onClick={() => jump(index - 1)}>
            <ArrowLeft size={16} />
            {t('上一步', 'Back', '戻る')}
          </button>
          <button
            className="btn primary"
            disabled={!nextOk || (index === 4 && Boolean(reviewKey) && confirmed !== reviewKey)}
            onClick={() => (index === 4 ? finish() : jump(index + 1))}
          >
            {index === 4 ? (
              allowed || !demo ? (
                <>
                  <Check size={16} />
                  {t('完成', 'Done', '完了')}
                </>
              ) : (
                t('查看訂閱', 'Subscription', '契約管理')
              )
            ) : (
              <>
                {t('下一步', 'Next', '次へ')}
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  )
}
