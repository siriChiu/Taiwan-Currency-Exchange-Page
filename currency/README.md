# Corewise Currency · 1.0.0-dev.1

這是為銀樓、珠寶店及外幣收兌商開發的店內收購價看板。管理端設定固定扣減或百分比，店內螢幕只顯示每單位外幣可換得的新臺幣。本專案不受理兌換委託、保存顧客資料或執行交易。

依 [原專案 subscribe_version 分支 958852a](https://github.com/siriChiu/Taiwan-Currency-Exchange-Page/tree/958852a005000e76f9a583ecacb725fa50684b48) 的方向與 v1.0 規格重寫。採 React、Vite、TypeScript、Cloudflare Workers、Supabase Auth 與 PostgreSQL。可在獨立測試環境建立試用商家。正式收款、正式行情與網域尚未啟用。

## 快速體驗

本機執行 `npm ci` 與 `npm run dev`。若需要獨立檔案，執行 `npm run offline` 後用 Chrome 或 Edge 開啟 `offline/index.html`。請使用一般瀏覽器視窗並允許本機儲存。行動裝置的檔案預覽器可能無法執行 JavaScript，請改以瀏覽器開啟開發伺服器的網址。示範中請使用虛構公司與信箱。

1. 在「匯率管理」點美元，輸入本店收購價 30.80。切換到百分比會換算為 3.75%。點「完成」後核對並發布。
2. 按標題下的「模擬下次更新」。臺銀示範基準由 32.00 升至 32.50 時，百分比店價為 31.28。若保留原始固定扣減 1.20，店價為 31.30。再次模擬即可切回。
3. 「看板外觀」可切四種排版、橫直比例、國旗、語言、配色及字級。按「套用至看板」後開啟已發布畫面。可在同一瀏覽器以相同路徑再開一個分頁，測試管理頁發布與播放頁同步。
4. 「裝置管理 → 體驗配對流程」可模擬電視、手機認領、換機及重開恢復。要測試跨實體裝置的 QR，需先建置連線版。
5. 「訂閱與付款」選月繳，套用 `DEMO100`。試用期間執行模擬綁定，再模擬首扣，會得到 NT$499 實付紀錄。接著可預覽年繳折抵或取消續訂。所有動作只寫入本機，不收集卡號。
6. 桌機側欄「平台管理」或手機「更多 → 平台管理員登入」，選「進入示範後台」。可測試核准、調價、優惠碼及篩選分析。營運圖表使用固定示範帳本，與本機測試訂單分開。
7. 登出後可開啟三欄註冊，這會替換目前的示範公司。要回到初始資料，在「帳號設定／更多」選「重設示範資料」。

## dev 測試站

開發分支為 `dev`，保留上一代專案在父目錄。測試站為獨立的 Cloudflare Worker，採私人存取，沒有掛接正式網域、排程、金鑰或資料庫。右上角有「DEV 測試」標示，所有異動只存在當前瀏覽器。請以同一瀏覽器的兩個分頁分別開啟 `/app` 與 `/display` 測試發布。管理中心用 `/admin`，設定精靈用 `/setup`。

在本目錄執行 `npm run check:dev` 會強制建置示範版、測試 13 個路徑及拒絕 API 寫入，並以 `wrangler.dev.jsonc` 預演獨立 Worker 封裝。產物位於 `dev-dist/index.js`。部署採單次發布，GitHub push 不會自動更新託管版本。請勿將測試站綁至正式網址。連線模式另依下方說明設定。

## 開發環境

建議使用 Node.js 24 與 npm，在專案根目錄執行。

```sh
npm ci
npm run dev
```

開啟終端列出的本機網址。預設為示範模式。連線測試請依 [測試環境說明](docs/edge.md) 設定獨立的 Supabase 專案、金鑰與行情來源，執行 migration、建置前端後以 Wrangler 啟動。連線版的前端和 API 必須同源。請勿把 service_role、金流密鑰或來源憑證填入 VITE_ 變數。

| 指令 | 用途 |
|---|---|
| npm run build | TypeScript 嚴格檢查及 Vite 建置到 dist |
| npm run offline | 產生自含式 offline/index.html，強制採示範設定 |
| npm test | 驗證報價、折抵、優惠碼、管理、服務邊界及 PayPal 模組 |
| npm run check:worker | Wrangler 打包預演，沒有部署動作 |
| npx playwright install chromium | 首次在開發機安裝測試瀏覽器 |
| npm run test:ui | 離線操作、看板尺寸組合、模擬手機與電視配對 |
| npm run verify | 串連建置、單元測試、Worker 預演及 UI 測試 |

若已有 Chromium，可指定 `PLAYWRIGHT_BROWSER` 為瀏覽器執行檔路徑。PGlite 的整合測試依 [環境說明](docs/edge.md) 設定 `CW_PGLITE`，未設定時會跳過該項。封裝驗收時有啟用 PGlite。

## 交付界線

| 功能 | 離線檔 | 連線版程式 |
|---|---|---|
| 註冊、審核、名額 | 模擬 | Supabase Auth、商家審核、管理員 MFA、七天免綁卡試用 |
| 行情、調價及還原 | 假資料、模擬一次更新 | 整點讀取設定的 JSON 來源，版本檢查、規則保存、逾時停報 |
| 管理與電視 | 同瀏覽器分頁、配對示範 | 唯讀螢幕、掃碼、直接登入認領、替換及撤銷 |
| 訂閱、優惠碼、售價及營運分析 | 互動模擬 | 正式結帳停用，連線管理頁僅開放審核及名額管理 |
| PayPal | 不外連 | 另附獨立 Sandbox 轉接器與模擬測試，未掛入金流路由 |
| 通知 | 頁內狀態 | 尚未接訂閱信件、營運告警或對帳排程 |

請先閱讀 [介面與驗收](docs/ui-ux.md)、[服務與權限](docs/edge.md) 和 [PayPal 接入說明](docs/paypal.md)。第三方套件授權見 public/THIRD_PARTY_NOTICES.txt。專案不附臺灣銀行標誌、正式行情資料或任何密鑰。
