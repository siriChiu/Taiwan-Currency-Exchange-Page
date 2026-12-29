# Corewise Currency 連線環境

`corewise-currency` 和 `currency.corewise.me` 為連線版目標，`corewise-currency-dev` 和 `currency-dev.corewise.me` 繼續提供公開示範。兩者的 Worker、金鑰、儲存和排程分開。僅連線版採以下審核流程。程式與設定檔本身不代表線上服務已開通。

## 開通流程

1. 建立專用的 Supabase 專案。啟用 Email 註冊、強制信箱確認及管理員 TOTP。Site URL 設為連線站的 HTTPS 網址，Redirect URLs 明列該站的 `/signup`、`/login` 和 `/admin`。驗證信可包含 `{{ .Token }}` 或預設驗證連結。PKCE 驗證連結須在申請時的同一瀏覽器開啟。Supabase 預設寄信服務僅提供團隊成員測試，開放其他店家前請設定 [自訂 SMTP](https://supabase.com/docs/guides/auth/auth-smtp)，實測外部信箱註冊和重設密碼。
2. 確認目標專案及既有遷移。依序執行 `supabase/migrations/` 中尚未套用的檔案。只對 Data API 暴露 public，勿加入 cw。依檔名排序套用所有遷移（包含 `20261229075438_dual_role_accounts.sql`）。審核制遷移解除所有已核准商家的試用期限與訂閱條件，保留舊紀錄。正式更新前請先確認目標，勿套用到其他既有付費服務。
3. 僅初始化時由操作人員將首位超級管理員信箱加入下方一次性邀請名單。之後可在平台管理中心邀請管理員。同一個已驗證帳號可同時具有商家與平台管理員身分。在 `/admin` 選「首次設定／忘記密碼」，完成信箱驗證、設定密碼及掃碼加入 TOTP。只有信箱確認後且符合未使用邀請的 Auth 帳號能入管理員名單。邀請使用後不會自動再次加入，須由超級管理員重新發出邀請。通過雙重驗證前無法以管理員身分取得公司清單或更新行情。
4. 在受控工作環境以環境變數設定 `SUPABASE_URL` 與該專案的 `SUPABASE_ANON_KEY`（`sb_publishable_` 開頭）。在 `currency/` 執行 `node scripts/prepare-access.mjs`，只會輸出可登記摘要的 SQL。以專案管理員執行這一行 SQL，再執行 `node scripts/check-access.mjs`。檢查會讀取 Auth 設定，測試單憑公開金鑰必須被拒絕，並確認專用金鑰與管理名單可用。這個步驟不寄送郵件。
5. 上一步的 `.dev.vars.live.json` 是本機機密檔，採限本人讀寫並拒絕覆寫。檔內三項值由部署環境安全注入 Workers Secrets。禁止提交、分享或放入 VITE_ 變數。正式版建置時強制連線模式，前端僅從同源 `/api/config` 讀取專案網址與可公開金鑰。預設只需授予 Worker 呼叫本應用 RPC 的金鑰，不需全專案 service_role。輪替時先新增摘要、更新 Worker、驗證後再撤回舊摘要。
6. 執行 `npm ci`、`npm run check:live` 及 `npm run test:live-ui`。確認 Cloudflare 帳號與同名 Worker、路由、網域沒有衝突。使用經授權的連線環境驗證信件、管理員雙重驗證、行情時效及跨機播放，完成後再開放正式站。不要將正式金鑰或這份設定套用至公開示範站。

```sql
insert into cw.platform_admin_invites(email,role)
values (lower('<首位超級管理員信箱>'),'super_admin')
on conflict do nothing;
```

已從空專案安裝的環境可能以單一初始化遷移建立前四份檔案的最終結構；該環境勿重複執行前四份 SQL。後續以實際 migration history 核對。

## 本機連線測試

在 `.dev.vars` 設定同一測試專案的 SUPABASE_URL、SUPABASE_ANON_KEY 與 CW_RPC_KEY。既有部署也支援只在 Worker 使用 SUPABASE_SERVICE_ROLE_KEY 的模式。僅在本機 Vite 開發時使用 `.env.local` 的 VITE_MODE、VITE_SUPABASE_URL 及 VITE_SUPABASE_ANON_KEY。完整的前後端測試使用下列指令。不要在正式專案試填虛構帳號或匯率。

```sh
npm run build
npm run worker:dev -- --test-scheduled
```

在第二個終端機以本機測試路由手動觸發第一次排程，或登入管理後台使用「立即更新」。

```sh
curl 'http://localhost:8787/__scheduled?cron=*/5+*+*+*+*'
```

## 行情來源

正式預設 `RATES_SOURCE=mirror`，沿用 [Streamlit 原版](https://github.com/siriChiu/Taiwan-Currency-Exchange-Page/blob/subscribe_version/pages/currency_exchange.py#L301-L452) 的 haotool/app@data JSON 來源。同時讀取 jsDelivr 和 GitHub Raw，兩者共用上游。比對 `details[幣別].cash.buy` 和 `sourceQuotes`，採用最新的 `sourcePublishedAt`，保留字串精度。相同掛牌時間報價互相矛盾時，捨棄這組鏡像資料。鏡像無法使用或逾時才直連臺銀。指定 `RATES_SOURCE=bot` 會直接讀取[臺灣銀行牌告匯率](https://rate.bot.com.tw/xrt?Lang=zh-TW)的最新掛牌時間與現金買入欄。時間以臺北時區解析。19 種幣別須完整到齊，無價記為空值。來源回傳驗證頁、誤植欄位、過期或未來時間時，整批拒絕。掛牌超過兩小時會停止報價，即使休市亦同。中斷後不會代填示範價格。後台顯示最後成功批次的掛牌時間與幣別數，可補抓缺失的當期批次。已完成的批次不覆寫。

看板留有「資料來源：臺灣銀行」及店家訂價說明，詳閱[臺銀引用說明](https://www.bot.com.tw/tw/footer/related-links/copyright-notice)。商用及收費前須核對授權範圍，行徽另行處理。若正式來源無法穩定提供資料或需要其他授權來源，將 `RATES_SOURCE` 明確切到 `json` 並設定 RATES_URL 與選用的 RATES_TOKEN。三種模式互斥，公開來源及臺銀直連不傳送供應商金鑰。公開 JSON 必須提供 sourcePublishedAt、fetchedAt、原始現鈔買入字串與一致的 details 鏡像欄位。19 幣資料的歷史觀測獨立存入 cw.rate_observations；過期觀測不會進 cw.batches，不會解除停報，也不會改寫原始掛牌時間。下列為 JSON 來源契約。

Worker 於每個 UTC 整點發起一次 HTTPS GET，不跟隨轉址。供應端須確認該資料可再提供店家使用，且為臺灣銀行每一單位外幣現金買入的新臺幣價格。observedAt 是供應端最近核實價格仍有效的 UTC 時間，不得為已失效舊檔重填時間。以下只示意格式，時間與價格均為假資料。

```json
{
  "bank": "BOT", "base": "TWD", "observedAt": "2026-12-22T08:00:00Z",
  "cashBuy": {
    "USD": "32.00", "JPY": "0.2080", "EUR": null, "HKD": null, "CNY": null,
    "GBP": null, "KRW": null, "AUD": null, "CAD": null, "SGD": null,
    "VND": null, "THB": null, "MYR": null, "CHF": null, "NZD": null,
    "PHP": null, "IDR": null, "ZAR": null, "SEK": null
  }
}
```

須提供全部 19 種幣別。明確無價用 null，正值使用十進位字串，整數及小數各最多八位。缺欄、全無價、時間倒退或過期會拒絕整批。每小時僅首筆合格批次生效，重送不覆寫。距最後核實滿兩小時後，回應標示 X-Source-Fresh 為 0、清空基準並阻擋發布。單一幣別缺價或自動換價後報價無效時，前端共用的 quote 函式讓該列停報。營運端仍須建置來源異常告警及匯率跳動檢核。

正式站使用 `CW_RPC_KEY`。先套用資料庫遷移再部署 Worker。每小時整點抓取，之後每五分鐘檢查當小時是否缺批。缺批時已核准商家的讀取或已配對看板的輪詢也可觸發背景補抓。資料庫以 `cw.feed_recovery` 在所有節點共用五分鐘重試間隔，記錄最近一次嘗試的時段、時間和觸發方式，成功與否以 `cw.batches` 為準。已入庫的時段不再請求上游。來源尚未恢復時不顯示過期數字。平台管理員仍可手動補抓缺少的時段。舊版 service role 模式僅執行整點抓取。

## API 及併發行為

除公開設定、配對起始與播放查詢外，同源請求須附 Supabase Bearer 與瀏覽器持久化 UUID 的 X-Device-Id。已登入的瀏覽器固定列為 manage。只有完成配對的播放端列為 display。Worker 先經 Auth 服務核對 token，再由交易驗證 auth.sessions、已驗證信箱、管理員名單及租約。所有錯誤均為 JSON 的 error 代碼。回應禁止快取。

| 方法與路徑 | 內容 | 成功回應 |
|---|---|---|
| POST /api/register | company、contact、email。限本人信箱，重送不改公司 | Store |
| GET /api/me | 登入時與每次同步讀取 | Store、X-Source-Fresh |
| GET /api/config | 無需登入，只回傳用戶端公開設定 | url、key、accessMode |
| GET /api/admin/access | 已驗證信箱且在管理員名單，可在 MFA 前確認資格 | allowed |
| GET /api/admin/permissions | 僅查已啟用的管理員，不會核銷邀請。完成 MFA 才回傳角色和信箱 | role、email |
| GET /api/admin/feed | 管理員與 MFA | observedAt、fresh、count、current |
| POST /api/admin/feed | 管理員與 MFA，空物件，當期缺批才更新 | 同上 |
| PUT /api/publication | pub、expectedId。忽略用戶端的基準、時間與新版本編號 | Store |
| POST /api/logout | 在 Auth 登出前釋放當前租約 | ok |
| GET /api/admin/companies | 限獨立管理帳號及 MFA | Store[]，隱去行情與歷史 |
| PATCH /api/admin/companies/:email | 以 URL 編碼信箱指定公司，可分別更新 approved、limit、emblemAllowed | Store |

商家行鎖保障名額分配及版本檢查。連線版不提供試用、訂閱、PayPal 或扣款端點。預設上限五台，可調 1 至 100 台。每個管理工作階段綁定一個裝置 UUID，45 秒未更新會釋放名額。相同瀏覽器多個分頁共享一個名額。播放端另以持久綁定計數，離線時仍保有位置以便重開機恢復。至少保留一席管理用，五席最多可綁四台播放端。若需下調至小於或等於已綁播放台數，請先解除部分綁定。其餘名額保留最近連線的管理工作階段。

### 同一個 Email 的兩種身分

兩個後台共用同一個 Supabase Auth 帳號與密碼，以已驗證的 UID 核對獨立資格。請用本人專用信箱及密碼，勿讓多人共用管理員帳密。重設密碼會同時影響兩個入口。移除管理員權限會保留原商家與資料。

- **已有商家**　由超級管理員邀請原信箱。首次啟用時須在受邀後驗證信箱，並於驗證後一小時內認領，單憑既有密碼工作階段無法領取。驗證後沿用原密碼，管理端仍須 TOTP。驗證時間只取自經 Auth 驗證的 JWT。一般登入及角色切換不會自動領取邀請。
- **已有管理員**　在 `/admin` 按「申請商家」，填入公司名稱與聯絡人，交由其他具商家管理權限的管理員審核。另一位管理員已建立預核准邀請時可點「啟用商家」。禁止自行預核准、審核自己或修改自己公司的上限與行徽權限。
- **切換**　在管理中心選「商家後台」，在商家側欄或手機「更多」選「平台管理」。進商家時會重新確認公司與裝置名額。回平台時重新檢查授權，驗證層級不足就要求 TOTP。只有管理員資格的人使用一般登入也可轉至管理中心。
- **裝置**　平台管理中心不佔用商家名額。同一瀏覽器設定檔共用登入狀態與裝置 ID，重新驗證時以新工作階段取代舊租約。不同裝置登入商家依商家上限計數。

新批次在商家下一次讀取時帶入現行規則並提升版號。手動發布會從同一批基準重算並驗證正值，儲存最近 20 次手動發布前的內容。收到 409 conflict 須重新載入版本並核對差價。看板實際同步延遲取決於輪詢及網路。此版未接入 Durable Objects 或每台設備顯示回報。

## 看板外觀與行徽

發布時可使用 `look.showTitle` 與 `look.showTime` 隱藏店名或更新時間，兩者預設均為 true。`look.background` 支援 theme（預設）、solid 和 none。選填的 `look.color` 須為六位十六進位色碼，例如 `#165A45`。

1. 公司層級的 `emblemAllowed` 預設為 false。管理員在「商家管理」的裝置上限旁勾選「允許使用臺灣銀行行徽」。沒有圖檔的環境仍可先設定。註冊與商家發布無法自行開放。
2. 正式站管理員在「平台設定」上傳有使用權的 PNG 或 WebP（2 MB 內），確認後儲存。前端將圖片轉為有尺寸及容量上限的 PNG，資料庫只保存一個當前版本；不需重新部署。版本化圖片是可顯示的靜態資源，商家與配對螢幕只在符合權限時取得版本參照。載入失敗時不顯示。dev 管理員的測試圖檔仍僅存於本機。
3. 公司與平台皆開放，商家才可勾選 `look.bankEmblem`。資料庫檢查平台現有圖片與商家權限，未授權回應 403 emblem_disabled。移除平台 Banner 會清除所有商家現在及歷史的勾選。更換時版本自動同步。播放端不會取得管理權限欄位。
4. `PATCH /api/appearance` 可僅更新外觀，即使行情中斷仍可使用；核准、版本與行徽權限檢查不變。它不能修改匯率規則、填入假行情或令未完成設定的商家開始報價。行情過期時對外仍停止報價。
4. 升級會移除原有行徽選取狀態，保留其他看板及帳號設定。撤銷公司行徽授權會一併清除當前及歷史版本選取狀態，提升版本號使尚未送出的舊編輯失效。螢幕在下次同步後移除行徽。重新開放時，商家須再次勾選。僅停用平台開關會暫時隱藏行徽，保留公司的授權和選擇。

## 跨裝置播放

所有配對路由採同源 POST、JSON body、no-store。公開路由不需登入。資料庫只儲存配對碼與播放金鑰各自的 SHA-256 摘要。請勿將金鑰、完整邀請網址或任何登入權杖寫入日誌。

| 路徑 | 權限與輸入 | 回應 |
|---|---|---|
| /api/pair/start | 公開，空物件 | code、secret、expiresAt。有效期五分鐘，時間為 Unix 毫秒 |
| /api/pair/view | 公開，secret | status 為 pending、ready 或 stopped。僅 ready 包含 pub 及 deviceId |
| /api/pair/claim | 已驗證商家，code、name、可選的 replaceId | 成功回傳 ok。店家須已核准，名稱 1 至 40 字 |
| /api/pair/revoke | 已驗證商家，id 為已綁定播放端 UUID | 成功回傳 ok。暫停使用時仍可撤銷 |

1. 在專用瀏覽器開啟 /screen。起始請求產生 12 位一次性英數碼及獨立 256 位播放金鑰。QR 僅帶入 /pair# 加英數碼。播放金鑰由原螢幕保管，僅以 POST body 傳送。
2. 掃碼後，由店主核對代碼、輸入螢幕名稱並確認。額滿時用 replaceId 指定欲換掉的螢幕。同一交易會鎖定公司、驗證未過期挑戰、解除舊綁定並銷毀一次性碼。輸入錯誤或綁定失敗時舊機仍可用。電視直接登入時僅建立暫時 Auth 工作階段，認領不另加管理租約，結束後應立即登出。
3. 每次查詢播放狀態時，後端重新檢查綁定、審核和行情。未完成配對回 pending。尚未首次發布、暫停授權或行情過舊回 stopped。ready 只傳公開版型與已啟用幣別，base 是計算後的店價、deduction 固定為 0，停報幣別的 base 留空。未附原始銀行基準、公司聯絡資料、裝置清單、差價及訂閱內容。
4. 撤銷或換機後舊機下一次查詢會收到 410 expired，須清除本機金鑰。待認領代碼逾時、重複認領及不存在的綁定也回 410。格式不符的金鑰回 401，名額不足回 409 device_limit。網路中斷時前端依最後確認時間最多保留 45 秒。失去連線的螢幕無法立即收到撤銷訊號。

wrangler.jsonc 使用兩個 Rate Limit binding。建立挑戰依連線 IP、認領依商家帳號分開計數，各每分鐘 12 次。播放查詢依 IP 每分鐘 3,600 次，供同一網路內多台螢幕共用。超額回 429 rate_limited。部署多個環境前應為各環境分配不同 namespace_id，另於服務端監控失敗量。持有播放金鑰即可讀取對應看板，請使用專用瀏覽器設定檔，勿在該設定檔保留商家登入。金鑰為持有者憑證，若遭複製無法辨別實體機器，應立即撤銷並重新配對。

## 測試與上線前限制

`npm test` 內含 PGlite 資料庫整合測試，套用所有 SQL 遷移並以隔離的 Auth 及行情資料驗證權限、核准、排程、同步、撤銷及金鑰輪替。測試不會存取實際 Supabase 或傳送信件。`npm run test:live-ui` 透過 Chromium 驗證連線版畫面，採用模擬 HTTP 回應。

PGlite 使用單一資料庫連線，並未模擬多連線鎖競爭。正式開放前須以測試專案驗證並發、GoTrue 登出、MFA、來源授權、配額、流量限制與日誌。測試涵蓋單次認領、超額、換機成功與失敗、撤銷、停報與資料最小化。尚未在真實電視與手機間驗證。管理端輪詢會查 Auth 和 Postgres、回傳完整可用歷史與圖檔，規模化前須量測流量並將圖檔與歷史分離、加入分頁與版本差異同步。

## 管理員管理

正式站 `/admin` 在雙重驗證後顯示當前角色。現有管理員於遷移時保留完整權限。
- 超級管理員：全部平台功能，以及新增、調整和移除管理員。
- 一般管理員：商家管理、行情更新及 Banner 管理；不可管理其他管理員。
- 唯讀管理員：只可查看商家、行情及 Banner。
- 建立邀請後，Worker 使用現有 Supabase Auth Email OTP 與 SMTP 自動寄送驗證信，不需新增 service role 或寄信金鑰。收件者點信內「開啟管理員邀請」，在頁面確認「接受邀請」才會換取工作階段，新用戶再設定密碼，已有商家的帳號沿用原密碼，兩者皆須完成 TOTP。也可前往 `https://currency.corewise.me/admin?invite=1`，輸入受邀 Email 與 8 位數驗證碼。管理員複製的是備用的輸入頁網址，無法取得收件者的一次性連結。勿先申請另一封信，以免舊碼失效。若未收到，超級管理員可在待啟用項目重新寄送；寄送異常不會撤銷邀請。寄送服務接受不表示郵件必定送達。
- 超級管理員不能在介面修改自己的權限或移除自己。移除只撤銷平台權限，不刪除 Auth 帳號。每次 API 呼叫均依當前資料庫角色判斷權限。管理員邀請、啟用、角色變更、撤銷都寫入受保護的 `cw.admin_audit`。
- `GET /api/admin/permissions` 需 MFA；`GET/POST/PATCH/DELETE /api/admin/members` 及 `POST /api/admin/members/resend` 限超級管理員；只有待啟用邀請可重寄，受寄信速率限制。修改與移除需附目前角色、狀態及 Email，過期編輯會回傳衝突，防止誤覆蓋。

### 正式邀請信範本

Supabase Auth 的 Confirm sign up 與 Magic link or OTP 兩份範本依 `.RedirectTo` 決定版型。第一封供未註冊的信箱使用，第二封涵蓋既有帳號。使用 `node scripts/admin-invite-template.mjs confirmation|magic_link subject|body` 產生相應主旨或內文。兩份皆以管理員專屬範本為條件分支，保留原商家信件。密碼重設另走 Recovery，不套用此條件。以 Supabase 儀表板更新時，先部署前端與 `/corewise-mail.png`，再貼入並確認儲存。

僅 `https://currency.corewise.me/admin` 使用邀請版型。此值僅選擇郵件內容，不代表管理權限。連結憑證置於 URL fragment，啟用頁在讀取公開設定前即移除它，不把它寫入本機儲存或傳給 Worker。由收件者按鈕確認後才發出 Supabase `verifyOtp`。使用已驗證身分再次向 `/api/admin/access` 核對資料庫授權，取消的邀請不會取得權限。不要把真實邀請連結存放在記錄、測試或分析服務中。

## 連線版補充

- 管理員須專人指定，不開放管理員自助註冊。未核准商家僅能等待審核，通過後第一次設定需確認店價。之後修改會自動儲存。
- 連線版顧客電視固定使用 `/screen`，專用瀏覽器不得預留管理員或商家工作階段。`/display` 供已登入商家自行預覽，保留管理權限。直接輸入帳密認領螢幕時以記憶體內短暫工作階段登入，成功取得獨立播放資格後登出。請關閉電視瀏覽器的密碼儲存。
- `public/_headers` 預設僅允許同源和 Supabase 預設網域連線。若使用自訂 Auth 網域應同步調整 connect-src。示範檔不可當作正式 Worker 前端。
