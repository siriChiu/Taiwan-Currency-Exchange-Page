// Run from currency/ with only the Supabase project URL and publishable key.
// An existing secret file is never overwritten. Its contents are not logged.
import { createHash, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
const { SUPABASE_URL, SUPABASE_ANON_KEY } = process.env
if (
  !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(SUPABASE_URL ?? '') ||
  !/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(SUPABASE_ANON_KEY ?? '')
) {
  throw Error('Set SUPABASE_URL and the sb_publishable_ project key in SUPABASE_ANON_KEY.')
}
const CW_RPC_KEY = randomBytes(32).toString('hex')
const values = { SUPABASE_URL, SUPABASE_ANON_KEY, CW_RPC_KEY }
writeFileSync('.dev.vars.live.json', JSON.stringify(values) + '\n', { mode: 0o600, flag: 'wx' })
const digest = createHash('sha256').update(CW_RPC_KEY).digest('hex')
console.log(
  "insert into cw.worker_keys(digest) values (decode('" + digest + "','hex')) on conflict do nothing;",
)
