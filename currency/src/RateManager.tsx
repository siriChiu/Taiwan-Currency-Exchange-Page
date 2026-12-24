import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  History,
  ListPlus,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react'
import { Flag } from './Flag'
import { Dialog, dateTime, boardAccess } from './ui'
import type { Rate, Context } from './types'
import {
  currencyName,
  quote,
  switchRule,
  exchangeAmount,
  units,
  forPrice,
  tickPrice,
  hypothetical,
} from './rates'
import './RateManager.css'

type Props = Context & { fresh: boolean }
type Field = 'price' | 'deduction'
const decimal = (s: string) => s.replace(/[。,]/g, '.')
const fmt = (v: string) => v || '—'
const underlying = (r: Rate) => quote({ ...r, paused: false })
const valid = (r: Rate) =>
  units(r.deduction) >= 0n &&
  (r.mode === 'fixed' || units(r.deduction) < 10000000000n) &&
  (!r.enabled || !r.base || !!underlying(r))
const validList = (next: Rate[]) => next.some((r) => r.enabled) && next.every(valid)
function converted(r: Rate, mode: Rate['mode']) {
  const next = switchRule(r, mode)
  const price = underlying(r)
  // Keep the current shop price even when a 2-place percentage would change it.
  return underlying(next) === price ? next : (forPrice({ ...r, mode }, price) ?? next)
}

