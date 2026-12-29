import { useState } from 'react'
import {
  MonitorSmartphone,
  Laptop,
  Tv,
  Plus,
  WalletCards,
  RefreshCcw,
  X,
  ChevronRight,
  LogOut,
  ShieldCheck,
  WandSparkles,
  RotateCcw,
  ScanLine,
} from 'lucide-react'
import type { Context, Device } from './types'
import { Dialog, boardAccess } from './ui'
import { api, deviceId } from './live'
import { getCode, spaced } from './Kiosk'
const screenUrl = location.protocol === 'file:' ? '#/screen' : '/screen'
function openScreen() {
  location.assign(screenUrl)
  if (location.protocol === 'file:') location.reload()
}
export function Devices(c: Context & { pairing: boolean; refresh: () => Promise<void> }) {
  const {
    store: { limit, devices },
    notify,
    save,
    go,
    demo,
    t,
    pairing,
  } = c
  const label = t('店內看板', 'Store display', '店舗用画面')
  const [action, set] = useState<'add' | 'replace' | 'remove' | ''>(pairing ? 'add' : '')
  const [id, select] = useState(''),
    [name, rename] = useState(label)
  const [code, input] = useState(getCode),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const old = devices.find((d) => d.id === id),
    remove = action === 'remove'
  const available = boardAccess(c.store, demo)
  const starting = devices.length >= limit && !id
  function close() {
    set('')
    warn('')
    if (pairing) go('devices')
  }
  function add(device?: Device) {
    if (!available) {
      notify(
        !demo
          ? t('等待審核', 'Pending approval', '承認待ち')
          : t('請先啟用試用或訂閱', 'Start a trial or subscribe first', '利用権を確認してください'),
      )
      return
    }
    input(getCode())
    rename(device?.name || label + ' ' + (devices.length + 1))
    select(device?.id || '')
    set(device ? 'replace' : 'add')
  }
  async function apply() {
    if (busy) return
    wait(true)
    warn('')
    try {
      if (demo) {
        const next = devices.filter((x) => x.id !== id)
        if (!remove) {
          if (!name.trim() || next.length >= limit || !available || code !== getCode())
            throw Error('expired')
          const newId = crypto.randomUUID()
          next.push({ name: name.trim(), id: newId, type: 'display', last: Date.now() })
          if (pairing) localStorage.setItem('cw.dev1.screen.demo', newId)
        }
        save({ devices: next })
      } else {
        if (remove) await api('/pair/revoke', 'POST', { id })
        else await api('/pair/claim', 'POST', { code, name: name.trim(), replaceId: id || undefined })
        await c.refresh()
      }
      close()
      if (pairing && demo) openScreen()
      notify(
        remove
          ? t('已解除綁定', 'Display disconnected', '解除しました')
          : t('螢幕已連接', 'Screen connected', '画面を接続しました'),
      )
    } catch (e) {
      const message = e instanceof Error ? e.message : ''
      warn(
        message === 'device_limit'
          ? t(
              '已達裝置上限，請選擇要替換的螢幕。',
              'Choose a display to replace.',
              '交換する画面を選んでください。',
            )
          : message === 'expired'
            ? t(
                '配對碼無效或已過期。',
                'Check the code or request a new one.',
                'コードの有効期限をご確認ください。',
              )
            : message === 'rate_limited'
              ? t('嘗試次數過多，請稍後再試。', 'Try again later.', '後でもう一度お試しください。')
              : t(
                  '無法完成，請重新確認裝置狀態。',
                  'Check display status and retry.',
                  '端末を確認してください。',
                ),
      )
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{t('裝置管理', 'Devices', '端末管理')}</h1>
          <div className="rates-sub">
            {t('使用名額', 'Device slots', '端末数')}　{devices.length} / {limit}
          </div>
        </div>
        <button className="btn primary" onClick={() => add()}>
          <Plus size={18} />
          {t('連接螢幕', 'Connect', '画面を接続')}
        </button>
      </div>
      <div className="workspace">
        <section className="panel info-card">
          <h2>{t('已連接裝置', 'Connected devices', '接続した端末')}</h2>
          {devices.map((d) => (
            <div className="device-line" key={d.id}>
              <i>{d.type === 'display' ? <Tv size={21} /> : <Laptop size={21} />}</i>
              <div>
                <h3>
                  {d.id === (demo ? 'here' : deviceId())
                    ? t('目前瀏覽器', 'This browser', 'このブラウザ')
                    : d.name}
                </h3>
                <small>
                  {d.type === 'display'
                    ? t('唯讀播放', 'Viewer', '表示用')
                    : t('管理端', 'Control', '管理用')}
                </small>
              </div>
              {d.type === 'display' && (
                <>
                  <button className="btn" onClick={() => add(d)}>
                    <RefreshCcw size={15} />
                    {t('換機', 'Replace', '交換')}
                  </button>
                  <button
                    aria-label={t('移除裝置', 'Remove', '削除') + ' ' + d.name}
                    className="icon-btn"
                    onClick={() => {
                      set('remove')
                      select(d.id)
                    }}
                  >
                    <X size={16} />
                  </button>
                </>
              )}
            </div>
          ))}
          {devices.length >= limit && (
            <div className="warning">
              {t(
                '已達上限，請替換螢幕或登出其他管理端。',
                'Replace a display or sign out of another device.',
                '端末を交換するかログアウトしてください。',
              )}
            </div>
          )}
          <p className="muted">
            {demo
              ? t(
                  '此處使用示範資料，只會修改這個瀏覽器。',
                  'Changes stay in this browser.',
                  'このブラウザだけで変更します。',
                )
              : t(
                  '已綁定看板離線時仍保留名額，換機後舊螢幕的播放權會失效。',
                  'Paired screens keep a slot while offline. Replacing a screen revokes the old one.',
                  'オフラインでも枠を保持します。交換後は元の画面を解除します。',
                )}
          </p>
        </section>
        <div className="rail">
          <section className="panel info-card">
            <h2>{t('設定電視或樹莓派', 'Set up your TV or Pi', 'テレビで表示する')}</h2>
            <p className="muted">
              {t(
                '在螢幕開啟下方固定網址，用手機掃描配對碼。重開機時使用同一瀏覽器即可恢復。',
                'Open this address and scan the QR code. Reuse the same browser after reboot.',
                '下記を開きスマホで読み取ります。再起動後も同じブラウザを使います。',
              )}
            </p>
            <div className="pair-hint">
              {location.protocol === 'file:' ? 'currency.corewise.me/screen' : location.host + '/screen'}
            </div>
            {demo && (
              <p className="muted" style={{ margin: '-10px 0 14px' }}>
                {t(
                  '示範模式只在本機模擬配對。',
                  'Pairing is simulated in this browser.',
                  'このブラウザだけで接続を体験できます。',
                )}
              </p>
            )}
            <button className="btn full" onClick={openScreen}>
              <ScanLine size={17} />
              {demo
                ? t('體驗配對流程', 'Try pairing', '接続を体験')
                : t('開啟配對頁面', 'Open pairing', '接続ページを開く')}
            </button>
          </section>
        </div>
      </div>
      {action && (
        <Dialog
          title={
            remove
              ? t('移除裝置', 'Remove device', '端末を削除')
              : old
                ? t('替換螢幕', 'Replace screen', '画面を交換')
                : t('連接螢幕', 'Connect display', '画面を接続')
          }
          close={() => !busy && close()}
        >
          {!remove && (
            <>
              <p>
                {demo
                  ? t(
                      '使用預填的示範碼，體驗連接螢幕。',
                      'Use the demo code below.',
                      'デモコードを使います。',
                    )
                  : t(
                      '請核對螢幕上的 12 位配對碼，只連接你信任的螢幕。',
                      'Verify the code on a screen you trust.',
                      '信頼できる画面のコードを確認してください。',
                    )}
              </p>
              <label className="stack">
                {t('配對碼', 'Pairing code', '確認コード')}
                <input
                  className="field pair-code"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={spaced(code)}
                  placeholder="XXXX XXXX XXXX"
                  onChange={(e) =>
                    input(
                      e.target.value
                        .replace(/[^A-Za-z0-9]/g, '')
                        .slice(0, 12)
                        .toUpperCase(),
                    )
                  }
                />
              </label>
              <label className="stack">
                {t('螢幕名稱', 'Display name', '画面の名前')}
                <input
                  className="field"
                  value={name}
                  maxLength={40}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
              <label className="stack">
                {t('使用名額', 'Device slot', '接続先')}
                <select className="field" value={id} onChange={(e) => select(e.target.value)}>
                  <option value="">{t('新增螢幕', 'New screen', '新規')}</option>
                  {devices
                    .filter((d) => d.type === 'display')
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {t('替換', 'Replace', '交換')} · {d.name}
                      </option>
                    ))}
                </select>
              </label>
              {starting && (
                <p className="bad">
                  {t(
                    '名額已滿，請選擇要替換的螢幕。',
                    'Choose a display to replace.',
                    '交換する画面を選んでください。',
                  )}
                </p>
              )}
              {!available && (
                <p className="bad">
                  {!demo
                    ? t('等待審核', 'Pending approval', '承認待ち')
                    : t(
                        '審核通過後，請先啟用試用或訂閱。',
                        'Activate a trial or subscription first.',
                        '審査後に契約してください。',
                      )}
                </p>
              )}
            </>
          )}
          {old && (
            <p className="warning">
              {old.name}　{t('將解除綁定', 'will be disconnected', 'の接続を解除します')}
            </p>
          )}
          {error && (
            <p className="bad" role="alert">
              {error}
            </p>
          )}
          <button
            className={'btn full ' + (remove ? 'danger' : 'primary')}
            disabled={busy || (!remove && (!name.trim() || code.length !== 12 || starting || !available))}
            onClick={apply}
          >
            {remove
              ? t('確認移除', 'Disconnect', '削除')
              : old
                ? t('確認換機', 'Replace', '交換を確認')
                : t('確認連接', 'Confirm connection', '接続する')}
          </button>
        </Dialog>
      )}
    </>
  )
}
export function Settings({ c, signOut, reset }: { c: Context; signOut: () => void; reset: () => void }) {
  const [ask, setAsk] = useState(false),
    { t, store, go } = c
  return (
    <>
      <div className="page-heading">
        <h1>{t('帳號與設定', 'Settings', '設定')}</h1>
      </div>
      <div className="workspace">
        <div className="panel info-card">
          <div className="flex" style={{ paddingBottom: 25 }}>
            <div className="avatar">{store.company[0]}</div>
            <div>
              <h2 style={{ margin: 0 }}>{store.company}</h2>
              <p className="muted">
                {store.contact} · {store.email}
              </p>
            </div>
          </div>
          <button className="device-link" onClick={() => go('devices')}>
            <MonitorSmartphone size={18} />
            <span>{t('裝置管理', 'Devices', '端末管理')}</span>
            <ChevronRight size={16} />
          </button>
          {c.demo && (
            <button className="device-link" onClick={() => go('billing')}>
              <WalletCards size={18} />
              <span>{t('訂閱與付款', 'Subscription', '契約と支払い')}</span>
              <ChevronRight size={16} />
            </button>
          )}
          <button className="device-link" onClick={() => go('setup')}>
            <WandSparkles size={18} />
            <span>{t('初始設定精靈', 'Setup guide', '初期設定')}</span>
            <ChevronRight size={16} />
          </button>

          <button className="device-link" onClick={() => go('admin')}>
            <ShieldCheck size={18} />
            <span>{store.hasAdmin ? t('平台管理', 'Platform admin', '管理者') :
              t('平台管理員登入', 'Admin sign in', '管理者ログイン')}</span>
            <ChevronRight size={16} />
          </button>
          <button className="device-link" onClick={signOut}>
            <LogOut size={18} />
            <span>{t('登出', 'Sign out', 'ログアウト')}</span>
          </button>
        </div>
        <section className="panel info-card">
          <h2>{t('關於本版本', 'About', 'このバージョンについて')}</h2>
          <p className="muted">
            {c.demo
              ? t(
                  '測試資料僅存此瀏覽器，請勿用於交易。',
                  'Offline sandbox. Sample data is saved in this browser only.',
                  'サンプルデータはこのブラウザ内に保存されます。',
                )
              : t(
                  '看板設定會自動同步到已連接的螢幕。',
                  'Board changes sync to connected screens.',
                  '変更は接続した画面に自動で反映されます。',
                )}
          </p>
          {c.demo && (
            <button className="btn" style={{ marginTop: 18 }} onClick={() => setAsk(true)}>
              <RotateCcw size={15} />
              {t('重設示範資料', 'Reset demo', 'デモをリセット')}
            </button>
          )}
        </section>
      </div>
      {ask && (
        <Dialog
          title={t('清除本機的示範變更？', 'Reset all demo changes?', 'デモを初期化しますか？')}
          close={() => setAsk(false)}
        >
          <button className="btn danger full" onClick={reset}>
            {t('重設', 'Reset', 'リセット')}
          </button>
        </Dialog>
      )}
    </>
  )
}
