import flagtw from 'flag-icons/flags/1x1/tw.svg?inline'
import { countries } from './rates'
import flagus from 'flag-icons/flags/1x1/us.svg?inline'
import flagjp from 'flag-icons/flags/1x1/jp.svg?inline'
import flageu from 'flag-icons/flags/1x1/eu.svg?inline'
import flaghk from 'flag-icons/flags/1x1/hk.svg?inline'
import flagcn from 'flag-icons/flags/1x1/cn.svg?inline'
import flaggb from 'flag-icons/flags/1x1/gb.svg?inline'
import flagkr from 'flag-icons/flags/1x1/kr.svg?inline'
import flagau from 'flag-icons/flags/1x1/au.svg?inline'
import flagca from 'flag-icons/flags/1x1/ca.svg?inline'
import flagsg from 'flag-icons/flags/1x1/sg.svg?inline'
import flagvn from 'flag-icons/flags/1x1/vn.svg?inline'
import flagth from 'flag-icons/flags/1x1/th.svg?inline'
import flagmy from 'flag-icons/flags/1x1/my.svg?inline'
import flagch from 'flag-icons/flags/1x1/ch.svg?inline'
import flagnz from 'flag-icons/flags/1x1/nz.svg?inline'
import flagph from 'flag-icons/flags/1x1/ph.svg?inline'
import flagid from 'flag-icons/flags/1x1/id.svg?inline'
import flagza from 'flag-icons/flags/1x1/za.svg?inline'
import flagse from 'flag-icons/flags/1x1/se.svg?inline'
const paths: Record<string, string> = {
  us: flagus,
  jp: flagjp,
  eu: flageu,
  hk: flaghk,
  cn: flagcn,
  gb: flaggb,
  kr: flagkr,
  au: flagau,
  ca: flagca,
  sg: flagsg,
  vn: flagvn,
  th: flagth,
  my: flagmy,
  ch: flagch,
  nz: flagnz,
  ph: flagph,
  id: flagid,
  za: flagza,
  se: flagse,
}
export function Flag({ code, size = 34 }: { code: string; size?: number }) {
  const path = code === 'TWD' ? flagtw : paths[countries[code]]
  return path ? (
    <span
      aria-hidden="true"
      className="currency-flag"
      style={{
        display: 'inline-flex',
        width: size,
        height: size,
        borderRadius: '50%',
        overflow: 'hidden',
        flexShrink: 0,
        boxShadow: 'inset 0 0 0 1px #15202b17',
        backgroundImage: 'url("' + path + '")',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    />
  ) : (
    <span>{code}</span>
  )
}
