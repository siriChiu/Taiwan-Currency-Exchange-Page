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
  RotateCcw,
  Send,
  Store as StoreIcon,
} from 'lucide-react'
import { BankChoice, Board } from './Board'
import { Flag } from './Flag'
import { catalogRates, currencyName, exchangeAmount, quote, step, switchRule, units } from './rates'
import { access } from './ui'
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
        index: data.pub.id === pub.id ? data.index : 1,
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

type SetupProps = Context & { publish: (p: Publication) => Promise<boolean> }
export function Setup({ store, t, lang, demo, notify, publish, go }: SetupProps) {
  const exampleOnly = !demo && !access(store.plan.end, store.plan.status, store.approved)
  const source = exampleOnly
    ? {
        ...store.pub,
        rates: store.pub.rates.map((r) => ({
          ...r,
          base: catalogRates.find((c) => c.code === r.code)?.base || '',
        })),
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
  const [{ index, pub }, set] = useState(() => initial(storage, key, source))
  const [target, select] = useState('')
  const [saving, busy] = useState(false)
  const [local, persist] = useState(!!storage)
  const [batch, setBatch] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const finished = useRef(false)
  const { rates, look } = pub
  const selected = rates.filter((r) => r.enabled)
  const chosen = selected.find((r) => r.code === target) ?? selected[0]
  const invalid = selected.find((r) => !quote({ ...r, paused: false }))
  const complete = !!look.shop.trim() && selected.some((r) => quote(r)) && !invalid
  const conflict =
    pub.id !== store.pub.id ||
    pub.rates.some((r) => source.rates.find((x) => x.code === r.code)?.base !== r.base)
  const allowed = access(store.plan.end, store.plan.status, store.approved)
  const detail = [
    [
      t('店家資訊', 'Store', '店舗情報'),
      t('你的看板叫什麼名字？', 'Name your display', '看板に店名を表示'),
      t(
        '輸入顧客看到的店名，選擇看板語言。',
        'Enter the public store name and display language.',
        'お客様に表示する店名と言語を設定します。',
      ),
    ],
    [
      t('幣別', 'Currencies', '通貨'),
      t('店裡收哪些外幣？', 'Which currencies do you accept?', '取り扱う通貨を選択'),
      t(
        '僅選擇有現鈔買入價的受理幣別。',
        'Choose currencies with a cash buying rate.',
        '現金買取価格のある通貨だけ選択できます。',
      ),
    ],
    [
      t('差價', 'Pricing', '差額'),
      t('每單位少付多少？', 'Set your deductions', '差額を調整'),
      t(
        '逐幣調整，或用相同比例一次設定。',
        'Set each currency or apply one percentage to all.',
        '通貨別に調整、または同じ割合を一括設定できます。',
      ),
    ],
    [
      t('版型', 'Layout', 'レイアウト'),
      t('選擇看板樣式', 'Choose a layout', '看板のデザインを選択'),
      t(
        '日後可以在看板樣式中調整店標、配色與字級。',
        'Adjust branding, colors and text size later.',
        'ロゴや配色、文字サイズは後から変更できます。',
      ),
    ],
    [
      t('確認', 'Review', '確認'),
      t('確認收購價', 'Review buying rates', '買取レートを確認'),
      t(
        '以下金額均為每 1 單位外幣可換的新臺幣。',
        'Amounts are in TWD per unit of foreign currency.',
        '外貨1単位あたりの台湾ドルを表示します。',
      ),
    ],
  ]
  const names = [
    t('珠寶雙欄', 'Jade', 'ジュエリー'),
    t('經典牌告', 'Classic', '標準一覧'),
    t('大字方格', 'Grid', '大字タイル'),
    t('主力幣放大', 'Spotlight', '注目通貨'),
  ]
  const jump = (n: number) => {
    set({ index: n, pub })
    setBatch(false)
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true })
      title.current?.scrollIntoView({ block: 'nearest' })
    })
  }
  const editLook = (changes: Partial<Look>) =>
    set({ index, pub: { ...pub, look: { ...look, ...changes } } })
  const editRates = (fn: (rate: Rate) => Rate) => set({ index, pub: { ...pub, rates: rates.map(fn) } })
  const editOne = (changes: Partial<Rate>) => {
    setBatch(false)
    editRates((r) => (r.code === chosen.code ? { ...r, ...changes } : r))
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
      storage?.setItem(key, JSON.stringify({ index, pub }))
    } catch {
      persist(false)
    }
  }, [index, pub, key, storage])
  const finish = async () => {
    if (saving || !nextOk || conflict) return
    if (!allowed) {
      go('billing')
      return
    }
    busy(true)
    try {
      if (
        await publish({ ...pub, look: { ...look, shop: look.shop.trim() }, id: pub.id + 1, at: Date.now() })
      ) {
        finished.current = true
        try {
          storage?.removeItem(key)
        } catch {}
        notify(t('看板已發布', 'Display published', '看板を公開しました'))
        go('rates')
      }
    } catch {
      notify(
        t(
          '未能發布，請重試。',
          'Unable to publish. Try again.',
          '公開できませんでした。再試行してください。',
        ),
      )
    } finally {
      busy(false)
    }
  }
  const reset = () => {
    set({ index: 0, pub: source })
    select('')
    setBatch(false)
  }
  return (
    <section className="cw-setup">
      {exampleOnly && (
        <div className="warning">
          {t(
            '試排使用示範行情，啟用後請用正式基準重新核對。',
            'Sample rates. Review the live feed after activation.',
            'サンプルレートです。利用開始後に再確認してください。',
          )}
        </div>
      )}
      <div className="page-heading">
        <div>
          <h1 ref={title} tabIndex={-1}>
            {t('初始設定', 'Quick setup', '初期設定')}
          </h1>
          <p className="muted">
            {local
              ? t('草稿自動儲存在此瀏覽器', 'Draft saved in this browser', 'このブラウザに下書きを自動保存')
              : t('此瀏覽器無法保存草稿', 'Draft storage unavailable', '下書きを保存できません')}
          </p>
        </div>
        <button className="btn" onClick={() => go('rates')}>
          {t('稍後繼續', 'Finish later', 'あとで続ける')}
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="panel setup-surface">
        <ol aria-label={t('設定進度', 'Progress', '進捗')}>
          {detail.map(([name], i) => (
            <li key={i} className={i <= index ? 'is-ready' : ''}>
              <button
                aria-label={name}
                aria-current={i === index ? 'step' : undefined}
                disabled={i >= index || saving}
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
            <p className="muted">{detail[index][2]}</p>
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
                  maxLength={32}
                  onChange={(e) => editLook({ shop: e.target.value })}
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
                      disabled={!r.enabled && units(r.base) <= 0n}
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
                      <Board pub={{ ...pub, look: { ...look, theme } }} demo={demo || exampleOnly} />
                    </div>
                    <span>
                      {names[i]}
                      {theme === look.theme && <CheckCircle2 size={16} />}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {index === 3 && <BankChoice look={look} t={t} patch={editLook} />}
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
                <p className="muted">
                  {!store.approved
                    ? t(
                        '草稿已保留，通過審核後即可啟用。',
                        'Approval is required to activate.',
                        '承認後に有効化できます。',
                      )
                    : !allowed
                      ? t(
                          '先啟用試用或訂閱，再回來發布。',
                          'Activate a trial or subscribe before publishing.',
                          '公開するには体験または契約を開始してください。',
                        )
                      : t(
                          '確認後，所有看板將立即套用這組設定。',
                          'All displays will update once published.',
                          '公開後すべての看板に反映されます。',
                        )}
                </p>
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
              <Board pub={pub} demo={demo || exampleOnly} />
            </div>
            <p>
              {look.shop} · {names[themes.indexOf(look.theme)]} · {selected.length}{' '}
              {t('種幣別', 'currencies', '通貨')}
            </p>
          </div>
        </div>
        {conflict && (
          <div className="setup-conflict">
            {t(
              '已有新版，請重新載入再確認。',
              'New version available. Reload to review.',
              '新しい版を再読み込みしてください。',
            )}
            <button className="btn" onClick={reset}>
              <RotateCcw size={16} />
              {t('載入新版', 'Reload', '再読込')}
            </button>
          </div>
        )}
        <div className="setup-footer">
          <button className="btn ghost" disabled={index === 0 || saving} onClick={() => jump(index - 1)}>
            <ArrowLeft size={16} />
            {t('上一步', 'Back', '戻る')}
          </button>
          <button
            className="btn primary"
            disabled={!nextOk || saving || conflict}
            onClick={() => (index === 4 ? finish() : jump(index + 1))}
          >
            {index === 4 ? (
              allowed ? (
                <>
                  <Send size={16} />
                  {t('確認並發布', 'Publish', '公開する')}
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
