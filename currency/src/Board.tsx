import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties } from 'react'
import { Check, Clock3, ImagePlus, Pipette, Trash2 } from 'lucide-react'
import { Flag } from './Flag'
import { currencyName, quote } from './rates'
import type { Context, Lang, Look, Publication, Text } from './types'
import './Board.css'

// A merchant receives a version reference only after platform upload and
// its own grant. An absent/revoked version never loads the previous asset.
function useEmblem(optedIn: boolean, demoEmblem?: string, version?: string) {
  const local =
    import.meta.env.VITE_MODE !== 'live' && demoEmblem?.startsWith('data:image/png;base64,')
      ? demoEmblem : ''
  const remote = import.meta.env.VITE_MODE === 'live' && version && /^[a-f0-9-]{36}$/i.test(version)
    ? '/api/banner/' + version : ''
  const [loaded, mark] = useState('')
  useEffect(() => {
    if (!optedIn || !remote) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    function check() {
      const image = new Image()
      image.onload = () => { if (active) mark(remote) }
      image.onerror = () => { if (active) { mark(''); timer = setTimeout(check, 10000) } }
      image.src = remote
    }
    check()
    return () => { active = false; clearTimeout(timer) }
  }, [optedIn, remote])
  return optedIn ? (remote && loaded === remote ? remote : local) : ''
}

type Patch = (value: Partial<Look>) => void
export function BankChoice({
  look,
  patch,
  t,
  allowed,
  demoEmblem,
  bannerVersion,
}: {
  look: Look
  patch: Patch
  t: Text
  allowed?: boolean
  demoEmblem?: string
  bannerVersion?: string
}) {
  const ready = !!useEmblem(allowed === true, demoEmblem, bannerVersion)
  if (allowed !== true) return null
  return (
    <label className="cw-a-row cw-toggle cw-bank-choice">
      <span>
        {t('臺灣銀行 Banner', 'Bank of Taiwan banner', '台湾銀行のバナー')}
        {!ready && <small>{t('尚未提供行徽檔', 'Emblem file unavailable', 'ロゴ未提供')}</small>}
      </span>
      <input
        type="checkbox"
        checked={ready && !!look.bankEmblem}
        disabled={!ready}
        onChange={(e) => patch({ bankEmblem: e.target.checked })}
      />
    </label>
  )
}

const palette = ['#073F37', '#11284A', '#34243E', '#1D2229', '#E8F1ED', '#FAF3E3']
const solid = (color?: string) =>
  color && /^#[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : palette[0]
