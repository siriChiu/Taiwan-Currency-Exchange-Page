# 商家試用版伺服器

適合先在隔離的 Supabase 與 Cloudflare 測試專案驗收。此版本支援已驗證信箱的註冊、審核、七天免綁卡試用、同時登入上限、授權行情、發布、跨機 QR 配對及遠端換機。金流、優惠碼、正式訂閱權益與通知尚未接入這個 Worker。請勿拿展示版的訂閱紀錄授權正式商家。

## 環境準備

1. 建立獨立的 Supabase 測試專案，啟用 Email 登入、信箱確認及管理員 TOTP。在 SQL Editor 依序各執行一次 `supabase/migrations/202612220001_currency.sql` 及 `supabase/migrations/202612220002_emblem.sql`。已套用第一份的測試環境只需執行第二份。先升級資料庫，再更新 Worker 與前端。只對 Data API 暴露預設的 public schema，不要新增 cw。所有業務表均啟用 RLS，未授予瀏覽器角色讀寫權。僅 service_role 可執行指定的 RPC。
2. 為審核人員另建已驗證、未登記商家的 Supabase Auth 帳號。從 Auth 主控台複製 UUID，在受控 SQL 工作階段執行下列操作，將示例識別字換成該帳號 UUID。管理頁需要這份名單和 MFA 的 aal2。移除權限時刪除對應的名單列。
3. 設定商家網址及允許的登入回跳網址。本機以 Wrangler 預設的 http://localhost:8787 測試，預計正式網域為 https://currency.corewise.me 。本專案未修改 DNS。
4. 將前端變數填入本機、未納入版本控制的 `.env.local`，後端變數填入 `.dev.vars`。正式環境使用 Workers Secrets 管理私密金鑰。建置結果會含所有 VITE_ 變數，僅能放可公開資料。切換環境需重新建置。

```sql
insert into cw.platform_admins(uid) values ('<已驗證的管理者 UUID>');
```

| 位置 | 變數 | 設定 |
|---|---|---|
| Vite | VITE_MODE | live |
| Vite | VITE_SUPABASE_URL、VITE_SUPABASE_ANON_KEY | 專案 HTTPS URL 與瀏覽器公開金鑰 |
| Worker | SUPABASE_URL、SUPABASE_ANON_KEY | 與前端同一專案與公開金鑰 |
| Worker | SUPABASE_SERVICE_ROLE_KEY | 只給伺服器的 service_role 或 sb_secret_ 金鑰 |
| Worker | RATES_URL、RATES_TOKEN | 經授權行情轉接器 HTTPS 端點與可選 Bearer 密鑰 |

```sh
npm ci
npm run build
npm run check:worker
npm run worker:dev -- --test-scheduled
```

用本機測試路由手動觸發第一次排程。若無授權的來源，API 仍可測試商家與審核流程，報價與發布會停用。

```sh
curl 'http://localhost:8787/__scheduled?cron=0+*+*+*+*'
```

## 行情轉接契約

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

須提供全部 19 種幣別。明確無價用 null，正值使用十進位字串，整數及小數各最多八位。缺欄、全無價、時間倒退或過期會拒絕整批。每小時僅首筆合格批次生效，重送不覆寫。距最後核實滿兩小時後，回應標示 X-Source-Fresh 為 0、清空基準並阻擋發布。單一幣別缺價或自動換價後報價無效時，前端共用的 quote 函式讓該列停報。仍須由營運端建置來源異常告警、匯率跳動檢核及失敗重試。

## API 及併發行為

除配對起始與播放查詢外，同源請求須附 Supabase Bearer 與瀏覽器持久化 UUID 的 X-Device-Id。已登入的瀏覽器固定列為 manage。只有完成配對的播放端列為 display。Worker 先經 Auth 服務核對 token，再由交易驗證 auth.sessions、已驗證信箱、管理員名單及租約。所有錯誤均為 JSON 的 error 代碼。回應禁止快取。

