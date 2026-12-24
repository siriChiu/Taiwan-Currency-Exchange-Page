# Corewise Currency · 1.0.0-dev.1

這是為銀樓、珠寶店及外幣收兌商開發的店內收購價看板。管理端設定固定扣減或百分比，店內螢幕只顯示每單位外幣可換得的新臺幣。本專案不受理兌換委託、保存顧客資料或執行交易。

依 [原專案 subscribe_version 分支 958852a](https://github.com/siriChiu/Taiwan-Currency-Exchange-Page/tree/958852a005000e76f9a583ecacb725fa50684b48) 的方向與 v1.0 規格重寫。採 React、Vite、TypeScript、Cloudflare Workers、Supabase Auth 與 PostgreSQL。連線版採商家審核制。管理員核准後即可設定店價及配對，沒有試用期限、訂閱入口或扣款。已公開的測試站繼續使用示範資料。正式部署與驗證請依 [連線環境說明](docs/edge.md) 執行。

## 快速體驗示範版

本機執行 `npm ci` 與 `npm run dev`。若需要獨立檔案，執行 `npm run offline` 後用 Chrome 或 Edge 開啟 `offline/index.html`。請使用一般瀏覽器視窗並允許本機儲存。行動裝置的檔案預覽器可能無法執行 JavaScript，請改以瀏覽器開啟開發伺服器的網址。示範中請使用虛構公司與信箱。

1. 開啟後先看店內看板。點一下畫面或按 Esc 進入設定，調整完按「顯示看板」返回。首次使用可開啟「初始設定精靈」，最後按「完成」開啟看板。手機從底部「更多」進入裝置管理、訂閱與付款及初始設定精靈。
2. 在「匯率設定」按 ＋ 提高店價，按 − 降低店價。點美元，輸入本店收購價 30.80，再切到百分比，差價會換算為 3.75%。有效變更會自動儲存並套用到同一公司的看板。
3. 在匯率頁上方選「更多 → 模擬下次更新」，核對後按「模擬更新」。美元基準由 32.00 變成 32.50 時，扣 3.75% 的店價為 31.28，固定扣 1.20 則為 31.30。再次模擬即可切回。
4. 在「看板外觀」切換四種排版，試用原版、純色或透明背景，分別開關標題、更新時間和國旗。用橫直預覽檢查看板讀距。外觀也會自動儲存。
5. 「裝置管理 → 體驗配對流程」可在本機模擬認領、換機及重開恢復。跨裝置 QR 配對需使用連線版。
6. 「訂閱與付款」選月繳，套用 `DEMO100`。模擬綁定及首扣後會得到 NT$499 實付紀錄，可接著預覽年繳折抵或取消續訂。示範版不收集卡號。
7. 開啟 `/admin`，按「進入示範後台」，可測試公司審核、裝置上限、行徽授權、調價與優惠碼。營運分析使用獨立示範帳本。登出後重新註冊會替換目前示範公司，可在帳號設定中重設示範資料。

## dev 測試站

[開啟測試看板](https://currency-dev.corewise.me/) · [調整匯率](https://currency-dev.corewise.me/app) · [看板外觀](https://currency-dev.corewise.me/app/appearance) · [管理中心](https://currency-dev.corewise.me/admin) · [初始設定](https://currency-dev.corewise.me/setup)

知道網址的人都可直接開啟，無須登入 Cloudflare。開發分支為 `dev`，上一代專案保留在父目錄。測試站使用獨立的 Cloudflare Worker `corewise-currency-dev`，只提供示範介面，未接正式網域、排程、金鑰或資料庫。頁面已設為 `noindex`，包括管理中心在內的所有示範頁仍可公開瀏覽。請使用虛構資料，勿依示範價格交易。

設定只保存在目前瀏覽器與網域。使用同一瀏覽器的兩個分頁開啟 `/app` 和 `/display` 即可測試同步。手機和電視可各自開啟，兩者不會相互連動。舊預覽站的設定不會轉移。測試站沒有真實帳戶、每小時行情、跨裝置配對、預載行徽或金流。

### Cloudflare 測試網域

`currency-dev.corewise.me` 已以 Custom Domain 綁定測試 Worker。正式服務保留 `currency.corewise.me`。原有私人預覽站採單次發布，GitHub push 不會更新該站。

1. **手動部署**。在已授權的開發機進入 `dev` 分支的 `currency/` 目錄，使用 Node.js 24，依序執行 `npm ci`、`npm test`、`npm run check:dev` 和 `npm run deploy:dev`。檢查指令會核對測試目標、建置示範版、驗證 13 個頁面及 API 寫入限制，再以 `wrangler.dev.jsonc` 預演封裝。產物為 `dev-dist/index.js`。請勿使用預設的 `wrangler deploy`。
2. **GitHub 自動部署尚未連接**。在現有測試 Worker 的 Settings → Builds → Connect 選 GitHub，指定 `siriChiu/Taiwan-Currency-Exchange-Page`，分支 `dev`，根目錄 `currency`，建置指令 `npm test`，部署指令 `npm run deploy:dev`。保留自動安裝依賴，使用 Node.js 24 並關閉其他分支建置。部署指令會重建並指定測試設定檔。
3. **驗收**。以無痕視窗開啟首頁，確認不需登入即可看到完整看板。點看板進設定，調價後返回看板再重新整理，核對價格仍保留。檢查 `/admin` 為示範後台，`/api/me` 回傳 404。
4. **回復**。如已連接自動部署，先暫停測試建置，再回復該 Worker 的版本。僅在需要下線時移除該測試網域。不要另加指向舊預覽站的 CNAME，也不要修改根網域、郵件或正式站紀錄。

## 開發環境

建議使用 Node.js 24 與 npm，在含有本文件和 `package.json` 的 `currency/` 目錄執行。

```sh
npm ci
npm run dev
```

開啟終端列出的本機網址。預設為示範模式。連線測試請依 [測試環境說明](docs/edge.md) 設定獨立的 Supabase 專案、金鑰與行情來源，依序套用資料庫遷移、建置前端後以 Wrangler 啟動。請依檔名順序套用尚未執行的四份遷移。連線版的前端和 API 必須同源。請勿把 service_role、金流密鑰或來源憑證填入 VITE_ 變數。

| 指令 | 用途 |
|---|---|
| npm run build | TypeScript 嚴格檢查與連線版建置到 dist，透過 /api/config 取得公開設定 |
| npm run offline | 產生自含式 offline/index.html，強制採示範設定 |
| npm test | 驗證報價、折抵、優惠碼、管理、服務邊界及 PayPal 模組 |
| npm run check:worker | Wrangler 打包預演，沒有部署動作 |
| npx playwright install chromium | 首次在開發機安裝測試瀏覽器 |
| npm run test:ui | 離線操作、看板尺寸組合、模擬手機與電視配對 |
| npm run test:live-ui | 建置連線版，以模擬服務測試註冊、登入、管理員多因素驗證與調價 |
| npm run check:live | 連線版建置、程式測試與 Worker 封裝預演 |
| npm run verify | 串連建置、單元測試、Worker 預演及 UI 測試 |

若已有 Chromium，可指定 `PLAYWRIGHT_BROWSER` 為瀏覽器執行檔路徑。`npm test` 預設執行 PGlite 的整合測試。過往執行結果見 [驗收紀錄](docs/verification.md)。

## 交付界線

| 功能 | 離線檔與 dev 測試站 | 連線版程式 |
|---|---|---|
| 註冊、審核、名額 | 模擬 | Supabase Auth、商家審核、管理員 MFA、核准後可直接使用 |
| 行情、調價及還原 | 示範資料、手動模擬整點更新 | 整點讀取臺銀現鈔買入或指定 JSON 來源，版本檢查、規則保存、逾時停報 |
| 管理與電視 | 同瀏覽器分頁、配對示範 | 唯讀螢幕、掃碼、直接登入認領、替換及撤銷 |
| 訂閱、優惠碼、售價及營運分析 | 互動模擬 | 無訂閱或試用流程。管理頁提供審核、名額、行徽授權及行情狀態 |
| 臺灣銀行行徽 | 可預先授權，可上傳測試圖檔 | 須有平台授權圖檔、公司權限及商家勾選。撤銷會清除現行與歷史選取狀態 |
| PayPal | 不外連 | 另附獨立 Sandbox 轉接器與模擬測試，未掛入金流路由 |
| 通知 | 頁內狀態 | 尚未接訂閱信件、營運告警或對帳排程 |

請先閱讀 [介面與驗收](docs/ui-ux.md)、[服務與權限](docs/edge.md) 和 [PayPal 接入說明](docs/paypal.md)。第三方套件授權見 public/THIRD_PARTY_NOTICES.txt。專案不附臺灣銀行標誌、正式行情資料或任何密鑰。