// Pick the higher-contrast text for the selected sRGB color.
function ink(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.17913 ? '#000000' : '#FFFFFF'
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
  demoEmblem,
}: {
  pub: Publication
  className?: string
  demo?: boolean
  demoEmblem?: string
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
  const stop = { zh: '暫停報價', en: 'Unavailable', ja: '表示休止中' }[lang]
  const { showTitle = true, showTime = true, background = 'theme' } = look
  const showCredit = look.showCredit ?? !demo
  const emblem = useEmblem(!!look.bankEmblem, demo ? demoEmblem : undefined, pub.bannerVersion)
  const hasMast = showTitle || showTime
  const paper = solid(look.color)
  const contrast = background === 'solid' ? ink(paper) : look.dark ? '#FFFFFF' : '#000000'
  const rates = pub.rates.filter((r) => r.enabled)
  const n = rates.length,
    h = (1000 * height) / width
  const portrait = h > 1100,
    scale = Math.min(1.62, h / 600),
    k = sizeScale(look.size)
  const bannerHeight = emblem ? 66 * scale : 0
  const top = (hasMast ? 86 : 18) * scale + bannerHeight,
    bot = (showCredit ? 42 : 18) * scale,
    room = h - top - bot
  const margin = 32,
    span = 1000 - 2 * margin
  const grid = theme === 'grid',
    hero = theme === 'focus' && n > 1
  const columns = grid
    ? Math.max(1, Math.min(n, portrait ? 2 : 3))
    : !portrait && (theme === 'jade' || (n >= 13 && !hero)) && n > 3
      ? 2
      : 1
  const rows = Math.ceil(n / columns) || 1
  const gapX = grid ? 14 : 42
  const gapY = grid ? Math.min(16, room / (rows * 10)) : 0
  const colW = (span - gapX * (columns - 1)) / columns
  const rowH = (room - gapY * (rows - 1)) / rows
  const prices = rates.map(quote)
  const digits = (price: string) => Math.max(4.5, price.length - (price.includes('.') ? 0.42 : 0))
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
    <div
      className={'cw-board ' + className}
      data-background={background}
      ref={el}
      lang={lang === 'zh' ? 'zh-Hant' : lang}
    >
      <div
        className={`cw-print cw-${theme} ${look.dark ? 'cw-night' : ''}`}
        style={{
          ...(background === 'theme'
            ? {}
            : {
                background: background === 'solid' ? paper : 'transparent',
                color: contrast,
              }),
          width: 1000,
          height: h,
          transform: `scale(${width / 1000})`,
        }}
      >
        {background === 'theme' && (theme === 'jade' || theme === 'focus') && (
          <svg aria-hidden className="cw-engrave" width="600" height="230" viewBox="0 0 600 230">
            {engraving}
          </svg>
        )}
        {emblem && (
          <div className="cw-bank-banner" style={plate(margin, 8 * scale, span, 58 * scale)}>
            <img className="cw-bank-symbol" alt="Bank of Taiwan" src={emblem} />
          </div>
        )}
        {hasMast && (
          <div
            className="cw-mast"
            style={{
              ...plate(margin, 8 * scale + bannerHeight, span, 70 * scale),
              fontSize: Math.min(47, 34 * scale),
            }}
          >
            {showTitle && look.logo && <img src={look.logo} alt="" />}
            {showTitle && <b>{look.shop}</b>}
            {showTime && (
              <time dateTime={new Date(at).toISOString()}>
                <Clock3 aria-hidden size="1em" strokeWidth={1.75} />
                {clock.format(at)}
              </time>
            )}
          </div>
        )}
        {!n && <div className="cw-unavailable">{stop}</div>}
        {showCredit && (
          <div className="cw-credit" style={{ ...plate(margin, h - bot, span, bot), fontSize: 17 * scale }}>
            {
              {
                zh: demo ? '店家訂價 · 資料來源（預覽）' : '店家訂價 · 資料來源：臺灣銀行',
                en: demo ? 'Store rates · Source (preview)' : 'Store rates · Source: Bank of Taiwan',
                ja: demo ? '店舗独自レート · 出典（プレビュー）' : '店舗独自レート · 出典：台湾銀行',
              }[lang]
            }
          </div>
        )}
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
          const maxFont = tile ? Math.min(rh * 0.45, w * 0.29) : Math.min(rh * 0.62, w * 0.178)
          // Leave enough room for the flag and three-letter currency code. Only
          // unusually long prices shrink, so VND does not reduce USD's size.
          const fit = (w * (tile ? 0.91 : 0.6)) / (digits(value) * 0.565)
          const amount = value
            ? Math.min(maxFont * k, fit, rh * (tile ? 0.5 : 0.74))
            : Math.min(maxFont * 0.61, w / (lang === 'en' ? 10.5 : 9))
          const label = Math.min(tile ? rh * 0.194 : rh * 0.32, w * (tile ? 0.11 : 0.083), tile ? 76 : 64)
          const showName = !tile && label >= 20 && w > 380 && rh > label * 2.5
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

export async function readLogo(file: File) {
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

export function Appearance({ t, store, changeBoard, notify, demo }: Context) {
  const { pub } = store
  const { look } = pub
  const { showTime = true, showTitle = true, background = 'theme' } = look
  const showCredit = look.showCredit ?? !demo
  const color = solid(look.color)
  const [ratio, setRatio] = useState(0)
  const [uploading, busy] = useState(false)
  // Preserve spaces and incomplete IME input while the save queue trims labels.
  const [editing, setEditing] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const names = [
    t('珠寶雙欄', 'Jade', '二列'),
    t('經典牌告', 'Classic', '一覧'),
    t('大字方格', 'Grid', 'タイル'),
    t('主力幣放大', 'Spotlight', '注目通貨'),
  ]
  const patch: Patch = (look) => changeBoard({ look })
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
  const choices = [
    ['theme', t('原版', 'Theme', 'テーマ')],
    ['solid', t('純色', 'Solid', '単色')],
    ['none', t('透明', 'Clear', '透明')],
  ] as const
  const toggle = (label: string, checked: boolean, apply: (on: boolean) => void) => (
    <label className="cw-a-row cw-toggle">
      {label}
      <input type="checkbox" checked={checked} onChange={(e) => apply(e.target.checked)} />
    </label>
  )
  return (
    <div className="cw-appearance">
      <h1>{t('看板外觀', 'Appearance', '表示デザイン')}</h1>
      <div className="cw-a-layout">
        <section className="cw-a-monitor">
          <div
            className={
              'cw-test-screen' +
              (background === 'none' ? (look.dark ? ' cw-check-dark' : ' cw-check-light') : '')
            }
            data-ratio={ratio}
            style={{ aspectRatio: ratios[ratio] }}
          >
            <Board pub={pub} demo={demo} demoEmblem={store.emblemAllowed ? store.demoEmblem : undefined} />
          </div>
          <div
            className="cw-segment"
            role="group"
            aria-label={t('預覽比例', 'Preview ratio', 'プレビュー比率')}
          >
            {ratios.map((r, i) => (
              <button key={r} aria-pressed={ratio === i} onClick={() => setRatio(i)}>
                {r.replace('/', ':')}
              </button>
            ))}
          </div>
        </section>
        <section className="panel cw-a-options">
          <h2>{t('排版', 'Layout', 'レイアウト')}</h2>
          <div className="cw-themes">
            {themes.map((theme, i) => (
              <button key={theme} aria-pressed={look.theme === theme} onClick={() => patch({ theme })}>
                <span className={'cw-layout-demo cw-demo-' + theme} aria-hidden>
                  {Array.from({ length: 6 }, (_, j) => (
                    <i key={j} />
                  ))}
                </span>
                {names[i]}
              </button>
            ))}
          </div>
          <div className="cw-a-row">
            <span>{t('背景', 'Background', '背景')}</span>
            <div className="cw-segment">
              {choices.map(([key, label]) => (
                <button
                  key={key}
                  aria-pressed={background === key}
                  onClick={() => {
                    if (key !== background)
                      patch(
                        key === 'solid'
                          ? { background: key, color }
                          : key === 'none'
                            ? { background: key, dark: false }
                            : { background: key },
                      )
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {background === 'solid' ? (
            <div className="cw-colors">
              {palette.map((swatch) => (
                <button
                  key={swatch}
                  aria-label={swatch}
                  aria-pressed={swatch === color}
                  style={{ color: ink(swatch) }}
                  onClick={() => patch({ color: swatch })}
                >
                  <span style={{ backgroundColor: swatch }}>{swatch === color && <Check size={16} />}</span>
                </button>
              ))}
              <label>
                <span style={{ backgroundColor: color, color: ink(color) }}>
                  <Pipette size={15} />
                </span>
                <input
                  type="color"
                  aria-label={t('自訂顏色', 'Custom color', '色を選択')}
                  value={color}
                  onChange={(e) => patch({ color: solid(e.target.value) })}
                />
              </label>
            </div>
          ) : (
            toggle(
              background === 'none'
                ? t('白色文字', 'White text', '白い文字')
                : t('深色背景', 'Dark background', 'ダーク背景'),
              look.dark,
              (dark) => patch({ dark }),
            )
          )}
          <label className="cw-a-row cw-scale">
            {t('價格字級', 'Rate size', '文字サイズ')}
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
          {toggle(t('顯示標題', 'Show title', 'タイトル'), showTitle, (on) => patch({ showTitle: on }))}
          {showTitle && (
            <input
              className="field cw-title-input"
              value={editing ?? look.shop}
              maxLength={80}
              aria-label={t('店名或自訂標題', 'Store name or title', '店舗名・タイトル')}
              placeholder={t('店名或自訂標題', 'Store name or title', '店舗名・タイトル')}
              onChange={(e) => {
                const shop = e.target.value
                setEditing(shop)
                if (shop.trim() && !(e.nativeEvent as InputEvent).isComposing) patch({ shop })
              }}
              onCompositionEnd={(e) => {
                const shop = e.currentTarget.value
                if (shop.trim() && shop.trim() !== look.shop) patch({ shop })
              }}
              onBlur={() => setEditing(null)}
            />
          )}
          {toggle(t('更新時間', 'Update time', '更新時刻'), showTime, (on) => patch({ showTime: on }))}
          {toggle(t('顯示資料來源', 'Show source', '出典を表示'), showCredit, (on) => patch({ showCredit: on }))}
          {toggle(t('顯示國旗', 'Show flags', '国旗'), look.flags, (flags) => patch({ flags }))}
          <div className="cw-a-row">
            <span>{t('語言', 'Language', '言語')}</span>
            <div className="cw-segment">
              {langs.map(([lang, name]) => (
                <button key={lang} aria-pressed={look.lang === lang} onClick={() => patch({ lang })}>
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className="cw-a-row cw-a-logo">
            <div>
              {look.logo && <img alt="" src={look.logo} />}
              {t('店家標誌', 'Logo', '店舗ロゴ')}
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
          <BankChoice
            demoEmblem={store.demoEmblem}
            bannerVersion={pub.bannerVersion}
            look={look}
            t={t}
            patch={patch}
            allowed={store.emblemAllowed}
          />
        </section>
      </div>
    </div>
  )
}