| 方法與路徑 | 內容 | 成功回應 |
|---|---|---|
| POST /api/register | company、contact、email。限本人信箱，重送不改公司 | Store |
| GET /api/me | 登入時與每次同步讀取 | Store、X-Source-Fresh |
| POST /api/trial/start | 核准後首次啟用，重送不展延 | Store |
| PUT /api/publication | pub、expectedId。忽略用戶端的基準、時間與新版本編號 | Store |
| POST /api/logout | 在 Auth 登出前釋放當前租約 | ok |
| GET /api/admin/companies | 限獨立管理帳號及 MFA | Store[]，隱去行情與歷史 |
| PATCH /api/admin/companies/:email | 以 URL 編碼信箱指定公司，可分別更新 approved、limit、emblemAllowed | Store |

商家行鎖保障試用不重複、名額分配及版本檢查。預設上限五台，可調 1 至 100 台。每個管理工作階段綁定一個裝置 UUID，45 秒未更新會釋放名額。相同瀏覽器多個分頁共享一個名額。播放端另以持久綁定計數，離線時仍保有位置以便重開機恢復。至少保留一席管理用，五席最多可綁四台播放端。若需下調至小於或等於已綁播放台數，請先解除部分綁定。其餘名額保留最近連線的管理工作階段。

新批次在商家下一次讀取時帶入現行規則並提升版號。手動發布會從同一批基準重算並驗證正值，儲存最近 20 次手動發布前的內容。收到 409 conflict 須重新載入版本並核對差價。看板實際同步延遲取決於輪詢及網路。此版未接入 Durable Objects 或每台設備顯示回報。

## 看板外觀與行徽

發布時可使用 `look.showTitle` 與 `look.showTime` 隱藏店名或更新時間，兩者預設均為 true。`look.background` 支援 theme（預設）、solid 和 none。選填的 `look.color` 須為六位十六進位色碼，例如 `#165A45`。

1. 公司層級的 `emblemAllowed` 預設為 false。管理員在「商家管理」的裝置上限旁勾選「允許使用臺灣銀行行徽」。沒有圖檔的環境仍可先設定。註冊與商家發布無法自行開放。
2. 平台確認使用授權後再將正方形 PNG 放在 `public/bank-emblem.png`，設定 `VITE_BANK_EMBLEM=approved`、`BANK_EMBLEM=approved` 並重建。行徽為公開靜態資源，授權控制其在看板中的顯示。載入失敗時不顯示行徽。dev 管理員上傳的測試圖檔僅存於本機，不會進入連線版。
3. 公司與平台皆開放，商家才可勾選 `look.bankEmblem` 發布。Worker 驗證平台設定，資料庫以商家行鎖檢查兩項權限，未授權回應 403 emblem_disabled。商家與配對螢幕回應均套用兩項權限，播放端不會取得管理權限欄位。
4. 升級會移除原有行徽選取狀態，保留其他看板及帳號設定。撤銷公司行徽授權會一併清除當前及歷史版本選取狀態，提升版本號使尚未送出的舊編輯失效。螢幕在下次同步後移除行徽。重新開放時，商家須再次勾選。僅停用平台開關會暫時隱藏行徽，保留公司的授權和選擇。

## 跨裝置播放

所有配對路由採同源 POST、JSON body、no-store。公開路由不需登入。資料庫只儲存配對碼與播放金鑰各自的 SHA-256 摘要。請勿將金鑰、完整邀請網址或任何登入權杖寫入日誌。

| 路徑 | 權限與輸入 | 回應 |
|---|---|---|
| /api/pair/start | 公開，空物件 | code、secret、expiresAt。有效期五分鐘，時間為 Unix 毫秒 |
| /api/pair/view | 公開，secret | status 為 pending、ready 或 stopped。僅 ready 包含 pub 及 deviceId |
| /api/pair/claim | 已驗證商家，code、name、可選的 replaceId | 成功回傳 ok。店家須已核准且在有效試用期，名稱 1 至 40 字 |
| /api/pair/revoke | 已驗證商家，id 為已綁定播放端 UUID | 成功回傳 ok。試用到期仍可撤銷 |

