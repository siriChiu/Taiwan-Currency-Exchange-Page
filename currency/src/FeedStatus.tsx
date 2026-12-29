import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api } from './live'

type Status = { observedAt: string | null; current: boolean; fresh: boolean; archived?: boolean; count: number }
const formatter = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export function FeedStatus({ readOnly = false }: { readOnly?: boolean }) {
  const [status, set] = useState<Status | null>(null)
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  useEffect(() => {
    let open = true
    if (busy) return
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const next = await api<Status>('/admin/feed')
        if (open) {
          set(next)
          if (next.current && next.fresh) warn('')
          else warn(previous => previous === '暫時無法讀取行情狀態' ? '' : previous)
        }
      } catch {
        if (open) warn('暫時無法讀取行情狀態')
      } finally {
        if (open) timer = setTimeout(refresh, 60000)
      }
    }
    void refresh()
    return () => {
      open = false
      clearTimeout(timer)
    }
  }, [busy])
  async function sync() {
    if (busy || readOnly) return
    wait(true)
    warn('')
    try {
      set(await api<Status>('/admin/feed', 'POST', {}))
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      if (msg === 'mirror_stale') {
        try { set(await api<Status>('/admin/feed')) } catch { /* keep prior status */ }
      }
      warn(
        msg === 'rate_limited'
          ? '請稍後再試'
          : msg === 'bank_stale' || msg === 'mirror_stale'
            ? '臺銀掛牌已超過兩小時'
            : msg === 'bank_challenge'
              ? '來源要求驗證，未匯入行情'
              : msg === 'bank_format'
                ? '資料不完整，未匯入行情'
                : '行情未更新，請檢查來源',
      )
    } finally {
      wait(false)
    }
  }
  const stamp = status?.observedAt ? formatter.format(new Date(status.observedAt)) : ''
  return (
    <section className="panel au-list" style={{ marginBottom: 16 }} aria-label="匯率來源">
      <div className="au-summary">
        <div aria-live="polite">
          <h2>臺銀現鈔買入</h2>
          <p className="muted">
            {status
              ? (status.fresh ? '正常' : status.archived ? '已入庫 · 暫停報價' : '暫停報價') +
                (stamp ? ' · 掛牌 ' + stamp + ' · ' + status.count + ' 種' : ' · 尚無行情')
              : '每小時更新'}
          </p>
          {error && (
            <p className="au-error" role="alert">
              {error}
            </p>
          )}
        </div>
        {!readOnly && <button className="btn" disabled={busy || status?.current || !status} onClick={sync}>
          <RefreshCw size={17} className={busy ? 'au-busy' : ''} />
          {busy ? '更新中' : status?.current ? '本時段已更新' : '立即更新'}
        </button>}
      </div>
    </section>
  )
}
