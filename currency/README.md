# Corewise Currency · 1.0.0-dev.1

這是為銀樓、珠寶店及外幣收兌商開發的店內收購價看板。管理端設定固定扣減或百分比，店內螢幕只顯示每單位外幣可換得的新臺幣。本專案不受理兌換委託、保存顧客資料或執行交易。

依 [原專案 subscribe_version 分支 958852a](https://github.com/siriChiu/Taiwan-Currency-Exchange-Page/tree/958852a005000e76f9a583ecacb725fa50684b48) 的方向與 v1.0 規格重寫。採 React、Vite、TypeScript、Cloudflare Workers、Supabase Auth 與 PostgreSQL。可在獨立測試環境建立試用商家。正式收款、正式行情與網域尚未啟用。

## 快速體驗

本機執行 `npm ci` 與 `npm run dev`。若需要獨立檔案，執行 `npm run offline` 後用 Chrome 或 Edge 開啟 `offline/index.html`。請使用一般瀏覽器視窗並允許本機儲存。行動裝置的檔案預覽器可能無法執行 JavaScript，請改以瀏覽器開啟開發伺服器的網址。示範中請使用虛構公司與信箱。

1. 開啟後先看店內看板。點一下畫面或按 Esc 進入設定，調整完按「顯示看板」返回。首次使用可開啟「初始設定精靈」，最後按「完成」開啟看板。手機從底部「更多」進入裝置管理、訂閱與付款及初始設定精靈。
2. 在「匯率設定」按 ＋ 提高店價，按 − 降低店價。點美元，輸入本店收購價 30.80，再切到百分比，差價會換算為 3.75%。有效變更會自動儲存並套用到同一公司的看板。
3. 在匯率頁上方選「更多 → 模擬下次更新」，核對後按「模擬更新」。美元基準由 32.00 變成 32.50 時，扣 3.75% 的店價為 31.28，固定扣 1.20 則為 31.30。再次模擬即可切回。
4. 在「看板外觀」切換四種排版，試用原版、純色或透明背景，分別開關標題、更新時間和國旗。用橫直預覽檢查看板讀距。外觀也會自動儲存。
5. 「裝置管理 → 體驗配對流程」可在本機模擬認領、換機及重開恢復。跨裝置 QR 配對需使用連線版。
6. 「訂閱與付款」選月繳，套用 `DEMO100`。模擬綁定及首扣後會得到 NT$499 實付紀錄，可接著預覽年繳折抵或取消續訂。示範版不收集卡號。
7. 開啟 `/admin`，按「進入示範後台」，可測試公司審核、裝置上限、行徽授權、調價與優惠碼。營運分析使用獨立示範帳本。登出後重新註冊會替換目前示範公司，可在帳號設定中重設示範資料。

## dev 測試站

開發分支為 `dev`，保留上一代專案在父目錄。測試站為獨立的 Cloudflare Worker，採私人存取，沒有掛接正式網域、排程、金鑰或資料庫。站內操作只保存在目前瀏覽器。請用同一瀏覽器的兩個分頁開啟 `/app` 與 `/display` 測試自動同步。測試站沒有真實登入、每小時行情、跨裝置配對、預載行徽或金流。請勿輸入真實資料或依示範報價交易。管理中心用 `/admin`，設定精靈用 `/setup`。

在本目錄執行 `npm run check:dev` 會檢查測試網域、建置示範版、測試 13 個路徑及拒絕 API 寫入，並以 `wrangler.dev.jsonc` 預演獨立 Worker 封裝。產物位於 `dev-dist/index.js`。原有私人預覽站採單次發布，GitHub push 不會更新該站。

### Cloudflare 測試網域

`currency-dev.corewise.me` 是測試目標。設定檔本身不代表已部署。正式服務保留 `currency.corewise.me`。切換網域後，瀏覽器會有獨立的測試資料。

1. 確認 Cloudflare 的 `corewise.me` 已啟用，檢查測試主機名稱的 DNS、Worker 網域與路由。如已有其他服務，先停止並查明用途。請勿改根網域、郵件或正式站紀錄。
2. 先在 Cloudflare Access 保護整個測試主機名稱，限制為站主帳號。不要將政策套到整個帳號。測試版的管理入口僅供模擬操作。
3. 在 Workers Builds 選取此存放庫，Worker 名稱填 `corewise-currency-dev`，分支填 `dev`，根目錄填 `currency`，建置指令填 `npm test`，部署指令填 `npm run deploy:dev`。關閉其他分支建置。使用 Node.js 24，保留自動安裝依賴。部署指令會重新建置並指定測試設定檔，請勿使用預設的 `wrangler deploy`。
4. 也可在已授權的開發機執行 `npm ci`、`npm run check:dev`、`npm run deploy:dev`。Cloudflare Custom Domain 會建立測試主機的 DNS 與憑證。不要另加指向舊私人預覽站的 CNAME。
5. 驗收時先用登出狀態確認 Access 阻擋匿名訪問。登入後確認首頁看板、調價、自動儲存及 `/admin`，並確認 `/api/me` 回傳 404。若需回復，先停用測試自動建置，再回復該 Worker 版本或移除測試網域，最後才移除其 Access 規則。

## 開發環境

建議使用 Node.js 24 與 npm，在含有本文件和 `package.json` 的 `currency/` 目錄執行。

```sh
npm ci
npm run dev
```

開啟終端列出的本機網址。預設為示範模式。連線測試請依 [測試環境說明](docs/edge.md) 設定獨立的 Supabase 專案、金鑰與行情來源，依序套用資料庫遷移、建置前端後以 Wrangler 啟動。已有第一份遷移的環境只需補上 `202612220002_emblem.sql`。連線版的前端和 API 必須同源。請勿把 service_role、金流密鑰或來源憑證填入 VITE_ 變數。

| 指令 | 用途 |
|---|---|
| npm run build | TypeScript 嚴格檢查及 Vite 建置到 dist |
| npm run offline | 產生自含式 offline/index.html，強制採示範設定 |
| npm test | 驗證報價、折抵、優惠碼、管理、服務邊界及 PayPal 模組 |
| npm run check:worker | Wrangler 打包預演，沒有部署動作 |
| npx playwright install chromium | 首次在開發機安裝測試瀏覽器 |
| npm run test:ui | 離線操作、看板尺寸組合、模擬手機與電視配對 |
| npm run verify | 串連建置、單元測試、Worker 預演及 UI 測試 |

若已有 Chromium，可指定 `PLAYWRIGHT_BROWSER` 為瀏覽器執行檔路徑。PGlite 的整合測試依 [環境說明](docs/edge.md) 設定 `CW_PGLITE`，未設定時會跳過該項。過往執行結果見 [歷次驗收紀錄](docs/verification.md)。

## 交付界線

| 功能 | 離線檔與 dev 測試站 | 連線版程式 |
|---|---|---|
| 註冊、審核、名額 | 模擬 | Supabase Auth、商家審核、管理員 MFA、七天免綁卡試用 |
| 行情、調價及還原 | 示範資料、手動模擬整點更新 | 整點讀取設定的 JSON 來源，版本檢查、規則保存、逾時停報 |
| 管理與電視 | 同瀏覽器分頁、配對示範 | 唯讀螢幕、掃碼、直接登入認領、替換及撤銷 |
| 訂閱、優惠碼、售價及營運分析 | 互動模擬 | 正式結帳停用，連線管理頁可審核公司、調整名額及授予行徽權限 |
| 臺灣銀行行徽 | 可預先授權，可上傳測試圖檔 | 須有平台授權圖檔、公司權限及商家勾選。撤銷會清除現行與歷史選取狀態 |
| PayPal | 不外連 | 另附獨立 Sandbox 轉接器與模擬測試，未掛入金流路由 |
| 通知 | 頁內狀態 | 尚未接訂閱信件、營運告警或對帳排程 |

請先閱讀 [介面與驗收](docs/ui-ux.md)、[服務與權限](docs/edge.md) 和 [PayPal 接入說明](docs/paypal.md)。第三方套件授權見 public/THIRD_PARTY_NOTICES.txt。專案不附臺灣銀行標誌、正式行情資料或任何密鑰。
