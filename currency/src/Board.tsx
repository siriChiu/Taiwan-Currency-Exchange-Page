import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties } from 'react'
import {
  Check,
  Diamond,
  Expand,
  ImagePlus,
  Monitor,
  MonitorSmartphone,
  RotateCcw,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react'
import { Flag } from './Flag'
import { currencyName, quote } from './rates'
import type { Context, Lang, Look, Publication, Text } from './types'
import './Board.css'

// Only a release with an approved, self-hosted asset may offer this choice.
const emblemAvailable =
  import.meta.env.VITE_MODE === 'live' && import.meta.env.VITE_BANK_EMBLEM === 'approved'
export function BankChoice({ look, patch, t }: { look: Look; patch: (v: Partial<Look>) => void; t: Text }) {
  return (
    <label className="cw-a-row cw-toggle cw-bank-choice">
      <span>
        {t('顯示臺灣銀行行徽', 'Bank of Taiwan emblem', '台湾銀行のロゴ')}
        {!emblemAvailable && (
          <small>
            {t('待授權，僅以文字註明來源', 'Pending approval. Text only.', '承認待ち・出典のみ表示')}
          </small>
        )}
      </span>
      <input
        type="checkbox"
        checked={emblemAvailable && !!look.bankEmblem}
        disabled={!emblemAvailable}
        onChange={(e) => patch({ bankEmblem: e.target.checked })}
      />
    </label>
  )
}
const copy = {
  zh: [
    '本店外幣現鈔收購價',
    '每 1 單位外幣可換新臺幣',
    '暫停報價',
    '示範行情',
    '資料來源：臺灣銀行',
    '更新',
  ],
  en: [
    'We buy foreign banknotes',
    'TWD per 1 unit of foreign currency',
    'Unavailable',
    'Sample rates',
    'Source: Bank of Taiwan',
    'Updated',
  ],
  ja: [
    '外貨現金買取レート',
    '外貨 1 単位あたりの台湾ドル',
    '表示休止中',
    '表示例',
    '出典：台湾銀行',
    '更新',
  ],
}
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const engraving = Array.from({ length: 32 }, (_, i) => (
  <path
    key={i}
    d={`M 0 ${170 + i * 4} C ${260 + i * 3} ${30 - i * 6}, ${260 + i * 7} ${210 - i}, 610 ${40 - i * 4}`}
  />
))
const sizeScale = (n: number) => Math.max(0.85, Math.min(1.2, (n > 10 ? n / 100 : n) || 1))

/** Resize by the actual display area, including the merchant's smaller preview. */
export function Board({
  pub,
  className = '',
  demo = true,
}: {
  pub: Publication
  className?: string
  demo?: boolean
}) {
  const el = useRef<HTMLDivElement>(null)
  const [[width, height], dimensions] = useState([1000, 600])
  useLayoutEffect(() => {
    const node = el.current!
    const measure = () => {
      const { clientWidth: w, clientHeight: h } = node
      if (w && h) dimensions([w, h])
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const { look, at } = pub
  const { lang, theme } = look
  const [title, unit, stop, sample, source, updated] = copy[lang]
  const rates = pub.rates.filter((r) => r.enabled)
  const n = rates.length,
    h = (1000 * height) / width
  const portrait = h > 1100,
    scale = Math.min(1.62, h / 680),
    k = sizeScale(look.size)
  const top = 164 * scale,
    bot = 61 * scale,
    room = h - top - bot
  const margin = 46,
    span = 1000 - 2 * margin
  const grid = theme === 'grid',
    hero = theme === 'focus' && n > 1
  const columns = grid
    ? Math.min(n, portrait ? 2 : 3)
    : !portrait && (theme === 'jade' || (n >= 13 && !hero)) && n > 3
      ? 2
      : 1
  const rows = Math.ceil(n / columns) || 1
  const gapX = grid ? 16 : 58
  const gapY = grid ? Math.min(16, room / (rows * 10)) : 0
  const colW = (span - gapX * (columns - 1)) / columns
  const rowH = (room - gapY * (rows - 1)) / rows
  const prices = rates.map(quote)
  const longest = Math.max(...prices.map((p) => p.length), 6)
  const plate = (left: number, y: number, w: number, ht: number): CSSProperties => ({
    position: 'absolute',
    left,
    top: y,
    width: w,
    height: ht,
  })
  const focusWidth = span * 0.398
  const focusHeight = (room / (n + 1)) * 2
  return (
    <div className={'cw-board ' + className} ref={el} lang={lang === 'zh' ? 'zh-Hant' : lang}>
      <div
        className={`cw-print cw-${theme} ${look.dark ? 'cw-night' : ''}`}
        style={{
          width: 1000,
          height: h,
          transform: `scale(${width / 1000})`,
        }}
      >
        <svg aria-hidden className="cw-engrave" width="600" height="230" viewBox="0 0 600 230">
          {engraving}
        </svg>
        <div
          className="cw-mast"
          style={{ ...plate(margin, 21 * scale, span, 38 * scale), fontSize: Math.min(32, 25 * scale) }}
        >
          {look.logo ? (
            <img src={look.logo} alt="" />
          ) : (
            <Diamond aria-hidden size="1.12em" strokeWidth={1.7} />
          )}
          <b>{look.shop}</b>
          <span>
            {updated}　{clock.format(at)}
          </span>
        </div>
        <div
          className="cw-heading"
          style={{
            ...plate(margin, 66 * scale, span, 79 * scale),
            fontSize: Math.min(62, 46 * scale, lang === 'en' ? 48 : 64),
          }}
        >
          {title}
          <span>TWD</span>
        </div>
        {!n && <div className="cw-unavailable">{stop}</div>}
        {rates.map((r, i) => {
          const focus = hero && i === 0
          const col = grid ? i % columns : Math.floor(i / rows),
            row = grid ? Math.floor(i / columns) : i % rows
          let x = margin + col * (colW + gapX),
            y = top + row * (rowH + gapY),
            w = colW,
            rh = rowH
          if (hero) {
            x = margin + (portrait || focus ? 0 : focusWidth + 32)
            w = portrait ? span : focus ? focusWidth : span - focusWidth - 32
            rh = focus ? (portrait ? focusHeight : room) : (room - (portrait ? focusHeight : 0)) / (n - 1)
            y = top + (focus ? 0 : (portrait ? focusHeight : 0) + (i - 1) * rh)
          }
          const tile = grid || focus || n === 1
          const value = prices[i]
          const maxFont = tile ? Math.min(rh * 0.425, w * 0.255) : Math.min(rh * 0.5, w * 0.138)
          const fit = (w * (tile ? 0.88 : 0.555)) / (longest * 0.62)
          const amount = Math.min(
            (value ? 1 : 0.6) * maxFont * k,
            fit,
            value ? 184 : w / (lang === 'en' ? 11 : 10),
          )
          const label = Math.min(tile ? rh * 0.19 : rh * 0.31, w * (tile ? 0.105 : 0.079), tile ? 64 : 56)
          const showName = (!tile || rh > 80) && label >= 21 && w > 380
          return (
            <div
              key={r.code}
              className={`cw-quote ${tile ? 'cw-tile' : ''} ${focus ? 'cw-feature' : ''} ${grid ? 'cw-box' : ''}`}
              style={plate(x, y, w, rh)}
            >
              <div className="cw-currency" style={{ fontSize: label }}>
                {look.flags && <Flag code={r.code} size={Math.min(85, label * 1.36)} />}
                <span>
                  <b>{r.code}</b>
                  {showName && <small>{currencyName(r.code, lang)}</small>}
                </span>
              </div>
              <strong className={value ? '' : 'cw-halted'} style={{ fontSize: amount }}>
                {value || stop}
              </strong>
            </div>
          )
        })}
        <div
          className="cw-credit"
          style={{
            ...plate(margin, h - bot, span, bot),
            fontSize: Math.min(30, 23 * scale, lang === 'en' ? 26 : 32),
          }}
        >
          <span>{unit}</span>
          <span>
            {emblemAvailable && !demo && look.bankEmblem && (
              <img
                className="cw-bank-symbol"
                alt=""
                src="/bank-emblem.png"
                onError={(e) => {
                  e.currentTarget.hidden = true
                }}
              />
            )}
            {demo ? sample : source}
          </span>
        </div>
      </div>
    </div>
  )
}

const themes = ['jade', 'classic', 'grid', 'focus'] as const
const langs: [Lang, string][] = [
  ['zh', '中文'],
  ['en', 'English'],
  ['ja', '日本語'],
]
const ratios = ['16/9', '4/3', '9/16']
const screenIcons = [Monitor, MonitorSmartphone, Smartphone]

async function readLogo(file: File) {
  if (!['image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) throw Error()
  const img = new Image()
  const url = URL.createObjectURL(file)
  try {
    img.src = url
    await img.decode()
    if (img.naturalWidth > 4096 || img.naturalHeight > 4096) throw Error()
    const canvas = document.createElement('canvas')
    const ratio = Math.min(1, 144 / Math.max(img.naturalWidth, img.naturalHeight))
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error()
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function Appearance({
  t,
  store,
  save,
  notify,
  demo,
  publishLook,
}: Context & { publishLook?: (pub: Publication) => Promise<boolean> }) {
  const { pub } = store
  const [draft, setDraft] = useState<Look | null>(null)
  const look = draft ?? pub.look
  const [ratio, setRatio] = useState(0)
  const [uploading, busy] = useState(false)
  const [saving, commit] = useState(false)
  const input = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null)
  const names = [
    t('珠寶雙欄', 'Jade', 'ジュエリー'),
    t('經典牌告', 'Classic', '標準一覧'),
    t('大字方格', 'Grid', '大字タイル'),
    t('主力幣放大', 'Spotlight', '注目通貨'),
  ]
  const patch = (next: Partial<Look>) => setDraft((prev) => ({ ...(prev ?? pub.look), ...next }))
  const updateLogo = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0]
    ev.target.value = ''
    if (!file) return
    busy(true)
    try {
      patch({ logo: await readLogo(file) })
    } catch {
      notify(
        t(
          '請使用 2 MB 以內的 PNG 或 WebP 圖片',
          'Choose a PNG or WebP up to 2 MB',
          '2 MB 以下の PNG または WebP を選択してください',
        ),
      )
    } finally {
      busy(false)
    }
  }
  const dirty = !!draft && JSON.stringify(pub.look) !== JSON.stringify(look)
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const publish = async () => {
    const shop = look.shop.trim()
    if (!dirty || !shop || uploading || saving) return
    if (publishLook) {
      commit(true)
      try {
        if (!(await publishLook({ ...pub, look: { ...look, shop }, id: pub.id + 1, at: Date.now() })))
          return
      } finally {
        commit(false)
      }
    } else
      save({
        pub: { ...pub, look: { ...look, shop }, id: pub.id + 1, at: Date.now() },
        history: [pub, ...store.history].slice(0, 20),
      })
    setDraft(null)
    notify(t('看板外觀已更新', 'Board updated', '表示を更新しました'))
  }
  const preview = { ...pub, look }
  const previewLabel = t('放大預覽', 'Expand preview', 'プレビューを拡大')
  return (
    <div className="cw-appearance">
      <div className="cw-a-top">
        <div>
          <h1>{t('看板外觀', 'Board appearance', '表示デザイン')}</h1>
          <p>
            {t(
              '變更會即時預覽，套用後才會更新店內看板。',
              'Check the live preview before applying your changes.',
              '適用する前に店頭画面をプレビューできます。',
            )}
          </p>
        </div>
        <div className="cw-a-actions">
          <button className="btn ghost" disabled={!dirty || uploading} onClick={() => setDraft(null)}>
            <RotateCcw size={16} />
            {t('還原', 'Revert', '元に戻す')}
          </button>
          <button
            className="btn primary"
            onClick={publish}
            disabled={!look.shop.trim() || !dirty || uploading || saving}
          >
            <Check size={18} />
            {t('套用至看板', 'Apply to board', '看板に適用')}
          </button>
        </div>
      </div>
      <div className="cw-a-layout">
        <div className="panel cw-a-monitor">
          <div className="cw-a-row">
            <h2>{t('看板預覽', 'Preview', 'プレビュー')}</h2>
            <div className="cw-segment">
              {screenIcons.map((Icon, i) => (
                <button
                  type="button"
                  key={ratios[i]}
                  aria-pressed={ratio === i}
                  onClick={() => setRatio(i)}
                >
                  <Icon size={17} />
                  {ratios[i].replace('/', ':')}
                </button>
              ))}
            </div>
          </div>
          <button
            className="cw-test-screen"
            onClick={() => dialog.current?.showModal()}
            aria-label={previewLabel}
            style={{ aspectRatio: ratios[ratio] }}
          >
            <Board pub={preview} demo={demo} />
          </button>
          <div className="cw-a-row">
            <span className="cw-a-status">
              {dirty
                ? t('尚未套用', 'Pending changes', '未適用')
                : t('目前外觀', 'Current design', '現在の表示')}
            </span>
            <button className="btn ghost" onClick={() => dialog.current?.showModal()}>
              <Expand size={17} />
              {previewLabel}
            </button>
          </div>
        </div>
        <div className="panel cw-a-options">
          <h2>{t('排版樣式', 'Layouts', 'レイアウト')}</h2>
          <div className="cw-themes">
            {themes.map((theme, i) => (
              <button key={theme} aria-pressed={look.theme === theme} onClick={() => patch({ theme })}>
                <div className={'cw-layout-demo cw-demo-' + theme} aria-hidden>
                  {Array.from({ length: 6 }, (_, j) => (
                    <i key={j} />
                  ))}
                </div>
                {names[i]}
              </button>
            ))}
          </div>
          <label className="cw-a-title">
            {t('店名', 'Store name', '店舗名')}
            <input
              className="field"
              value={look.shop}
              maxLength={40}
              aria-invalid={!look.shop.trim()}
              onChange={(e) => patch({ shop: e.target.value })}
            />
            {!look.shop.trim() && (
              <small role="alert">
                {t('請輸入店名', 'Enter your store name', '店舗名を入力してください')}
              </small>
            )}
          </label>
          <div className="cw-a-row cw-a-logo">
            <div>
              {look.logo && <img alt="" src={look.logo} />}
              {t('店家標誌', 'Store logo', '店舗ロゴ')}
            </div>
            <input ref={input} type="file" hidden accept="image/png,image/webp" onChange={updateLogo} />
            <span>
              {look.logo && (
                <button
                  className="icon-btn"
                  aria-label={t('移除標誌', 'Remove logo', '削除')}
                  onClick={() => patch({ logo: '' })}
                  disabled={uploading}
                >
                  <Trash2 size={16} />
                </button>
              )}
              <button className="btn" onClick={() => input.current?.click()} disabled={uploading}>
                <ImagePlus size={16} />
                {t('上傳', 'Upload', 'アップロード')}
              </button>
            </span>
          </div>
          <div className="cw-a-row">
            <span>{t('顯示語言', 'Language', '言語')}</span>
            <div className="cw-segment">
              {langs.map(([lang, name]) => (
                <button
                  type="button"
                  key={lang}
                  aria-pressed={look.lang === lang}
                  onClick={() => patch({ lang })}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
          {(['flags', 'dark'] as const).map((key) => (
            <label key={key} className="cw-a-row cw-toggle">
              {key === 'flags'
                ? t('顯示國旗', 'Show flags', '国旗を表示')
                : t('深色背景', 'Dark background', 'ダーク背景')}
              <input type="checkbox" checked={look[key]} onChange={() => patch({ [key]: !look[key] })} />
            </label>
          ))}
          <BankChoice look={look} t={t} patch={patch} />
          <label className="cw-a-row cw-scale">
            {t('價格字級', 'Rate text size', 'レート文字サイズ')}
            <input
              type="range"
              min="85"
              max="120"
              step="5"
              value={Math.round(sizeScale(look.size) * 100)}
              onChange={(e) => patch({ size: Number(e.target.value) / 100 })}
            />
            <output>{Math.round(sizeScale(look.size) * 100)}%</output>
          </label>
          <div className="cw-a-note">
            {t(
              '為保留完整數字，長報價會自動縮放。',
              'Long rates resize to fit.',
              '桁数に応じて文字サイズを調整します。',
            )}
          </div>
        </div>
      </div>
      <dialog ref={dialog} className="cw-enlarge" onClick={() => dialog.current?.close()}>
        <div
          style={{
            width: `min(94vw, ${ratio === 2 ? '49.5' : ratio === 1 ? '117.3' : '156.4'}dvh)`,
            aspectRatio: ratios[ratio],
          }}
        >
          <Board pub={preview} demo={demo} />
        </div>
        <button type="button" aria-label={t('關閉', 'Close', '閉じる')} className="icon-btn">
          <X size={21} />
        </button>
      </dialog>
    </div>
  )
}