1. 在專用瀏覽器開啟 /screen。起始請求產生 12 位一次性英數碼及獨立 256 位播放金鑰。QR 僅帶入 /pair# 加英數碼。播放金鑰由原螢幕保管，僅以 POST body 傳送。
2. 掃碼後，由店主核對代碼、輸入螢幕名稱並確認。額滿時用 replaceId 指定欲換掉的螢幕。同一交易會鎖定公司、驗證未過期挑戰、解除舊綁定並銷毀一次性碼。輸入錯誤或綁定失敗時舊機仍可用。電視直接登入時僅建立暫時 Auth 工作階段，認領不另加管理租約，結束後應立即登出。
3. 每次查詢播放狀態時，後端重新檢查綁定、審核、試用和行情。未完成配對回 pending。尚未首次發布、暫停授權或行情過舊回 stopped。ready 只傳公開版型與已啟用幣別，base 是計算後的店價、deduction 固定為 0，停報幣別的 base 留空。未附原始銀行基準、公司聯絡資料、裝置清單、差價及訂閱內容。
4. 撤銷或換機後舊機下一次查詢會收到 410 expired，須清除本機金鑰。待認領代碼逾時、重複認領及不存在的綁定也回 410。格式不符的金鑰回 401，名額不足回 409 device_limit。網路中斷時前端依最後確認時間最多保留 45 秒。失去連線的螢幕無法立即收到撤銷訊號。

wrangler.jsonc 使用兩個 Rate Limit binding。建立挑戰依連線 IP、認領依商家帳號分開計數，各每分鐘 12 次。播放查詢依 IP 每分鐘 3,600 次，供同一網路內多台螢幕共用。超額回 429 rate_limited。部署多個環境前應為各環境分配不同 namespace_id，另於服務端監控失敗量。持有播放金鑰即可讀取對應看板，請使用專用瀏覽器設定檔，勿在該設定檔保留商家登入。金鑰為持有者憑證，若遭複製無法辨別實體機器，應立即撤銷並重新配對。

## 測試與上線前限制

`npm test` 驗證輸入、來源及模擬 Auth 路由。另可在臨時目錄安裝 PGlite，實際跑 SQL 與模擬 Auth 結構，無須連線到 Supabase。

```sh
fixture="$(mktemp -d)"
npm install --prefix "$fixture" @electric-sql/pglite
CW_PGLITE="$fixture/node_modules/@electric-sql/pglite/dist/index.js" node --import tsx --test tests/edge*.test.ts
```

PGlite 使用單一資料庫連線，並未模擬多連線鎖競爭。正式開放前須以測試專案驗證並發、GoTrue 登出、MFA、來源授權、配額、流量限制與日誌。測試涵蓋單次認領、超額、換機成功與失敗、撤銷、停報與資料最小化。尚未在真實電視與手機間驗證。管理端輪詢會查 Auth 和 Postgres、回傳完整可用歷史與圖檔，規模化前須量測流量並將圖檔與歷史分離、加入分頁與版本差異同步。

## 連線版補充

- 商家註冊與找回密碼採一次性 Email 驗證碼。Supabase Auth 的 Confirm signup 和 Magic Link 信件模板需含 `{{ .Token }}`。管理員須先在受控環境完成 TOTP 註冊並加入平台名單。此版沒有管理員自助註冊。
- 連線版顧客電視固定使用 `/screen`，專用瀏覽器不得預留管理員或商家工作階段。`/display` 供已登入商家自行預覽，保留管理權限。直接輸入帳密認領螢幕時以記憶體內短暫工作階段登入，成功取得獨立播放資格後登出。請關閉電視瀏覽器的密碼儲存。
- `public/_headers` 預設僅允許同源和 Supabase 預設網域連線。若使用自訂 Auth 網域應同步調整 connect-src。示範檔不可當作正式 Worker 前端。
