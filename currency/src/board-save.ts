import type { BoardPatch, Publication, Store } from './types'
import { units } from './rates'

// Use a whole immutable snapshot for each save. Only the service can advance
// the base revision in live mode. Never queue a superseded edit after conflict.
export function nextBoard(store: Store, patch: BoardPatch, at = Date.now()): Publication | null {
  const look = { ...store.pub.look, ...patch.look }
  look.shop = look.shop.trim()
  if (!look.shop || look.shop.length > 80) return null
  if (!store.emblemAllowed) look.bankEmblem = false
  const rates = patch.rates ?? store.pub.rates
  if (
    !rates.some((r) => r.enabled) ||
    rates.some(
      (r) => units(r.deduction) < 0n || (r.mode === 'percent' && units(r.deduction) >= 10000000000n),
    )
  )
    return null
  return { ...store.pub, id: store.pub.id + 1, at, look, rates }
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed'
type Send = (pub: Publication, expectedId: number, appearanceOnly: boolean) => Promise<Store>
export class BoardWrites {
  private job?: { pub: Publication; appearanceOnly: boolean }
  private inFlight = false
  private timeout?: ReturnType<typeof setTimeout>
  private expected = 0
  private epoch = 0
  constructor(
    private send: Send,
    private success: (state: Store, remaining?: Publication) => void,
    private reject: () => void,
    private delay = 180,
  ) {}
  get pending() {
    return this.inFlight || !!this.job
  }
  offer(pub: Publication, expected: number, appearanceOnly = false) {
    if (!this.pending) this.expected = expected
    this.job = { pub, appearanceOnly: appearanceOnly && (this.job?.appearanceOnly ?? true) }
    clearTimeout(this.timeout)
    this.timeout = setTimeout(() => void this.flush(), this.delay)
  }
  cancel() {
    this.epoch++
    this.inFlight = false
    this.job = undefined
    clearTimeout(this.timeout)
  }
  private queuedPublication() { return this.job?.pub }
  async flush() {
    if (!this.job || this.inFlight) return
    const { pub, appearanceOnly } = this.job,
      epoch = this.epoch
    this.job = undefined
    clearTimeout(this.timeout)
    this.inFlight = true
    try {
      const state = await this.send(pub, this.expected, appearanceOnly)
      if (epoch !== this.epoch) return
      this.expected = state.pub.id
      this.inFlight = false
      this.success(state, this.queuedPublication())
      if (this.job) await this.flush()
    } catch {
      if (epoch !== this.epoch) return
      this.cancel()
      this.reject()
    }
  }
}
