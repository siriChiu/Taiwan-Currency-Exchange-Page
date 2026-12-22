import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  CalendarClock,
  Check,
  ChevronRight,
  CircleCheck,
  Clock3,
  CreditCard,
  Gauge,
  Info,
  Landmark,
  LockKeyhole,
  Play,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react'
import {
  cancel,
  couponError,
  day,
  discount,
  months,
  nextTerm,
  renewal,
  settle,
  unusedCredit,
} from './billing-math'
import type { Context, Cycle, Plan } from './types'
import './Billing.css'

type Action = 'subscribe' | 'cancel' | 'resume' | 'simulate'
const cash = (n: number) => 'NT$' + n.toLocaleString('en-US')
const cycles: Cycle[] = ['M1', 'M3', 'Y1']

export function Billing({
  t,
  lang,
  store,
  save,
  catalog,
  setCatalog,
  notify,
  demo,
  onTrial,
}: Context & { onTrial?: () => Promise<void> }) {
  const plan = store.plan
  const [now, setNow] = useState(Date.now)
  const [choice, setChoice] = useState<Cycle>('M1')
  const [typed, setTyped] = useState('')
  const [applied, setApplied] = useState('')
  const [route, setRoute] = useState<'card' | 'paypal'>('card')
  const [action, setAction] = useState<Action | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const lock = useRef('')
  const cutoff = plan.end || plan.trialStart + 7 * day
  const active = cutoff > now && plan.status !== 'expired' && plan.status !== 'new'
  const scheduled = active && plan.status === 'scheduled'
  const trial = active && (plan.status === 'trial' || scheduled)
  const paid = active && plan.status === 'paid'
  const canStart = plan.status === 'new' && !plan.trialStart
  const upgrade = paid && plan.cycle !== 'Y1'
  const select = !scheduled && (!paid || upgrade)
  const cycle = upgrade ? 'Y1' : choice
  const label = {
    M1: t('月繳', 'Monthly', '月払い'),
    M3: t('季繳', 'Quarterly', '3か月払い'),
    Y1: t('年繳', 'Annual', '年払い'),
  }
  const date = (at: number) =>
    new Intl.DateTimeFormat({ zh: 'zh-TW', en: 'en-GB', ja: 'ja-JP' }[lang], {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(at)
  const days = Math.max(0, Math.ceil((cutoff - now) / day))
  const firstAt = trial ? cutoff : now
  const original = catalog.prices[cycle]
  const appliedCoupon = catalog.coupons.find((c) => c.code.toUpperCase() === applied)
  const reused = paid && plan.coupon && plan.coupon.code.toUpperCase() === applied
  const error = !applied ? null : reused ? 'reused' : couponError(appliedCoupon, cycle, original, now)
  const coupon = applied && !error ? appliedCoupon : undefined
  const credit = upgrade ? unusedCredit(plan, now) : { amount: 0, ratio: 0 }
  const off = discount(original, coupon)
  const due = original - off - credit.amount
  const next = original - discount(original, coupon, 1)
  const unsubmitted = typed.trim().toUpperCase() !== applied
  const frozen = Boolean(error || unsubmitted || due < 1 || !store.approved || !demo)
  const errors = {
    invalid: t('這組優惠碼無效。', 'This code is unavailable.', '無効なコードです。'),
    exhausted: t('此碼已達使用上限。', 'Usage limit reached.', '利用上限に達しました。'),
    expired: t('此碼已過期。', 'Code expired.', '有効期限切れです。'),
    amount: t(
      '折扣金額超出可用範圍。',
      'Discount not available for this amount.',
      'この金額には適用できません。',
    ),
    interval:
      t('僅適用', 'Available for', '対象') + ' ' + appliedCoupon?.cycles.map((c) => label[c]).join(' / '),
    reused: t(
      '本期已核銷此碼，請使用其他代碼。',
      'Already redeemed for this term.',
      '今期に使用済みのコードです。',
    ),
  }
  const signature = JSON.stringify([plan, store.approved, cycle, original, appliedCoupon, credit.amount])
  const startTrial = async () => {
    if (busy || !canStart || !store.approved) return
    const at = Date.now()
    setBusy(true)
    try {
      if (demo)
        save({
          plan: { ...plan, status: 'trial', trialStart: at, start: at, end: at + 7 * day, auto: false },
        })
      else if (onTrial) await onTrial()
      else return
      setNow(at)
      notify(t('已開始 7 天試用', '7-day trial started', '7日間の体験を開始しました'))
    } catch {
      notify(
        t(
          '未能確認試用，請重新整理。',
          'Unable to confirm trial. Refresh to check.',
          '体験開始を確認できません。更新してください。',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!dialog.current?.open) setNow(Date.now())
    }, 15_000)
    return () => clearInterval(timer)
  }, [])
  const request = (intent: Action) => {
    if (!demo || !store.approved || (intent === 'subscribe' && frozen)) return
    lock.current = signature
    setAction(intent)
    dialog.current?.showModal()
  }
  const close = () => {
    dialog.current?.close()
    setAction(null)
  }
  const reset = () => {
    setApplied('')
    setTyped('')
  }
  const confirm = () => {
    if (!action || !demo || !dialog.current?.open) return
    const at = Date.now()
    close()
    setNow(at)
    if (
      !store.approved ||
      signature !== lock.current ||
      now + 300_000 <= at ||
      ((trial || paid) && cutoff <= at) ||
      (action === 'subscribe' && (frozen || (coupon && couponError(coupon, cycle, original, at))))
    ) {
      notify(
        t(
          '報價有變動，請重新確認。',
          'Quote changed. Please review again.',
          '内容が変わりました。再確認してください。',
        ),
      )
      return
    }
    let updated: Plan
    if (action === 'cancel') updated = cancel(plan)
    else if (action === 'resume') updated = { ...plan, auto: true }
    else if (action === 'simulate') updated = settle(plan, at, renewal(plan))
    else {
      const order: Plan = {
        status: 'scheduled',
        trialStart: plan.trialStart,
        cycle,
        start: firstAt,
        end: cutoff,
        auto: true,
        paid: 0,
        original,
        coupon,
        periodsPaid: 0,
      }
      updated = trial ? order : settle(order, at, due)
    }
    if (updated.status === 'paid' && updated.coupon && (action === 'simulate' || action === 'subscribe')) {
      const used = updated.coupon
      setCatalog({
        ...catalog,
        coupons: catalog.coupons.map((c) => (c.code === used.code ? { ...c, used: c.used + 1 } : c)),
      })
    }
    save({ plan: updated })
    reset()
    notify(t('示範訂閱狀態已更新', 'Demo subscription updated', 'デモの契約状況を更新しました'))
  }
  const subscribe = upgrade
    ? t('改為年繳', 'Switch to annual', '年払いに変更')
    : trial
      ? t('綁定付款方式並訂閱', 'Link payment & subscribe', '支払方法を登録して契約')
      : t('確認訂閱', 'Subscribe', '契約する')
  const stop = scheduled
    ? t('取消預約', 'Cancel scheduled plan', '予約を取り消す')
    : t('取消自動續訂', 'Cancel renewal', '自動更新を停止')
  const resume = t('恢復自動續訂', 'Resume renewal', '自動更新を再開')
  const simulate = t('模擬試用結束及首扣', 'Simulate trial end & payment', '体験終了と初回決済を試す')
  const downPayment = trial
    ? t('首期應付', 'First payment', '初回支払額')
    : t('今日應付', 'Due today', '本日のお支払い')
  const hero = !store.approved
    ? t('等待審核', 'Pending review', '審査待ち')
    : scheduled
      ? t('已預約訂閱', 'Subscription scheduled', '契約予約済み')
      : trial
        ? t('免費試用中', 'Free trial', '無料体験中')
        : paid
          ? label[plan.cycle] +
            ' · ' +
            (plan.auto
              ? t('自動續訂', 'Auto-renewing', '自動更新')
              : t('已取消續訂', 'Renewal off', '更新停止中'))
          : canStart
            ? t('免費試用 7 天', '7-day free trial', '7日間無料体験')
            : t('服務已到期', 'Service expired', '利用期間終了')
  const tsLabel = scheduled
    ? t('首次扣款', 'First payment', '初回決済')
    : paid && plan.auto
      ? t('下次扣款', 'Next payment', '次回決済')
      : t('到期時間', 'Ends', '利用期限')
  const nextAt = nextTerm(firstAt, cycle)
  const choices = upgrade ? (['Y1'] as const) : cycles
  const hint =
    demo &&
    catalog.coupons.find(
      (c) => !couponError(c, cycle, original, now) && (!paid || plan.coupon?.code !== c.code),
    )
  return (
    <section className="bill">
      <div className="bill-title">
        <div>
          <h1>{t('訂閱管理', 'Subscription', '契約管理')}</h1>
          <p className="muted">
            {store.company} · {t('每家公司一份訂閱', 'One plan per company', '1社につき1契約')}
          </p>
        </div>
        {demo && (
          <span className="bill-demo">
            <ShieldCheck size={15} />
            {t('示範環境，不會扣款', 'Demo · no charges', 'デモ決済・請求なし')}
          </span>
        )}
      </div>
      <div className="bill-hero panel">
        <div className="bill-status">
          <div className="bill-gauge">
            <svg viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="32" cy="32" r="29" />
              <circle
                cx="32"
                cy="32"
                r="29"
                pathLength="100"
                strokeDasharray={
                  Math.min(
                    1,
                    Math.max(0, (cutoff - now) / (trial ? 7 * day : Math.max(1, cutoff - plan.start))),
                  ) *
                    100 +
                  ' 100'
                }
              />
            </svg>
            {active ? (
              <>
                <b>{days}</b>
                <small>{t('天', 'days', '日')}</small>
              </>
            ) : (
              <Gauge size={24} />
            )}
          </div>
          <div>
            <h2>{hero}</h2>
            {trial || paid ? (
              <p>
                {tsLabel}　{date(cutoff)}
                {(scheduled || (paid && plan.auto)) && <strong> · {cash(renewal(plan))}</strong>}
              </p>
            ) : (
              <p>
                {store.approved
                  ? canStart
                    ? t('免綁卡，隨時開始。', 'Start without a payment card.', 'カード登録は不要です。')
                    : t(
                        '重新訂閱以恢復看板。',
                        'Subscribe to restore your display.',
                        '再契約で表示を再開します。',
                      )
                  : t('通過後即可啟用。', 'Activate after approval.', '承認後に利用できます。')}
              </p>
            )}
          </div>
        </div>
        <div className="bill-actions">
          {trial && !scheduled && store.approved && (
            <span className="bill-device-count">
              {t('同時登入上限', 'Device limit', '同時接続上限')} <b>{store.limit}</b>{' '}
              {t('台', 'devices', '台')}
            </span>
          )}
          {canStart && (
            <button
              className="btn primary"
              disabled={!store.approved || busy || (!demo && !onTrial)}
              onClick={startTrial}
            >
              <Play size={15} />
              {t('開始 7 天試用', 'Start free trial', '無料体験を開始')}
            </button>
          )}
          {scheduled && demo && (
            <button className="btn" disabled={!store.approved} onClick={() => request('simulate')}>
              <Play size={15} />
              {simulate}
            </button>
          )}
          {(scheduled || paid) && (
            <button
              className="btn"
              disabled={!demo || !store.approved}
              onClick={() => request(plan.auto ? 'cancel' : 'resume')}
            >
              {plan.auto ? stop : resume}
            </button>
          )}
        </div>
      </div>
      {!demo && (
        <p className="bill-alert">
          <Info size={17} />
          {t(
            '線上付款尚未開放，請聯絡管理員。',
            'Payments unavailable. Contact your administrator.',
            'オンライン決済は未対応です。管理者にお問い合わせください。',
          )}
        </p>
      )}
      {select && (
        <div className="bill-layout">
          <div className="bill-main panel">
            <h2>
              {upgrade
                ? t('升級為年繳', 'Switch to annual billing', '年払いに変更')
                : t('選擇付款週期', 'Choose billing cycle', '支払いサイクルを選択')}
            </h2>
            <p className="bill-sub">
              {upgrade
                ? t(
                    '本期剩餘金額會自動折抵，原優惠不跨期轉移。',
                    'Unused value is credited. Current discounts do not carry over.',
                    '未使用分を差し引きます。現在の割引は移行されません。',
                  )
                : t(
                    '所有週期皆含完整功能，按整期金額收費。',
                    'All features included. Billed per term.',
                    '全機能を利用でき、各期間の合計額で決済します。',
                  )}
            </p>
            <div className="bill-choices">
              {choices.map((c) => {
                const price = catalog.prices[c],
                  saving = catalog.prices.M1 * months[c] - price
                return (
                  <button
                    key={c}
                    className="bill-option"
                    aria-pressed={cycle === c}
                    onClick={() => setChoice(c)}
                  >
                    <i>{cycle === c && <Check size={14} strokeWidth={3} />}</i>
                    <span className="bill-term">
                      <b>{label[c]}</b>
                      <small>
                        {c === 'M1'
                          ? t('每月付款', 'Pay each month', '毎月お支払い')
                          : t('每月約 ', 'About ', '月平均 ') +
                            cash(Math.round(price / months[c])) +
                            (lang === 'en' ? ' / mo' : '')}
                      </small>
                    </span>
                    <span className="bill-price">
                      <b>{cash(price)}</b>
                      {saving > 0 && (
                        <small>
                          {t('省 ', 'Save ', '割引 ')}
                          {cash(saving)}
                        </small>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
            {upgrade && (
              <div className="bill-breakdown">
                <CalendarClock size={18} />
                <div>
                  <b>
                    {t('本期實付', 'Current term paid', '今期支払済み')} {cash(plan.paid)}
                  </b>
                  <p>
                    {date(plan.start)} – {date(plan.end)}
                  </p>
                  <p>
                    {t('剩餘 ', 'Remaining ', '残り ')}
                    {(credit.ratio * 100).toFixed(2)}% · {t('可抵用 ', 'Credit ', '充当額 ')}
                    {cash(credit.amount)}
                  </p>
                </div>
              </div>
            )}
            <h3>
              <Tag size={16} />
              {t('優惠碼', 'Promo code', 'クーポンコード')}
            </h3>
            <form
              className="bill-code"
              onSubmit={(e) => {
                e.preventDefault()
                if (applied) reset()
                else setApplied(typed.trim().toUpperCase())
              }}
            >
              <input
                className="field"
                aria-label={t('優惠碼', 'Promo code', 'クーポンコード')}
                value={typed}
                readOnly={!!applied}
                aria-invalid={!!error}
                onChange={(e) => setTyped(e.target.value)}
                maxLength={40}
                placeholder={t('輸入優惠碼（選填）', 'Optional code', 'コードを入力（任意）')}
              />
              <button className="btn" disabled={!typed.trim()}>
                {applied ? t('移除', 'Remove', '削除') : t('套用', 'Apply', '適用')}
              </button>
            </form>
            <div className="bill-code-note" aria-live="polite">
              {error ? (
                <span className="bill-error">{errors[error]}</span>
              ) : coupon ? (
                <span className="bill-good">
                  <CircleCheck size={14} />
                  {coupon.periods === 0
                    ? t('持續優惠', 'Ongoing offer', '継続割引')
                    : t('優惠期數', 'Discounted terms', '割引回数') + ' × ' + coupon.periods}{' '}
                  · −{cash(off)}
                </span>
              ) : unsubmitted ? (
                t('請先套用或清除代碼', 'Apply or clear your code.', 'コードを適用または消去してください。')
              ) : hint ? (
                <button
                  onClick={() => {
                    setTyped(hint.code)
                    setApplied(hint.code.toUpperCase())
                  }}
                >
                  {t('試用示範碼 ', 'Try ', 'デモコードを試す ')}
                  <b>{hint.code}</b>
                  <ChevronRight size={13} />
                </button>
              ) : null}
            </div>
          </div>
          <section className="bill-ticket panel">
            <h2>{t('訂單明細', 'Order summary', 'ご注文内容')}</h2>
            <div className="bill-line">
              <span>{label[cycle]}</span>
              <b>{cash(original)}</b>
            </div>
            {off > 0 && (
              <div className="bill-line bill-good">
                <span>{t('優惠折抵', 'Discount', '割引')}</span>
                <b>−{cash(off)}</b>
              </div>
            )}
            {upgrade && (
              <div className="bill-line bill-good">
                <span>{t('本期未用折抵', 'Unused credit', '残額充当')}</span>
                <b>−{cash(credit.amount)}</b>
              </div>
            )}
            <div className="bill-line bill-total" aria-live="polite">
              <span>{downPayment}</span>
              <b>{due > 0 && !error && !unsubmitted ? cash(due) : '—'}</b>
            </div>
            {due < 1 ? (
              <p className="bill-error">
                {t(
                  '抵用後金額過低，請聯絡平台。',
                  'Credit exceeds payable amount. Contact support.',
                  '残額充当後の金額をご確認ください。',
                )}
              </p>
            ) : (
              !error &&
              !unsubmitted && (
                <>
                  {trial && (
                    <p className="bill-good">
                      <Clock3 size={15} />
                      {t('今日不扣款', 'No charge today', '本日は請求されません')}
                    </p>
                  )}
                  {trial && (
                    <p>
                      {t('首扣 ', 'First charge ', '初回 ')}
                      {date(firstAt)}
                    </p>
                  )}
                  <p>
                    {t('下次自動續訂 ', 'Renews ', '自動更新 ')}
                    {date(nextAt)} · {cash(next)}
                  </p>
                  {coupon && coupon.periods > 1 && (
                    <p>
                      {t('恢復原價的期數', 'Full price from term', '通常価格に戻る回')} {coupon.periods + 1}{' '}
                      · {cash(original)}
                    </p>
                  )}
                </>
              )
            )}
            {demo && (
              <>
                <h3>{t('模擬付款方式', 'Demo payment method', 'デモの支払い方法')}</h3>
                <div className="bill-methods">
                  <button aria-pressed={route === 'card'} onClick={() => setRoute('card')}>
                    <CreditCard size={17} />
                    {t('信用卡', 'Card', 'カード')}
                  </button>
                  <button aria-pressed={route === 'paypal'} onClick={() => setRoute('paypal')}>
                    <Landmark size={16} />
                    PayPal
                  </button>
                </div>
                <p>
                  {route === 'card'
                    ? t(
                        '模擬可延後首扣的卡片服務。',
                        'Simulated card with deferred billing.',
                        '初回請求を延期できるカードのデモ。',
                      )
                    : t(
                        '僅模擬符合跨境條件的帳戶。',
                        'Simulating eligible cross-border accounts.',
                        '対応する海外決済のデモです。',
                      )}
                </p>
              </>
            )}
            <button
              className="btn primary bill-submit"
              disabled={frozen}
              onClick={() => request('subscribe')}
            >
              {subscribe}
              <ArrowRight size={17} />
            </button>
            <p className="bill-safe">
              <LockKeyhole size={14} />
              {demo
                ? t(
                    '只做模擬，不會收集卡號。',
                    'Demo only. No card details collected.',
                    'デモです。カード情報の入力は不要です。',
                  )
                : t('目前無可用金流。', 'No payment provider.', '決済サービスは未対応です。')}
            </p>
          </section>
        </div>
      )}
      {(scheduled || paid) && (
        <div className="bill-agreement panel">
          <h2>{t('目前合約', 'Current agreement', '現在の契約')}</h2>
          <div className="bill-line">
            <span>
              {t('簽約原價', 'Locked rate', '契約価格')} · {label[plan.cycle]}
            </span>
            <b>{cash(plan.original)}</b>
          </div>
          {plan.coupon && (
            <div className="bill-line">
              <span>{t('優惠碼', 'Code', 'クーポン')}</span>
              <b>{plan.coupon.code}</b>
            </div>
          )}
          <div className="bill-line">
            <span>{t('本期實付', 'Paid this term', '今期支払額')}</span>
            <b>{cash(plan.paid)}</b>
          </div>
          <p>
            {scheduled
              ? t(
                  '若要改選方案，請先取消預約。試用天數會保留。',
                  'Cancel your scheduled plan to change it. Your trial stays active.',
                  'プラン変更前に予約を取り消してください。体験期間は維持されます。',
                )
              : t(
                  '不中斷續訂即保留原價。中斷後重訂適用新價。',
                  'Your rate is locked while your subscription continues.',
                  '同じ周期で契約を続ける限り契約価格を維持します。',
                )}
          </p>
        </div>
      )}
      <dialog
        className="bill-confirm"
        ref={dialog}
        aria-labelledby="billConfirmHeading"
        onCancel={() => setAction(null)}
      >
        <div className="bill-modal-top">
          <span className="bill-demo">
            <ShieldCheck size={15} />
            {t('模擬交易', 'Demo transaction', 'デモ取引')}
          </span>
          <button className="icon-btn" onClick={close} aria-label={t('關閉', 'Close', '閉じる')}>
            <X size={18} />
          </button>
        </div>
        <h2 id="billConfirmHeading">
          {action === 'cancel'
            ? stop
            : action === 'resume'
              ? resume
              : action === 'simulate'
                ? simulate
                : subscribe}
        </h2>
        {action === 'subscribe' ? (
          <>
            <div className="bill-line bill-total">
              <span>
                {downPayment} · {label[cycle]}
              </span>
              <b>{cash(due)}</b>
            </div>
            <p>
              {trial
                ? t('今天僅授權，首次扣款 ', 'No charge today. First payment ', '初回決済 ') + date(firstAt)
                : t(
                    '模擬付款完成後立即生效。',
                    'Effective after the simulated charge.',
                    'デモ決済後に有効になります。',
                  )}
            </p>
            <p>
              {t('自動續訂 ', 'Renews ', '自動更新 ')}
              {date(nextAt)} · {cash(next)}
            </p>
          </>
        ) : action === 'cancel' ? (
          <p>
            {t(
              '取消後不再自動扣款。服務保留至 ',
              'No more automatic payments. Access ends ',
              '自動決済を停止します。利用期限 ',
            )}
            {date(cutoff)}
          </p>
        ) : (
          <p>
            {action === 'simulate'
              ? t(
                  '示範將結束試用，以現在為起點建立付費期間。',
                  'End demo trial and start a simulated paid term now.',
                  '体験を終了し、本日からデモの有料期間を開始します。',
                )
              : t('恢復原約，自動扣款日 ', 'Renewal resumes on ', '自動決済を再開 ') + date(cutoff)}{' '}
            · {cash(renewal(plan))}
          </p>
        )}
        {action === 'subscribe' && (
          <p>
            {route === 'card' ? t('模擬信用卡', 'Simulated card', 'デモカード') : 'PayPal'} ·{' '}
            {t('可隨時取消續訂', 'Cancel renewal anytime', '自動更新はいつでも停止できます')}
          </p>
        )}
        <button
          className={'btn bill-submit ' + (action === 'cancel' ? 'danger' : 'primary')}
          onClick={confirm}
        >
          {action === 'cancel'
            ? t('確認取消', 'Confirm cancellation', '取り消しを確定')
            : t('確認模擬', 'Confirm simulation', 'デモを確定')}
        </button>
      </dialog>
    </section>
  )
}
