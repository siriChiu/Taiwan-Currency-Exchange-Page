export type Lang = 'zh' | 'en' | 'ja'
export type AdminRole = 'super_admin' | 'admin' | 'viewer'
export type AdminPermission = { role: AdminRole; email: string; hasMerchant?: boolean; hasMerchantInvite?: boolean }
export type AdminMember = AdminPermission & { status: 'active' | 'pending'; self: boolean }
export type Text = (zh: string, en: string, ja: string) => string
export type Rate = {
  code: string
  base: string
  mode: 'fixed' | 'percent'
  deduction: string
  precision: number
  enabled: boolean
  paused: boolean
}
export type Look = {
  shop: string
  theme: 'jade' | 'classic' | 'grid' | 'focus'
  lang: Lang
  flags: boolean
  bankEmblem?: boolean
  showTitle?: boolean
  showTime?: boolean
  showCredit?: boolean
  background?: 'theme' | 'solid' | 'none'
  color?: string
  logo: string
  dark: boolean
  size: number
}
export type Publication = { id: number; at: number; rates: Rate[]; look: Look; bannerVersion?: string }
export type Cycle = 'M1' | 'M3' | 'Y1'
export type Coupon = {
  code: string
  active: boolean
  cycles: Cycle[]
  kind: 'amount' | 'percent'
  value: number
  periods: number
  limit: number
  used: number
  ends: string
}
export type Catalog = { prices: Record<Cycle, number>; coupons: Coupon[] }
export type Plan = {
  status: 'new' | 'trial' | 'scheduled' | 'paid' | 'expired'
  trialStart: number
  cycle: Cycle
  start: number
  end: number
  auto: boolean
  paid: number
  original: number
  coupon?: Coupon
  periodsPaid: number
}
export type Device = { id: string; name: string; type: 'display' | 'manage'; last: number }
export type Store = {
  hasAdmin?: boolean
  accessMode?: 'approval'
  company: string
  contact: string
  email: string
  limit: number
  approved: boolean
  emblemAllowed?: boolean
  demoEmblem?: string
  devices: Device[]
  pub: Publication
  history: Publication[]
  plan: Plan
}
export type Page =
  | 'rates'
  | 'appearance'
  | 'devices'
  | 'billing'
  | 'admin'
  | 'setup'
  | 'display'
  | 'login'
  | 'settings'
  | 'register'
  | 'pair'
export type BoardPatch = { look?: Partial<Look>; rates?: Rate[] }
export type Context = {
  changeBoard: (patch: BoardPatch) => void
  lang: Lang
  t: Text
  store: Store
  save: (patch: Partial<Store>) => void
  catalog: Catalog
  setCatalog: (data: Catalog) => void
  notify: (message: string) => void
  go: (page: Page) => void
  demo: boolean
}
