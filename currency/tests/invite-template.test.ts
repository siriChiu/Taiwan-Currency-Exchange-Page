import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const template = (kind: string, field: string) =>
  execFileSync(process.execPath, ['scripts/admin-invite-template.mjs',kind,field],{encoding:'utf8'})
const split = (text: string) => {
  const match = /^\{\{ if eq \.RedirectTo "https:\/\/currency\.corewise\.me\/admin" \}\}([\s\S]+)\{\{ else \}\}([\s\S]+)\{\{ end \}\}$/.exec(text)
  assert.ok(match)
  return match.slice(1)
}

test('Both first signup and existing-user OTP use branded admin activation with merchant fallback', () => {
  for (const kind of ['confirmation','magic_link']) {
    const signup = kind === 'confirmation'
    const [invite,merchant] = split(template(kind,'body'))
    const [title,original] = split(template(kind,'subject'))
    assert.equal(title, 'Corewise Currency｜管理員邀請')
    assert.equal(original, 'Corewise Currency｜' + (signup ? '註冊驗證碼' : '登入驗證碼'))
    assert.ok(invite.includes('src="https://currency.corewise.me/corewise-mail.png"'))
    assert.ok(invite.includes('href="https://currency.corewise.me/admin?invite=1#token_hash={{ .TokenHash }}"'))
    assert.ok(invite.includes('href="https://currency.corewise.me/admin?invite=1"'))
    assert.equal(invite.split('{{ .Token }}').length,2)
    assert.equal(invite.split('{{ .TokenHash }}').length,2)
    assert.doesNotMatch(invite,/\.ConfirmationURL|\.Email|\.Data|<script|商家帳號/)
    assert.ok(merchant.includes('{{ .Token }}') && merchant.includes('{{ .ConfirmationURL }}'))
    assert.equal(merchant.length,signup ? 1187 : 1177)
    assert.doesNotMatch(merchant,/管理員|token_hash|__[A-Z]+__/)
  }
  const logo=readFileSync('public/corewise-mail.png')
  assert.equal(logo.toString('ascii',1,4), 'PNG')
  assert.equal(logo.readUInt32BE(16),132)
  assert.equal(logo.readUInt32BE(20),132)
})
