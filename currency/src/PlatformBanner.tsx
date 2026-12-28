import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { ImagePlus, Trash2, Check, LoaderCircle } from 'lucide-react'
import { api } from './live'

type Banner = { version: string | null }

async function rasterize(file: File) {
  if (!['image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) throw Error('invalid')
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth > 4096 || img.naturalHeight > 4096) throw Error('invalid')
    const scale = Math.min(1, 768 / img.naturalWidth, 256 / img.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('invalid')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const result = canvas.toDataURL('image/png')
    if (result.length > 349000) throw Error('invalid')
    return result
  } finally { URL.revokeObjectURL(url) }
}

export function PlatformBanner({ readOnly = false }: { readOnly?: boolean }) {
  const [banner, setBanner] = useState<Banner | null>(null)
  const [draft, setDraft] = useState('')
  const [consent, setConsent] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const file = useRef<HTMLInputElement>(null)
  async function load() {
    try { setBanner(await api<Banner>('/admin/banner')); setError('') }
    catch { setError('無法讀取 Banner 設定，請重試。') }
  }
  useEffect(() => { void load() }, [])
  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const image = e.target.files?.[0]
    e.target.value = ''
    if (!image) return
    setBusy(true)
    setDraft('')
    setConsent(false)
    setRemoving(false)
    setError('')
    setStatus('')
    try { setDraft(await rasterize(image)) }
    catch { setError('請選擇 2 MB 內的 PNG 或 WebP 圖片，或減少圖片細節。') }
    finally { setBusy(false) }
  }
  async function save(remove = false) {
    if (readOnly || busy || (!remove && (!consent || !draft))) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const next = remove
        ? await api<Banner>('/admin/banner', 'DELETE')
        : await api<Banner>('/admin/banner', 'PUT', { image: draft.split(',')[1], authorized: true })
      setBanner(next)
      setDraft('')
      setConsent(false)
      setRemoving(false)
      setStatus(remove ? '已移除 Banner' : '已儲存，可開放商家使用。')
    } catch (e) {
      const code = e instanceof Error ? e.message : ''
      setError(['unauthorized','mfa_required','forbidden'].includes(code)
        ? '請重新登入管理中心。' : '無法儲存 Banner，請重試。')
    } finally { setBusy(false) }
  }
  const preview = draft || (banner?.version ? '/api/banner/' + banner.version : '')
  return (
    <section className="panel au-list au-banner" aria-label="平台設定">
      <div className="au-summary">
        <div><h2>平台設定</h2><p className="muted">臺灣銀行 Banner</p></div>
        {!readOnly && <button className="btn" disabled={busy || !banner} onClick={() => file.current?.click()}>
          <ImagePlus size={18} /> {banner?.version ? '更換圖片' : '上傳圖片'}
        </button>}
        <input ref={file} type="file" accept="image/png,image/webp" hidden onChange={choose} />
      </div>
      {preview ? <div className="au-banner-preview"><img src={preview} alt="臺灣銀行 Banner 預覽" /></div>
        : <p className="muted">{banner ? '尚未設定' : '載入中'}</p>}
      {!readOnly && draft && <>
        <label className="au-banner-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> 已確認可使用此圖檔</label>
        <div className="actions">
          <button className="btn" disabled={busy} onClick={() => { setDraft(''); setConsent(false) }}>取消</button>
          <button className="btn primary" disabled={busy || !consent} onClick={() => save()}><Check size={17} /> 儲存 Banner</button>
        </div>
      </>}
      {!readOnly && banner?.version && !draft && !removing && <button className="btn ghost au-banner-remove" disabled={busy} onClick={() => setRemoving(true)}><Trash2 size={16} /> 移除 Banner</button>}
      {!readOnly && removing && <div className="au-edit">
        <p>移除後所有商家的 Banner 會關閉。</p>
        <div className="actions"><button className="btn" onClick={() => setRemoving(false)}>返回</button>
          <button className="btn" disabled={busy} onClick={() => save(true)}>確認移除</button></div>
      </div>}
      {busy && <p role="status"><LoaderCircle size={16} className="au-busy" /> 處理中</p>}
      {status && <p className="accent" role="status">{status}</p>}
      {error && <p className="au-error" role="alert">{error}{!banner && <button className="btn" onClick={load}>重試</button>}</p>}
    </section>
  )
}