export function Rates(c: Props) {
  const { store, notify, t, lang, go, fresh, changeBoard } = c
  const { pub } = store
  const { rates } = pub
  const [modal, setModal] = useState('')
  const [selected, select] = useState('USD')
  const [find, setFind] = useState('')
  const [amount, enter] = useState('100')
  const [currency, pick] = useState('USD')
  const [pct, setPct] = useState('3.75')
  const [batch, setBatch] = useState<string[]>([])
  const [input, setInput] = useState<{ field: Field; value: string } | null>(null)
  const enabled = rates.filter((r) => r.enabled)
  const active = enabled.filter((r) => quote(r))
  const current = active.find((r) => r.code === currency) ?? active[0]
  const picked = rates.find((r) => r.code === selected)!
  const example = hypothetical(picked)
  const usd = rates.find((r) => r.code === 'USD')!
  const nextUSD = usd.base === '32.00' ? '32.50' : '32.00'
  const simulatedUSD = { ...usd, base: nextUSD }
  const available = boardAccess(store, c.demo) && fresh
  const badTarget = input?.field === 'price' && !forPrice(picked, input.value)
  const badDeduction = input?.field === 'deduction' && !valid({ ...picked, deduction: input.value })
  const modeName = (r: Rate) =>
    r.mode === 'percent' ? t('百分比', 'Percent', '割合') : t('固定金額', 'Fixed amount', '定額')
  const batchRates = rates.map((r) =>
    r.enabled && r.base && batch.includes(r.code) ? { ...r, mode: 'percent' as const, deduction: pct } : r,
  )
  const catalog = [...enabled, ...rates.filter((r) => !r.enabled)].filter((r) =>
    (r.code + currencyName(r.code, lang)).toLowerCase().includes(find.trim().toLowerCase()),
  )
  function edit(next: Rate[]) {
    if (!available || !validList(next)) return
    if (JSON.stringify(next) !== JSON.stringify(rates)) changeBoard({ rates: next })
  }
  function update(code: string, patch: Partial<Rate>) {
    edit(rates.map((r) => (r.code === code ? { ...r, ...patch } : r)))
  }
  function type(field: Field, value: string) {
    const v = decimal(value)
    setInput({ field, value: v })
    const next = field === 'price' ? forPrice(picked, v) : { ...picked, deduction: v }
    if (next && valid(next)) update(picked.code, next)
  }
  function open(code: string) {
    setInput(null)
    select(code)
    setModal('edit')
  }
  function close() {
    setModal('')
    setInput(null)
    setFind('')
  }
  function reorder(i: number, d: number) {
    const next = rates.slice()
    const a = rates.indexOf(enabled[i]),
      b = rates.indexOf(enabled[i + d])
    if (a < 0 || b < 0) return
    ;[next[a], next[b]] = [next[b], next[a]]
    edit(next)
  }
  function runSample() {
    if (!c.demo || !available) return
    c.save({
      pub: {
        ...pub,
        id: pub.id + 1,
        at: Date.now(),
        rates: rates.map((r) => (r.code === 'USD' ? simulatedUSD : r)),
      },
    })
    close()
    notify(t('美元基準已更新，保留原差價', 'USD sample changed. Rules kept.', 'ドルの基準を変更しました'))
  }
  function tick(r: Rate, dir: 1 | -1) {
    const next = tickPrice(r, dir)
    const label =
      dir === 1
        ? t('提高店價', 'Raise price', '買取価格を上げる')
        : t('降低店價', 'Lower price', '買取価格を下げる')
    return (
      <button
        className="rm-tick"
        disabled={!available || r.paused || !next}
        aria-label={r.code + ' ' + label}
        onClick={() => next && update(r.code, next)}
      >
        {dir === 1 ? <Plus size={23} /> : <Minus size={23} />}
      </button>
    )
  }
  const calculate = t('試算', 'Calculator', '計算')
  const manage = t('管理幣別', 'Currencies', '通貨管理')
  const history = t('調整紀錄', 'History', '変更履歴')
  const more = t('其他工具', 'Tools', 'ツール')
  const demoNext = t('模擬下次更新', 'Simulate next hour', '次の更新を試す')
  const bulk = t('批次調整', 'Batch edit', '一括調整')
  const details = t('調整 ', 'Edit ', '編集 ')
  const priceLabel = t('本店收購價', 'Our rate', '買取価格')
  const bank = t('臺銀買入', 'Bank rate', '銀行レート')
  const done = t('完成', 'Done', '完了')
  return (
    <div className="rm">
      <div className="rm-head">
        <h1>{t('匯率設定', 'Exchange rates', 'レート設定')}</h1>
        <div className="rm-actions">
          <button className="btn rm-calc-link" onClick={() => setModal('calc')}>
            <Calculator size={19} />
            {calculate}
          </button>
          <button className="btn" onClick={() => setModal('manage')}>
            <ListPlus size={20} />
            {manage}
          </button>
          <button className="btn" aria-label={more} onClick={() => setModal('more')}>
            <Ellipsis size={22} />
            <span>{more}</span>
          </button>
        </div>
        <p>
          {t(
            '按 − 或 ＋ 調整店價，點幣別設定差價。',
            'Use − or + to change your price. Tap a currency for settings.',
            '− と ＋ で価格を調整。通貨を押して差額を設定。',
          )}
        </p>
      </div>
      {!available && (
        <div className="warning" role="status">
          {!fresh
            ? t(
                '行情暫停，恢復後即可調整。',
                'Rates unavailable. Try again later.',
                'レート更新までお待ちください。',
              )
            : !c.demo
              ? t('等待審核', 'Pending approval', '承認待ち')
              : t('請先啟用試用或訂閱', 'Start a trial or subscribe', '利用を開始してください')}
          {fresh && c.demo && (
            <button className="btn" onClick={() => go('billing')}>
              {t('查看訂閱', 'Subscription', '契約情報')}
            </button>
          )}
        </div>
      )}
      <section className="panel rm-list" aria-label={priceLabel}>
        <div className="rm-row rm-legend">
          <span>{t('幣別', 'Currency', '通貨')}</span>
          <span className="rm-bank">{bank}</span>
          <span className="rm-rule">{t('扣除差價', 'Deduction', '差額')}</span>
          <span className="rm-shop">{priceLabel} · TWD</span>
        </div>
        {enabled.map((r) => {
          const price = quote(r)
          const name = currencyName(r.code, lang)
          return (
            <div key={r.code} className="rm-row">
              <button
                className="rm-name"
                aria-label={details + r.code + ' ' + name}
                onClick={() => open(r.code)}
              >
                <Flag code={r.code} size={38} />
                <span>
                  <b>{r.code}</b>
                  <small>{name}</small>
                </span>
                <ChevronRight size={18} />
              </button>
              <span className="rm-bank">{fmt(r.base)}</span>
              <button
                className="rm-rule"
                onClick={() => open(r.code)}
                aria-label={r.code + ' ' + modeName(r)}
              >
                {r.deduction}
                {r.mode === 'fixed' ? ' TWD' : '%'}
              </button>
              <div className="rm-shop">
                {price ? (
                  <>
                    {tick(r, -1)}
                    <button
                      className="rm-price"
                      aria-live="polite"
                      aria-label={r.code + ' ' + priceLabel + ' ' + price}
                      onClick={() => open(r.code)}
                    >
                      <span
                        key={price}
                        style={{
                          fontSize: price.length > 6 ? Math.max(0.55, 6 / price.length) + 'em' : undefined,
                        }}
                      >
                        {price}
                      </span>
                    </button>
                    {tick(r, 1)}
                  </>
                ) : (
                  <button className="rm-status" onClick={() => open(r.code)}>
                    {!r.base
                      ? t('暫無報價', 'No rate', 'レートなし')
                      : r.paused
                        ? t('已暫停', 'Paused', '停止中')
                        : t('請修正差價', 'Check price', '差額を確認')}
                    <ChevronRight size={16} />
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </section>
      <div className="rm-foot">
        <span>
          {t(
            c.demo ? '測試資料，請勿用於交易' : '資料來源：臺灣銀行 · 現鈔買入價 · 每小時更新',
            c.demo ? 'Test rates only' : 'Bank of Taiwan cash rates · Hourly',
            c.demo ? 'テスト用レート' : '台湾銀行の現金買取 · 毎時更新',
          )}
        </span>
        <button className="text-action" onClick={() => setModal('calc')}>
          <Calculator size={18} />
          {calculate}
        </button>
      </div>
      {modal === 'more' && (
        <Dialog title={more} close={close}>
          <div className="rm-options">
            <button
              disabled={!available || !enabled.some((r) => r.base)}
              onClick={() => {
                setBatch(enabled.filter((r) => r.base).map((r) => r.code))
                setModal('batch')
              }}
            >
              <SlidersHorizontal />
              {bulk}
              <ChevronRight />
            </button>
            <button onClick={() => setModal('history')}>
              <History />
              {history}
              <ChevronRight />
            </button>
            {c.demo && (
              <button disabled={!available} onClick={() => setModal('simulate')}>
                <RefreshCw />
                {demoNext}
                <ChevronRight />
              </button>
            )}
          </div>
        </Dialog>
      )}
      {modal === 'calc' && (
        <Dialog title={t('換算試算', 'Calculator', '簡易計算')} close={close}>
          {current ? (
            <>
              <div className="exchange-field">
                <label>
                  <span>{t('收取外幣', 'Cash received', '受取外貨')}</span>
                  <input
                    aria-label={t('外幣金額', 'Amount', '外貨金額')}
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => enter(decimal(e.target.value.slice(0, 17)))}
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
        </Dialog>
      )}
      {modal === 'simulate' && (
        <Dialog title={t('模擬下一次行情', 'Simulate the next hour', '次の更新を試す')} close={close}>
          <p>
            {t(
              '模擬下一個整點，只有美元的臺銀買入價變動。店家設定的扣減方式會保留。',
              'Change the USD sample once. Your rule stays the same.',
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
          <button className="btn primary full" disabled={!available} onClick={runSample}>
            {t('模擬更新', 'Apply sample', 'サンプルを適用')}
          </button>
        </Dialog>
      )}

      {modal === 'edit' && (
        <Dialog title={picked.code + ' · ' + currencyName(picked.code, lang)} close={close}>
          <div className="rm-summary">
            <Flag code={picked.code} size={30} />
            {bank} <b>{fmt(picked.base)}</b> TWD
          </div>
          <div className="well quoted">
            <label htmlFor="shop-price">{priceLabel} · TWD</label>
            <div className="price-tune">
              {tick(picked, -1)}
              <input
                id="shop-price"
                inputMode="decimal"
                aria-invalid={badTarget}
                placeholder="—"
                disabled={!available || !picked.base || picked.paused}
                maxLength={17}
                value={input?.field === 'price' ? input.value : quote(picked)}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => type('price', e.target.value)}
                onBlur={() => setInput(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
              {tick(picked, 1)}
            </div>
            <div aria-live="polite">
              {badTarget ? (
                <span className="bad">
                  {t(
                    '請輸入大於 0、不高於臺銀買入價的金額，並確認小數位。',
                    'Enter a positive price up to the bank rate. Check decimal places.',
                    '価格と小数点以下の桁数をご確認ください。',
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
          <div className="segmented">
            {(['fixed', 'percent'] as const).map((mode) => {
              const next = converted(picked, mode)
              return (
                <button
                  key={mode}
                  disabled={!available || !picked.base || !valid(next)}
                  aria-pressed={picked.mode === mode}
                  onClick={() => update(picked.code, next)}
                >
                  {modeName(next)}
                </button>
              )
            })}
          </div>
          <div className="between">
            <label htmlFor="rm-cut">
              {t('扣除差價', 'Deduct', '差額')} {picked.mode === 'fixed' ? 'TWD' : '%'}
            </label>
            <input
              className="field"
              id="rm-cut"
              inputMode="decimal"
              disabled={!available || !picked.base}
              aria-label={picked.code + t(' 差價', ' deduction', ' 差額')}
              maxLength={17}
              value={input?.field === 'deduction' ? input.value : picked.deduction}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => type('deduction', e.target.value)}
              aria-invalid={badDeduction}
              onBlur={() => setInput(null)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </div>
          {badDeduction && (
            <span className="bad" role="alert">
              {t(
                '請確認差價，扣減後的店價須大於 0。',
                'Enter a deduction that leaves a positive price.',
                '差引後の価格は 0 より大きくしてください。',
              )}
            </span>
          )}
          <div className="between">
            <label htmlFor="rm-precision">{t('顯示小數位', 'Decimal places', '小数点以下')}</label>
            <select
              id="rm-precision"
              className="field"
              value={picked.precision}
              disabled={!available || !picked.base}
              onChange={(e) => update(picked.code, { precision: +e.target.value })}
            >
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((p) => (
                <option disabled={!valid({ ...picked, precision: p })} key={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          {example && (
            <p>
              {t('下次臺銀買入若為 ', 'If the bank rate changes to ', '次の銀行レートが ')}
              <b>{example.base}</b>
              {t('，店價自動變為 ', ' your price follows at ', ' なら買取レートは ')}
              <b>{example.price}</b>
            </p>
          )}
          <div className="rm-edit-tools">
            <button
              className="btn"
              disabled={!available || !picked.base || !valid(picked)}
              onClick={() => update(picked.code, { paused: !picked.paused })}
            >
              {picked.paused ? <Play size={17} /> : <Pause size={17} />}
              {picked.paused ? t('恢復報價', 'Resume', '再開') : t('暫停報價', 'Pause', '停止')}
            </button>
            <button className="btn primary" onClick={close}>
              {done}
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'batch' && (
        <Dialog title={bulk} close={close}>
          <p>
            {t(
              '選擇要改用同一百分比的幣別。',
              'Choose currencies to use the same percentage.',
              '同じ割合にする通貨を選択してください。',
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
                  <Flag code={r.code} size={20} />
                  {r.code}
                  {batch.includes(r.code) && <Check size={14} />}
                </button>
              ))}
          </div>
          <label className="stack">
            {t('扣減百分比', 'Deduct', '差額率')} (%)
            <input
              className="field"
              inputMode="decimal"
              value={pct}
              maxLength={17}
              onChange={(e) => setPct(decimal(e.target.value))}
            />
          </label>
          {batch.length > 0 && !validList(batchRates) && (
            <p role="alert">
              {t(
                '請調低百分比，讓店價大於 0。',
                'Check percentage and keep rates positive.',
                '割合を確認してください。',
              )}
            </p>
          )}
          <button
            className="btn primary full"
            disabled={!available || !batch.length || !validList(batchRates)}
            onClick={() => {
              edit(batchRates)
              close()
            }}
          >
            {t('套用到所選幣別', 'Apply to selected', '選択した通貨に適用')} · {batch.length}
          </button>
        </Dialog>
      )}
      {modal === 'manage' && (
        <Dialog title={manage} close={close}>
          <input
            className="field full"
            type="search"
            value={find}
            placeholder={t('搜尋幣別或代碼', 'Search currencies', '通貨を検索')}
            aria-label={t('搜尋幣別', 'Search currencies', '通貨を検索')}
            onChange={(e) => setFind(e.target.value)}
          />
          <div className="currency-list">
            {catalog.map((r) => {
              const i = enabled.indexOf(r)
              const fixed = enabled.length === 1 && r.enabled
              return (
                <div className="between" key={r.code}>
                  <label className="flex">
                    <input
                      type="checkbox"
                      disabled={
                        !available || fixed || (!r.enabled && (!r.base || !valid({ ...r, enabled: true })))
                      }
                      checked={r.enabled}
                      onChange={() => update(r.code, { enabled: !r.enabled })}
                    />
                    <Flag code={r.code} size={24} />
                    <span>
                      {r.code} {currencyName(r.code, lang)}
                      {!r.base && ' —'}
                    </span>
                  </label>
                  {r.enabled && !find && (
                    <div className="flex">
                      <button
                        className="icon-btn"
                        disabled={!available || i === 0}
                        onClick={() => reorder(i, -1)}
                        aria-label={r.code + t(' 上移', ' up', ' 上へ')}
                      >
                        <ArrowUp size={19} />
                      </button>
                      <button
                        className="icon-btn"
                        disabled={!available || i === enabled.length - 1}
                        onClick={() => reorder(i, 1)}
                        aria-label={r.code + t(' 下移', ' down', ' 下へ')}
                      >
                        <ArrowDown size={19} />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            {!catalog.length && (
              <div className="empty">{t('找不到幣別', 'No matches', '通貨が見つかりません')}</div>
            )}
          </div>
          {enabled.length === 1 && (
            <p>{t('至少保留一種幣別', 'Keep at least one currency.', '通貨は1つ以上必要です。')}</p>
          )}
          <button className="btn primary full" onClick={close}>
            {done} · {enabled.length}
          </button>
        </Dialog>
      )}
      {modal === 'history' && (
        <Dialog title={history} close={close}>
          <p>
            {t(
              '還原幣別、順序和差價，沿用最新臺銀價格。',
              'Restore the currencies, order and deductions using current bank rates.',
              '現在の銀行レートで通貨、順序、差額を復元します。',
            )}
          </p>
          {[pub, ...store.history].map((p, i) => {
            const restored = p.rates.map((r) => ({
              ...r,
              base: rates.find((x) => x.code === r.code)?.base ?? '',
            }))
            const shown = restored.filter((r) => r.enabled)
            return (
              <div className="between log" key={p.id}>
                <div>
                  <b>{dateTime(p.at)}</b>
                  <small>{shown.map((r) => r.code + ' ' + fmt(quote(r))).join(' · ')}</small>
                </div>
                {i === 0 ? (
                  <span className="accent">{t('使用中', 'Current', '現在')}</span>
                ) : (
                  <button
                    className="btn"
                    disabled={!available || !validList(restored)}
                    onClick={() => {
                      edit(restored)
                      close()
                    }}
                  >
                    {t('還原差價', 'Restore', '復元')}
                  </button>
                )}
              </div>
            )
          })}
        </Dialog>
      )}
    </div>
  )
}
