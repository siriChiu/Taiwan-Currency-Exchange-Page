import { useEffect, useRef, type ReactNode, type PointerEvent } from 'react'
import { X } from 'lucide-react'
import type { Store } from './types'
export function Mark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="12" fill="#087966" />
      <g
        transform="rotate(-28 20 20)"
        fill="none"
        stroke="white"
        strokeWidth="3.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M29 13A11 11 0 0 0 9 20h15" />
        <path d="M11 27a11 11 0 0 0 20-7" stroke="#a9f6cf" />
        <path d="m20 15 5 5-5 5" />
      </g>
    </svg>
  )
}
export function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const latest = useRef(close)
  latest.current = close
  // Keep the physical displacement separate from the opening transform. A
  // second touch takes over the current spring without jumping to its target.
  const state = useRef({
    pointer: -1,
    start: 0,
    y: 0,
    v: 0,
    frame: 0,
    hist: [] as [number, number][],
  }).current
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => {
      cancelAnimationFrame(state.frame)
      d.close()
    }
  }, [])
  function down(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return
    cancelAnimationFrame(state.frame)
    state.pointer = e.pointerId
    state.start = e.clientY - state.y
    state.hist = [[e.timeStamp, e.clientY]]
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerId !== state.pointer) return
    const delta = e.clientY - state.start
    state.y = delta >= 0 ? delta : -Math.sqrt(-delta) * 1.8
    state.hist = state.hist.filter(([t]) => e.timeStamp - t < 90)
    state.hist.push([e.timeStamp, e.clientY])
    ref.current!.style.translate = '0 ' + state.y + 'px'
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    if (state.pointer !== e.pointerId) return
    state.pointer = -1
    const [t, y] = state.hist[0]
    state.v = Math.max(-2500, Math.min(2500, (1000 * (e.clientY - y)) / Math.max(e.timeStamp - t, 12)))
    const d = ref.current!
    const dismiss =
      e.type !== 'pointercancel' &&
      state.y > 8 &&
      state.y + state.v * 0.16 > Math.min(d.offsetHeight * 0.35, 145)
    const target = dismiss ? d.offsetHeight + 8 : 0
    let last = performance.now()
    const step = (time: number) => {
      const dt = Math.min(0.032, (time - last) / 1000)
      last = time
      const gap = state.y - target,
        k = 24,
        carry = state.v + k * gap,
        decay = Math.exp(-k * dt)
      state.y = target + (gap + carry * dt) * decay
      state.v = (state.v - k * carry * dt) * decay
      if (
        (Math.abs(state.y - target) < 0.6 && Math.abs(state.v) < 20) ||
        matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        state.y = 0
        state.v = 0
        d.style.translate = ''
        if (dismiss) latest.current()
        return
      }
      d.style.translate = '0 ' + state.y + 'px'
      state.frame = requestAnimationFrame(step)
    }
    state.frame = requestAnimationFrame(step)
  }
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={'dialog' + (wide ? ' wide' : '')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="inner">
        <div
          aria-hidden="true"
          className="sheet-grip"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
        <div className="dialog-bar">
          <h2>{title}</h2>
          <button className="icon-btn mild" aria-label="Close" onClick={close}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function dateTime(ts: number, short = false) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei',
    ...(short ? {} : { month: '2-digit', day: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
    second: short ? undefined : '2-digit',
    hourCycle: 'h23',
  }).format(ts)
}
export function access(end: number, status: string, approved: boolean, now = Date.now()) {
  return approved && status !== 'new' && status !== 'expired' && end > now
}

export function boardAccess(store: Store, demo: boolean, now = Date.now()) {
  return demo
    ? access(store.plan.end, store.plan.status, store.approved, now)
    : store.accessMode === 'approval' && store.approved === true
}
