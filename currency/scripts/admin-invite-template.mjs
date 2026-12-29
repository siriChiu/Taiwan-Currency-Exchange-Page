// Print one Supabase Dashboard field without reading credentials or sending email.
import { readFileSync } from 'node:fs'

const variants = {
  confirmation: ['註冊驗證碼', '歡迎使用 Corewise Currency', '請驗證你的信箱，以完成商家帳號註冊。', '驗證信箱'],
  magic_link: ['登入驗證碼', '你的登入驗證碼', '請使用以下驗證碼確認身分，繼續登入或設定密碼。', '繼續驗證'],
}
const [name, field] = process.argv.slice(2)
if (!Object.hasOwn(variants, name) || !['subject','body'].includes(field))
  throw Error('Usage: node scripts/admin-invite-template.mjs confirmation|magic_link subject|body')
const [subject, title, prompt, label] = variants[name]
const readTemplate = file => readFileSync(new URL('../supabase/templates/' + file, import.meta.url), 'utf8').trim()
const invite = field === 'body' ? readTemplate('admin-invite.html') : 'Corewise Currency｜管理員邀請'
const original = field === 'body' ? readTemplate('merchant-otp.html')
  .replace('__HEADING__', title).replace('__PROMPT__', prompt).replace('__ACTION__', label) : 'Corewise Currency｜' + subject
// Only template selection depends on the redirect. Privileges come from cw.platform_admin_invites.
process.stdout.write('{{ if eq .RedirectTo "https://currency.corewise.me/admin" }}' + invite + '{{ else }}' + original + '{{ end }}')
