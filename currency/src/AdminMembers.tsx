import { useEffect, useState, type FormEvent } from 'react'
import { Copy, Mail, Plus, RefreshCw, ShieldCheck, UserRoundX } from 'lucide-react'
import { api } from './live'
import type { AdminMember, AdminRole } from './types'

export const roleNames: Record<AdminRole, string> = {
  super_admin: '超級管理員',
  admin: '一般管理員',
  viewer: '唯讀管理員',
}
const descriptions: Record<AdminRole, string> = {
  super_admin: '全部功能，含管理員管理',
  admin: '商家審核、裝置、行情及 Banner 設定',
  viewer: '僅能查看，不可變更設定',
}
const roles = Object.keys(roleNames) as AdminRole[]
function RoleSelect({ value, change, label = '管理員權限', disabled = false }: {
  value: AdminRole; change: (role: AdminRole) => void; label?: string; disabled?: boolean
}) {
  return <label>
    {label}
    <select className="field" value={value} disabled={disabled} onChange={e => change(e.target.value as AdminRole)}>
      {roles.map(role => <option key={role} value={role}>{roleNames[role]}</option>)}
    </select>
    <small className="muted">{descriptions[value]}</small>
  </label>
}

export function AdminMembers() {
  const [rows, setRows] = useState<AdminMember[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [adding, setAdding] = useState(false)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<AdminRole>('admin')
  const [edit, setEdit] = useState<{ row: AdminMember; role: AdminRole; remove: boolean } | null>(null)
  const [denied, setDenied] = useState(false)
  const activation = location.origin + '/admin?invite=1'
  const active = rows.filter(row => row.status === 'active')
  const pending = rows.filter(row => row.status === 'pending')
  function report(e: unknown) {
    const code = e instanceof Error ? e.message : ''
    if (['unauthorized','forbidden','mfa_required','unverified'].includes(code)) {
      setRows([]); setEdit(null); setAdding(false); setDenied(true)
      setError('權限已變更，請重新整理管理中心或重新登入。')
    } else if (code === 'conflict') setError('此信箱已有帳號或邀請，或資料已變更。請重新整理後確認。')
    else if (code === 'self_admin' || code === 'last_super_admin') setError('不可移除或調整自己的管理員權限，須保留超級管理員。')
    else if (code === 'not_found') setError('此邀請已啟用或已取消，請重新整理。')
    else if (code === 'invalid') setError('請確認 Email 和權限設定。')
    else setError('暫時無法完成，請重試。')
  }
  async function load() {
    const data = await api<AdminMember[]>('/admin/members')
    if (!Array.isArray(data)) throw Error('invalid')
    setRows(data)
    setDenied(false)
  }
  async function refresh() {
    setBusy(true); setError(''); setNotice(''); setEdit(null)
    try { await load() } catch (e) { report(e) } finally { setBusy(false) }
  }
  useEffect(() => { void refresh() }, [])
  async function mutate(method: string, body: object, success: string) {
    if (busy || denied) return
    setBusy(true); setError(''); setNotice('')
    try {
      await api('/admin/members', method, body)
      setAdding(false); setEdit(null); setEmail('')
      setNotice(success)
      await load()
    } catch (e) { report(e) } finally { setBusy(false) }
  }
  async function sendInvitation(resendEmail?: string) {
    if (busy || denied) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await api<{ok: boolean; mail: string}>(
        resendEmail ? '/admin/members/resend' : '/admin/members', 'POST',
        resendEmail ? {email: resendEmail} : {email: email.trim().toLowerCase(), role},
      )
      setAdding(false); setEmail('')
      const prefix = resendEmail ? '' : '已建立管理員邀請。'
      if (result.mail === 'accepted') setNotice(prefix + '驗證信已交付寄送服務。請對方至管理中心點選「收到管理員邀請」，輸入信中的驗證碼。')
      else if (result.mail === 'rate_limited') setNotice(prefix + '寄信次數受限，請至少等 60 秒再重新寄送。')
      else if (result.mail === 'failed') setNotice(prefix + '驗證信未能寄送，請使用重新寄送。')
      else setNotice(prefix + '暫時無法確認寄送結果，請先確認收件匣，再重新寄送。')
      await load()
    } catch (e) { report(e) } finally { setBusy(false) }
  }
  function invite(e: FormEvent) {
    e.preventDefault()
    void sendInvitation()
  }
  async function copy() {
    try { await navigator.clipboard.writeText(activation); setNotice('已複製管理中心連結。') }
    catch { setNotice('啟用網址：' + activation) }
  }
  function confirm() {
    if (!edit) return
    const { row, role, remove } = edit
    void mutate(remove ? 'DELETE' : 'PATCH', {
      email:row.email,status:row.status,expectedRole:row.role,...(remove ? {} : {role}),
    }, remove ? (row.status === 'pending' ? '已取消邀請。' : '已移除管理員權限。') : '已更新管理員權限。')
  }
  return <section className="panel au-list au-members" aria-label="管理員管理">
    <div className="au-summary">
      <div>
        <h2>管理員管理</h2>
        <p className="muted">{active.length} 位管理員 · {pending.length} 位待啟用</p>
      </div>
      <div className="actions">
        <button className="icon-btn" aria-label="重新整理管理員" disabled={busy} onClick={refresh}><RefreshCw size={17} /></button>
        {!denied && <button className="btn primary au-add" disabled={busy} onClick={() => {
          setAdding(!adding); setEdit(null); setRole('admin'); setEmail(''); setError(''); setNotice('')
        }}><Plus size={19} /> 新增管理員</button>}
      </div>
    </div>
    {adding && <form className="au-create" onSubmit={invite}>
      <h3>邀請管理員</h3>
      <label>管理員 Email<input className="field" type="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} /></label>
      <RoleSelect value={role} change={setRole} />
      <p className="muted">系統會自動寄出驗證信。新管理員須驗證信箱、設定密碼及雙重驗證。請使用非商家帳號。</p>
      <div className="actions">
        <button className="btn" type="button" disabled={busy} onClick={()=>setAdding(false)}>取消</button>
        <button className="btn primary" disabled={busy} type="submit"><Mail size={16} /> 建立並寄送邀請</button>
      </div>
    </form>}
    {busy && <p role="status" className="muted">更新中</p>}
    {notice && <p role="status" className="accent">{notice}</p>}
    {error && <p role="alert" className="au-error">{error}</p>}
    {rows.map(row => <div className="au-item" key={row.status+':'+row.email}>
      <div className="au-summary">
        <div className="au-member-info">
          <strong>{row.email}</strong>
          <div className="au-role-label"><ShieldCheck size={14} /> {roleNames[row.role]}<span className="muted"> · {row.self ? '你自己' : row.status === 'pending' ? '待啟用' : '已啟用'}</span></div>
        </div>
        {!row.self && <div className="actions au-member-actions">
          {row.status === 'pending' && <>
            <button className="btn" disabled={busy} onClick={()=>void sendInvitation(row.email)}><Mail size={16} /> 重新寄送邀請</button>
            <button className="btn" disabled={busy} onClick={copy}><Copy size={16} /> 複製啟用連結</button>
          </>}
          <button className="btn" disabled={busy} onClick={()=>{setAdding(false);setEdit({row,role:row.role,remove:false});setError('')}}>設定權限</button>
          <button className="btn ghost" disabled={busy} onClick={()=>{setAdding(false);setEdit({row,role:row.role,remove:true});setError('')}}><UserRoundX size={16} /> {row.status === 'pending' ? '取消邀請' : '移除'}</button>
        </div>}
      </div>
      {edit?.row.email === row.email && edit.row.status === row.status && <div className="au-edit">
        {edit.remove ? <p>{row.status === 'pending' ? '取消邀請後，此信箱無法啟用管理員。' : '移除後將立即失去平台管理權限，原帳號不會刪除。'}</p> :
          <RoleSelect value={edit.role} change={role=>setEdit({...edit,role})} label="新權限" />}
        <div className="actions">
          <button className="btn" disabled={busy} onClick={()=>setEdit(null)}>返回</button>
          <button className={'btn '+(edit.remove?'':'primary')} disabled={busy || (!edit.remove && edit.role===row.role)} onClick={confirm}>
            {edit.remove ? (row.status==='pending'?'確認取消邀請':'確認移除管理員') : '確認變更權限'}
          </button>
        </div>
      </div>}
    </div>)}
  </section>
}
