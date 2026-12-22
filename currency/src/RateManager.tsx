import { useState, useEffect } from 'react'
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  History,
  Maximize,
  Minus,
  Plus,
  SlidersHorizontal,
  Send,
  PencilLine,
  Eye,
  Pause,
  Play,
  Monitor,
  Undo2,
  ArrowRight,
} from 'lucide-react'
import { Flag } from './Flag'
import { Board } from './Board'
import { Dialog, dateTime, access } from './ui'
import type { Rate, Context, Publication } from './types'
import {
  currencyName,
  quote,
  step,
  switchRule,
  exchangeAmount,
  units,
  forPrice,
  tickPrice,
  hypothetical,
} from './rates'
type Props = Context & { publish: (p: Publication) => Promise<boolean>; fresh: boolean }
const valid = (r: Rate) => !r.base || !!quote({ ...r, paused: false })
const equal = (a: Rate[], b: Rate[]) => JSON.stringify(a) === JSON.stringify(b)
const fmt = (v: string) => v || '—'
export function Rates(c: Props) {
  const { store, notify, t, lang, go, publish, fresh } = c
  const { pub } = store
  const first = !c.demo && !store.history.length
  const usd = pub.rates.find((r) => r.code === 'USD')!
  const nextUSD = usd.base === '32.00' ? '32.50' : '32.00'
  const simulatedUSD = { ...usd, base: nextUSD }
  function runSample() {
    if (!c.demo || draft) return
    c.save({
      pub: {
        ...pub,
        id: pub.id + 1,
        at: Date.now(),
        rates: pub.rates.map((r) => (r.code === 'USD' ? simulatedUSD : r)),
      },
    })
    close()
    notify(
      t(
        '已模擬更新美元基準，差價規則維持不變',
        'USD sample changed. Rules kept.',
        'ドルの基準を変更しました',
      ),
    )
  }
  const key = 'cw.dev1.draft.' + (c.demo ? 'demo.' : 'live.') + store.email
  const [draft, setDraft] = useState<{ id: number; rates: Rate[] } | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) || 'null')
    } catch {
      return null
    }
  })
  useEffect(() => {
    try {
      if (draft) sessionStorage.setItem(key, JSON.stringify(draft))
      else sessionStorage.removeItem(key)
    } catch {}
  }, [draft, key])
  const [modal, setModal] = useState(''),
    [selected, select] = useState('USD'),
    [find, setFind] = useState(''),
    [amount, enter] = useState('100'),
    [currency, pick] = useState('USD'),
    [pct, setPct] = useState('3.75'),
    [saving, busy] = useState(false)
  const [target, setTarget] = useState<string | null>(null)
  const [batch, setBatch] = useState<string[]>([])
  const rates = draft?.rates || pub.rates
  const enabled = rates.filter((r) => r.enabled)
  const active = enabled.filter((r) => !r.paused && !!quote(r))
  const current = active.find((r) => r.code === currency) ?? active[0]
  const picked = rates.find((r) => r.code === selected)!
  const higher = tickPrice(picked, 1),
    lower = tickPrice(picked, -1)
  const example = hypothetical(picked)
  const badTarget = target !== null && !forPrice(picked, target)
  const diff = rates.filter((r, i) => !equal([r], [pub.rates[i]]))
  const hasChanges = !!diff.length
  const remember = () => {
    if (!draft) return
    setDraft(null)
    notify(t('已放棄未發布變更', 'Draft discarded', '変更を破棄しました'))
  }
  const changes = diff.length
  const conflict = draft && draft.id !== pub.id
  const invalid =
    enabled.some((r) => !valid(r)) ||
    rates.some(
      (r) => units(r.deduction) < 0n || (r.mode === 'percent' && units(r.deduction) >= 10000000000n),
    )
  const available = access(store.plan.end, store.plan.status, store.approved) && fresh
  const visible = enabled
  function edit(next: Rate[]) {
    setDraft(equal(pub.rates, next) ? null : { id: draft?.id ?? pub.id, rates: next })
  }
  function update(code: string, patch: Partial<Rate>) {
    setTarget(null)
    edit(rates.map((r) => (r.code === code ? { ...r, ...patch } : r)))
  }
  function open(code: string) {
    setTarget(null)
    select(code)
    setModal('edit')
  }
  function close() {
    setModal('')
  }
  function reorder(i: number, d: number) {
    const next = rates.slice()
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    edit(next)
  }
  function rebase() {
    const next = rates.map((r) => ({ ...r, base: pub.rates.find((x) => x.code === r.code)?.base ?? '' }))
    setDraft({ rates: next, id: pub.id })
    setModal('review')
  }
  async function confirm() {
    if (saving || invalid || !enabled.length || conflict || !available) return
    busy(true)
    try {
      if (await publish({ ...pub, rates, id: pub.id + 1, at: Date.now() })) {
        setDraft(null)
        close()
        notify(t('已發布最新收購價', 'Rates published', 'レートを公開しました'))
      }
    } finally {
      busy(false)
    }
  }
  const adjust = (r: Rate) => (
    <div className={'stepper' + (!valid(r) ? ' invalid' : '')}>
      <button
        disabled={!r.base || units(r.deduction) <= 0n}
        aria-label={r.code + t(' 減少差價', ' decrease deduction', ' 差額を下げる')}
        onClick={() => update(r.code, { deduction: step(r, -1) })}
      >
        <Minus size={15} />
      </button>
      <div>
        <input
          aria-label={r.code + t(' 差價', ' deduction', ' 差額')}
          inputMode="decimal"
          disabled={!r.base}
          style={{
            width:
              r.deduction.length > 7 ? Math.min(7.5, r.deduction.length * 0.61 + 0.55) + 'em' : undefined,
          }}
          maxLength={13}
          value={r.deduction}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) =>
            update(r.code, { deduction: e.target.value.replace('。', '.').replace(',', '.') })
          }
        />
        {r.mode === 'percent' && <span>%</span>}
      </div>
      <button
        disabled={!r.base}
        aria-label={r.code + t(' 增加差價', ' increase deduction', ' 差額を上げる')}
        onClick={() => update(r.code, { deduction: step(r, 1) })}
      >
        <Plus size={15} />
      </button>
    </div>
  )
  const modeName = (r: Rate) =>
    r.mode === 'percent' ? t('百分比', 'Percent', '割合') : t('固定額', 'Fixed', '定額')
  const changeMode = (r: Rate) => update(r.code, switchRule(r, r.mode === 'percent' ? 'fixed' : 'percent'))
  const last = dateTime(pub.at, true)
  const latest = Date.now() - (Date.now() % 3600000) + 3600000
  const board = <Board pub={{ ...pub, rates }} demo={c.demo} />

  return (
    <>
      <div className="page-heading rates-heading">
        <div>
          <h1>{t('匯率管理', 'Exchange rates', 'レート管理')}</h1>
          <div className="rates-sub">
            {t('臺銀現鈔買入', 'Bank of Taiwan · Cash buying', '台湾銀行・現金買取')}
            <i />
            {t('每小時更新', 'Hourly', '毎時更新')}
            <i />
            {c.demo ? (
              <button className="demo-next" onClick={() => setModal('simulate')}>
                {t('模擬下次更新', 'Simulate next hour', '次の更新を試す')}
                <ChevronRight size={13} />
              </button>
            ) : (
              <>
                {t('下次', 'Next', '次回')} {dateTime(latest, true)}
              </>
            )}
          </div>
        </div>
        <div className="toolbar">
          <button
            className="btn"
            aria-label={t('發布紀錄', 'History', '履歴')}
            onClick={() => setModal('history')}
          >
            <History size={17} />
            {t('發布紀錄', 'History', '履歴')}
          </button>
          <button className="btn primary" onClick={() => setModal('review')}>
            <Send size={16} />
            {changes
              ? t('立即發布', 'Publish', '今すぐ公開')
              : t('發布看板', 'Publish board', '看板を公開')}
            {!!changes && <b>{changes}</b>}
          </button>
        </div>
      </div>
      {hasChanges && (
        <div className="mobile-draft">
          <button
            className="icon-btn"
            aria-label={t('復原草稿', 'Discard draft', '下書きを破棄')}
            onClick={remember}
          >
            <Undo2 size={19} />
          </button>
          <button className="btn ghost" onClick={() => setModal('full')}>
            <Eye size={16} />
            {t('預覽', 'Preview', 'プレビュー')}
          </button>
          <button className="btn primary" onClick={() => setModal('review')}>
            {t('核對變更', 'Review', '確認')} · {changes}
            <ArrowRight size={15} />
          </button>
        </div>
      )}
      {!available && (
        <div className="warning">
          {!fresh
            ? t(
                '行情無法核實，已暫停展示',
                'Feed unavailable. Display paused.',
                '情報未確認のため表示停止中',
              )
            : t('尚未取得有效使用權', 'No active access', '利用権がありません')}
          <button className="btn" onClick={() => go('billing')}>
            {t('查看訂閱', 'Subscription', '契約情報')}
          </button>
        </div>
      )}
      {conflict && (
        <div className="warning">
          {t('已有新版，請重新核對差價', 'New version available', '新しい版があります')}
          <button className="btn" onClick={rebase}>
            {t('重新核對', 'Review changes', '再確認')}
          </button>
        </div>
      )}
      <div className="workspace">
        <section className="panel rate-panel">
          <div className="section-head">
            <h2>
              {t('收購匯率', 'Buy rates', '買取レート')} <span className="count">{enabled.length}</span>
            </h2>
            <div className="actions">
              <button
                className="btn ghost"
                onClick={() => {
                  setBatch(enabled.filter((r) => r.base).map((r) => r.code))
                  setModal('batch')
                }}
              >
                <SlidersHorizontal size={16} />
                {t('批次調整', 'Batch edit', '一括調整')}
              </button>
              <button className="btn" onClick={() => setModal('manage')}>
                <Plus size={17} />
                {t('管理幣別', 'Currencies', '通貨管理')}
              </button>
            </div>
          </div>
          <div className="rt-scroll">
            <div className="r-grid r-label">
              <span>{t('幣別', 'Currency', '通貨')}</span>
              <span>{t('臺銀買入', 'Bank rate', '銀行レート')}</span>
              <button onClick={() => setModal('help')}>
                {t('差價設定', 'Deduction', '差額設定')}
                <CircleHelp size={14} />
              </button>
              <span>{t('本店收購價', 'Our rate', '買取価格')}</span>
              <span />
            </div>
            {visible.map((r) => {
              const dirty = diff.includes(r),
                name = currencyName(r.code, lang)
              return (
                <div key={r.code} className={'r-grid r-row' + (dirty ? ' changed' : '')}>
                  <button className="r-name" onClick={() => open(r.code)}>
                    <Flag code={r.code} />
                    <span>
                      <strong>{r.code}</strong>
                      <small>{name}</small>
                    </span>
                  </button>
                  <span className="r-base">{fmt(r.base)}</span>
                  <div className="tune">
                    <button
                      className="mode"
                      disabled={!r.base}
                      onClick={() => changeMode(r)}
                      aria-label={r.code + ' ' + modeName(r)}
                    >
                      {modeName(r)}
                      <ArrowLeftRight size={12} />
                    </button>
                    {adjust(r)}
                  </div>
                  <button className={'r-value' + (!quote(r) ? ' blank' : '')} onClick={() => open(r.code)}>
                    {!r.base
                      ? t('缺價', 'No rate', '取得不可')
                      : !valid(r)
                        ? t('請修正', 'Invalid', '要修正')
                        : r.paused
                          ? t('暫停', 'Paused', '停止中')
                          : quote(r)}
                  </button>
                  <button
                    className="row-go"
                    aria-label={t('調整 ', 'Edit ', '編集 ') + r.code}
                    onClick={() => open(r.code)}
                  >
                    <ChevronRight size={17} />
                  </button>
                </div>
              )
            })}
          </div>
          {!enabled.length && (
            <div className="empty">
              {t('至少選取一種幣別', 'Select at least one currency', '通貨を選択してください')}
            </div>
          )}
          <div className="r-bottom">
            {changes ? (
              <>
                <span className={invalid ? 'bad' : 'accent'}>
                  {invalid
                    ? t('請修正無效差價', 'Check deductions', '差額を確認')
                    : t(
                        '預覽中，發布後才會更新螢幕',
                        'Preview only. Publish to sync.',
                        'プレビュー中。公開して同期',
                      )}
                </span>
                <button className="btn ghost" onClick={remember}>
                  <Undo2 size={15} />
                  {t('復原', 'Discard', '元に戻す')}
                </button>
              </>
            ) : (
              <>
                <span>
                  {t(
                    '每 1 單位外幣可換新臺幣（TWD）',
                    'TWD per 1 unit of foreign currency',
                    '外貨1単位あたりの台湾ドル',
                  )}
                </span>
                <button className="text-action" onClick={() => setModal('manage')}>
                  {t('共', 'All', '全')} {rates.length} {t('種幣別', 'currencies', '通貨')}
                  <ChevronRight size={14} />
                </button>
              </>
            )}
          </div>
        </section>
        <div className="rail">
          <section className="panel preview-box">
            <div className="section-head">
              <h2>{t('看板預覽', 'Board preview', '看板プレビュー')}</h2>
              <button
                className="icon-btn"
                aria-label={t('放大看板', 'Expand', '拡大')}
                onClick={() => setModal('full')}
              >
                <Maximize size={17} />
              </button>
            </div>
            <button className="preview-frame" onClick={() => setModal('full')}>
              {board}
            </button>
            <div className="preview-controls">
              <span>
                <span className={'dot' + (changes ? ' amber' : '')} />
                {changes
                  ? t('未發布的預覽', 'Draft preview', '下書き')
                  : available && !first
                    ? t('已發布', 'Published', '公開済み')
                    : t('未啟用', 'Inactive', '未使用')}{' '}
                {!changes && available && !first && last}
              </span>
              <button className="text-action" onClick={() => go('appearance')}>
                {t('編輯樣式', 'Customize', 'スタイル')}
                <ChevronRight size={15} />
              </button>
            </div>
          </section>
          <section className="panel calculator">
            <div className="section-head">
              <h2>{t('換算試算', 'Calculator', '簡易計算')}</h2>
              <ArrowLeftRight size={17} />
            </div>
            {current ? (
              <>
                <div className="exchange-field">
                  <label>
                    <span>{t('收取外幣', 'Cash received', '受取外貨')}</span>
                    <input
                      aria-label={t('外幣金額', 'Amount', '外貨金額')}
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => enter(e.target.value.slice(0, 12))}
                    />
                  </label>
                  <div className="fx-select">
                    <Flag size={22} code={current.code} />
                    {current.code}
                    <ChevronDown size={14} />
                    <select
                      aria-label={t('試算幣別', 'Conversion currency', '計算通貨')}
                      value={current.code}
                      onChange={(e) => pick(e.target.value)}
                    >
                      {active.map((r) => (
                        <option key={r.code}>{r.code}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="conversion">
                  1 {current.code} = {quote(current)} TWD
                </div>
                <div className="exchange-field out">
                  <div>
                    <span>{t('支付新臺幣', 'Pay in TWD', '台湾ドルで支払う')}</span>
                    <strong>{exchangeAmount(quote(current), amount)}</strong>
                  </div>
                  <div className="fx-select">
                    <Flag code="TWD" size={22} /> TWD
                  </div>
                </div>
              </>
            ) : (
              <div className="empty">{t('目前沒有可用的幣別', 'No currencies', '通貨なし')}</div>
            )}
          </section>
        </div>
      </div>
      {modal === 'simulate' && (
        <Dialog title={t('模擬下一次行情', 'Simulate the next hour', '次の更新を試す')} close={close}>
          <p>
            {t(
              '模擬下一個整點，只有美元的臺銀買入價變動。店家設定的扣減方式會保留。',
              'Change the USD sample once. Your published rule stays the same.',
              'ドルの基準だけを変更し、設定した差額は維持します。',
            )}
          </p>
          <div className="between">
            <b>{t('臺銀買入', 'Bank', '銀行')}</b>
            <span>
              {usd.base} → {nextUSD}
            </span>
          </div>
          <div className="between">
            <b>{modeName(usd)}</b>
            <span>
              − {usd.deduction} {usd.mode === 'fixed' ? 'TWD' : '%'}
            </span>
          </div>
          <div className="well between">
            <b>{t('本店收購價', 'Our rate', '買取価格')}</b>
            <strong>
              {fmt(quote(usd))} → {fmt(quote(simulatedUSD))}
            </strong>
          </div>
          {draft && (
            <p>
              {t(
                '請先發布或復原未發布的變更。',
                'Publish or discard your changes first.',
                '変更内容を公開または破棄してください。',
              )}
            </p>
          )}
          <button className="btn primary full" disabled={!!draft} onClick={runSample}>
            {t('套用示範行情', 'Apply sample', 'サンプルを適用')}
          </button>
        </Dialog>
      )}
      {modal === 'edit' && (
        <Dialog title={t('調整差價', 'Edit deduction', '差額を調整')} close={close}>
          <div className="flex">
            <Flag code={picked.code} size={42} />
            <div>
              <h2>
                {picked.code} · {currencyName(picked.code, lang)}
              </h2>
              <span className="muted">
                {t('臺銀買入', 'Bank', '銀行')} {picked.base || '—'}
              </span>
            </div>
          </div>
          <div className="segmented">
            {(['fixed', 'percent'] as const).map((mode) => (
              <button
                key={mode}
                aria-pressed={picked.mode === mode}
                onClick={() => update(picked.code, switchRule(picked, mode))}
              >
                {mode === 'fixed'
                  ? t('固定金額', 'Fixed amount', '定額')
                  : t('百分比', 'Percentage', '割合')}
              </button>
            ))}
          </div>
          <div className="between">
            <label>
              {t('扣減', 'Deduct', '差し引く')} {picked.mode === 'fixed' ? 'TWD' : '%'}
            </label>
            {adjust(picked)}
          </div>
          <div className="between">
            <label>{t('顯示小數位', 'Decimal places', '小数点以下')}</label>
            <select
              className="field"
              value={picked.precision}
              onChange={(e) => update(picked.code, { precision: +e.target.value })}
            >
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </div>
          <div className="well quoted">
            <label htmlFor="shop-price">{t('本店收購價', 'Our buying price', '買取レート')} · TWD</label>
            <div className="price-tune">
              <button
                className="btn"
                disabled={!lower || picked.paused}
                onClick={() => lower && update(picked.code, lower)}
              >
                <Minus size={16} />
                {t('店價降低', 'Lower', '下げる')}
              </button>
              <input
                value={target ?? quote(picked)}
                id="shop-price"
                inputMode="decimal"
                aria-invalid={badTarget}
                placeholder="—"
                disabled={picked.paused || !picked.base}
                maxLength={16}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const v = e.target.value.replace(',', '.').replace('。', '.')
                  const next = forPrice(picked, v)
                  if (next) update(picked.code, next)
                  setTarget(v)
                }}
              />
              <button
                className="btn"
                disabled={!higher || picked.paused}
                onClick={() => higher && update(picked.code, higher)}
              >
                {t('店價提高', 'Raise', '上げる')}
                <Plus size={16} />
              </button>
            </div>
            <div aria-live="polite">
              {badTarget ? (
                <span className="bad">
                  {t(
                    '請輸入大於零且不高於臺銀買入價的數字，並確認小數位。',
                    'Check decimal places. Enter a positive price up to the bank rate.',
                    '小数点以下の桁数と価格を確認してください。',
                  )}
                </span>
              ) : quote(picked) ? (
                '100 ' + picked.code + ' → ' + exchangeAmount(quote(picked), '100') + ' TWD'
              ) : picked.paused ? (
                t('已暫停', 'Paused', '停止中')
              ) : (
                t('請確認基準與差價', 'Check price and deduction', '設定を確認')
              )}
            </div>
          </div>
          {example && (
            <p>
              {t('若下次臺銀買入變成 ', 'If the next bank quote is ', '次の銀行レートが ')}
              <b>{example.base}</b>
              {t('，店價跟著變為 ', ' your rate becomes ', ' なら買取レートは ')}
              <b>{example.price}</b>。
            </p>
          )}
          <div className="between">
            <button className="btn" onClick={() => update(picked.code, { paused: !picked.paused })}>
              {picked.paused ? <Play size={15} /> : <Pause size={15} />}
              {picked.paused ? t('恢復報價', 'Resume', '再開') : t('暫停報價', 'Pause', '停止')}
            </button>
            <button className="btn primary" disabled={!valid(picked) || badTarget} onClick={close}>
              {t('完成', 'Done', '完了')}
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'batch' && (
        <Dialog title={t('批次調整', 'Batch edit', '一括調整')} close={close}>
          <p>
            {t(
              '勾選要改為百分比扣減的幣別。已暫停的幣別不會恢復報價。',
              'Choose currencies for a percentage deduction.',
              '選択中の全通貨に割合を設定します。',
            )}
          </p>
          <div className="batch-chips">
            {enabled
              .filter((r) => r.base)
              .map((r) => (
                <button
                  className="btn"
                  aria-pressed={batch.includes(r.code)}
                  key={r.code}
                  onClick={() =>
                    setBatch(
                      batch.includes(r.code) ? batch.filter((code) => code !== r.code) : [...batch, r.code],
                    )
                  }
                >
                  <Flag code={r.code} size={19} />
                  {r.code}
                  {batch.includes(r.code) && <Check size={13} />}
                </button>
              ))}
          </div>
          <label className="stack">
            {t('扣減百分比', 'Deduct %', '差額率')} (%)
            <input
              className="field"
              inputMode="decimal"
              value={pct}
              onChange={(e) => setPct(e.target.value)}
            />
          </label>
          <button
            className="btn primary full"
            disabled={units(pct) < 0n || units(pct) >= 10000000000n || !batch.length}
            onClick={() => {
              edit(
                rates.map((r) =>
                  r.enabled && r.base && batch.includes(r.code)
                    ? { ...r, mode: 'percent', deduction: pct }
                    : r,
                ),
              )
              close()
            }}
          >
            {t('套用到草稿', 'Apply to draft', '下書きに反映')}
          </button>
        </Dialog>
      )}
      {modal === 'manage' && (
        <Dialog
          title={t('管理幣別', 'Currencies', '通貨管理')}
          close={() => {
            close()
            setFind('')
          }}
        >
          <input
            className="field full"
            value={find}
            placeholder={t('搜尋幣別或代碼', 'Search currencies', '検索')}
            onChange={(e) => setFind(e.target.value)}
          />
          <div className="currency-list">
            {rates.map(
              (r, i) =>
                (r.code + currencyName(r.code, lang)).toLowerCase().includes(find.trim().toLowerCase()) && (
                  <div className="between" key={r.code}>
                    <label className="flex">
                      <input
                        type="checkbox"
                        disabled={!r.base && !r.enabled}
                        checked={r.enabled}
                        onChange={() => update(r.code, { enabled: !r.enabled })}
                      />
                      <Flag size={24} code={r.code} />
                      {r.code} {currencyName(r.code, lang)}
                      {!r.base && ' —'}
                    </label>
                    <div className="flex">
                      <button
                        className="icon-btn"
                        disabled={!i || !!find}
                        onClick={() => reorder(i, -1)}
                        aria-label={r.code + ' ↑'}
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        className="icon-btn"
                        disabled={i === rates.length - 1 || !!find}
                        onClick={() => reorder(i, 1)}
                        aria-label={r.code + ' ↓'}
                      >
                        <ArrowDown size={15} />
                      </button>
                    </div>
                  </div>
                ),
            )}
          </div>
          <button
            className="btn primary full"
            disabled={!enabled.length}
            onClick={() => {
              close()
              setFind('')
            }}
          >
            {t('完成', 'Done', '完了')} · {enabled.length}
          </button>
        </Dialog>
      )}
      {modal === 'full' && (
        <Dialog wide title={t('看板預覽', 'Preview', 'プレビュー')} close={close}>
          <div className="fullframe">{board}</div>
          <div className="between">
            <button className="btn" onClick={() => go('appearance')}>
              <PencilLine size={15} />
              {t('編輯樣式', 'Customize', 'スタイル')}
            </button>
            <button className="btn primary" onClick={() => go('display')}>
              <Monitor size={16} />
              {t('開啟已發布看板', 'Open published board', '公開中の看板')}
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'help' && (
        <Dialog title={t('怎麼設定差價？', 'Deductions', '差額の設定')} close={close}>
          <p>
            {t(
              '本店收購價 = 臺銀現鈔買入價 − 差價。按減號縮小差價，客人能收到更多台幣。',
              'Your rate is the cash buying rate less the deduction. Decrease the deduction to pay more.',
              '銀行の現金買取から差額を引きます。差額を下げると買取額が上がります。',
            )}
          </p>
          <div className="well">
            32.00 − 1.20 = 30.80
            <br />
            32.00 × (1 − 3.75%) = 30.80
          </div>
          <p>
            {t(
              '點選扣減方式可切換金額和百分比。每小時沿用你發布的規則重新計算。',
              'Switch between fixed and percentage. Published rules recalculate hourly.',
              '定額と割合を切り替え、毎時自動計算します。',
            )}
          </p>
        </Dialog>
      )}
      {modal === 'history' && (
        <Dialog title={t('發布紀錄', 'History', '履歴')} close={close}>
          {[pub, ...store.history].map((p, i) => (
            <div className="between log" key={p.id}>
              <div>
                <b>
                  #{p.id}　{p.look.shop}
                </b>
                <small>
                  {dateTime(p.at)} · {p.rates.filter((r) => r.enabled).length}{' '}
                  {t('種幣別', 'currencies', '通貨')}
                </small>
              </div>
              {i === 0 ? (
                <span className="accent">{t('使用中', 'Current', '現在')}</span>
              ) : (
                <button
                  className="btn"
                  onClick={() => {
                    edit(
                      p.rates.map((r) => ({
                        ...r,
                        base: pub.rates.find((x) => x.code === r.code)?.base || '',
                      })),
                    )
                    close()
                  }}
                >
                  {t('還原差價', 'Restore rates', '復元')}
                </button>
              )}
            </div>
          ))}
        </Dialog>
      )}
      {modal === 'review' && (
        <Dialog
          title={
            changes || first
              ? t('確認發布', 'Review changes', '公開を確認')
              : t('看板狀態', 'Board status', '公開状況')
          }
          close={close}
        >
          <p>
            {first
              ? t(
                  '這是第一次發布。請逐一核對所有收購價，確認後才會對外展示。',
                  'Check all rates before your first publication.',
                  '初回公開前に全レートをご確認ください。',
                )
              : changes
                ? t(
                    '請核對變更，發布後會立即套用至所有看板。',
                    'Review changes before updating all boards.',
                    '公開後すべての看板に反映します。',
                  )
                : t('沒有尚未發布的變更。', 'No unpublished changes.', '変更はありません。')}
          </p>
          {(changes && !first ? diff : enabled).map((r) => {
            const old = pub.rates.find((x) => x.code === r.code)!
            return (
              <div className="between log" key={r.code}>
                <div className="flex">
                  <Flag code={r.code} size={25} />
                  <div>
                    <b>{r.code}</b>
                    {changes > 0 && r.enabled && (
                      <small>
                        {modeName(r)} · {r.deduction}
                        {r.mode === 'percent' ? '%' : ' TWD'}
                      </small>
                    )}
                  </div>
                </div>
                <div className="flex">
                  {!!changes && (
                    <>
                      {old.enabled ? fmt(quote(old)) : '—'}
                      <ArrowRight size={15} />
                    </>
                  )}
                  <b className="accent">{r.enabled ? fmt(quote(r)) : '—'}</b>
                </div>
              </div>
            )
          })}
          {changes > 0 && (invalid || !enabled.length || !!conflict || !available) && (
            <p role="alert">
              {invalid || !enabled.length
                ? t(
                    '請先確認啟用幣別與差價。',
                    'Check your currencies and deductions.',
                    '通貨と差額を確認してください。',
                  )
                : conflict
                  ? t('已有新版，請先重新核對。', 'New version available.', '新しい版があります。')
                  : t('請檢查使用權或行情。', 'Check access and feed.', '利用権と情報を確認してください。')}
            </p>
          )}
          {changes || first ? (
            <button
              className="btn primary full"
              disabled={invalid || !enabled.length || saving || !!conflict || !available}
              onClick={confirm}
            >
              {saving ? '…' : t('確認並發布', 'Confirm and publish', '確認して公開')}
            </button>
          ) : (
            <button className="btn primary full" onClick={() => go('display')}>
              {t('開啟看板', 'Open display', '看板を開く')}
            </button>
          )}
        </Dialog>
      )}
    </>
  )
}
