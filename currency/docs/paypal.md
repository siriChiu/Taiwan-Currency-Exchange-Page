# PayPal Sandbox 訂閱轉接器

`worker/paypal.ts` 是獨立的伺服器端模組。尚未掛載至 Worker、寫入資料庫或串接結帳頁。測試只使用模擬回應，未向 PayPal 發出任何交易或驗章請求。商家註冊地、境內與跨境資格、幣別和正式收款能力均待確認。

## 測試環境

從同一個 Sandbox 應用程式取得以下設定，交由 Worker 的 `paypalSandbox(env)` 讀取。機密請放在 Workers Secrets，本機用已排除版本控制的 `.dev.vars`。所有變數都留在伺服器端。此模組只連線至 `https://api-m.sandbox.paypal.com`，不跟隨轉址，也沒有正式站切換開關。

| Worker 變數 | 用途 |
|---|---|
| PAYPAL_SANDBOX_CLIENT_ID、PAYPAL_SANDBOX_CLIENT_SECRET | 在伺服器以 OAuth 2.0 client credentials 換取存取權杖 |
| PAYPAL_SANDBOX_WEBHOOK_ID | 該應用程式為接收網址核發的 Webhook ID |
| PAYPAL_SANDBOX_PLAN_M1 | 月繳方案，MONTH × 1 |
| PAYPAL_SANDBOX_PLAN_M3 | 季繳方案，MONTH × 3 |
| PAYPAL_SANDBOX_PLAN_Y1 | 年繳方案，YEAR × 1 |

須先在 Sandbox 建立三個不同且可用的計畫，逐一核對幣別、金額與週期。轉接器只檢查 ID 格式與重複值。後台改價應建立新計畫並保存舊計畫對應，既有訂戶沿用原版本。此版未處理優惠碼、按比例升級、退款或地區限制。結帳條件若無完全相符的計畫，應停止結帳並明示原因，避免向店家收取未同意的原價。

## 預計串接方式

1. Worker 驗證 Supabase 登入、公司審核與管理權限。先將公司、報價版本、金額、幣別、週期、計畫 ID 及伺服器產生的結帳 UUID 存入資料庫，限制同一公司同時只進行一次結帳。瀏覽器不得指定計畫 ID、金額或其他公司的訂閱 ID。
2. 呼叫 `createSubscription(cycle, checkoutId, startAt?)`。免綁卡試用本身無須建立訂閱。試用期間若店家同意預約扣款，將伺服器確認的未來試用截止時間以 Unix 毫秒傳入，並確認計畫未重複提供試用。省略時間會採用 PayPal 預設起始時間。
3. 儲存回傳的 `id`、`planId`、`checkoutId` 和 `status`。只有回傳的 `approvalUrl` 通過 Sandbox 來源檢查時才交由店家前往授權。若為 null，先透過 `getSubscription(id)` 查核。此版尚未建置授權回跳流程。瀏覽器回跳、試用啟用與 ACTIVE 狀態均無法單獨證明已收款。
4. 取消前由資料庫選出該公司的訂閱並查核歸屬，再執行 `cancelSubscription(id, reason)`。理由限 1 至 128 字元。收到 204 表示取消請求完成。已付權益應由本地帳本保留至原到期日。取消結果不明時先查詢狀態，避免盲目重送。

建立訂閱時使用同一個結帳 UUID 作為 `custom_id` 與 `PayPal-Request-Id`。官方對建立訂閱的冪等鍵保留期為 72 小時。遇到逾時或 5xx，先對帳，再以原 UUID、原計畫版本和原參數重試。若設定已換版，須載入舊版對應。超過保留期仍不確定時先人工查核。轉接器沒有自動重送功能。

## Webhook 接收與去重

- 接收端先限制 POST 大小為 256 KiB，嚴格解碼 UTF-8 並保留原文。將 `request.headers` 和未重新序列化的字串傳入 `verifyWebhook(headers, rawBody)`。模組將原始事件連同五個 PayPal 標頭及受信任的 Webhook ID 送至官方驗章 API。只有 SUCCESS 才會回傳事件。模組不會下載來自標頭的憑證。
- `paypal_webhook` 表示驗章失敗或輸入無效，不更新權益。若遇到傳輸、上游、設定或回應異常，應記錄去識別化錯誤並回傳 5xx 供重送。請勿在日誌寫入憑證、授權連結、簽章或完整事件。
- 驗章後，在同一筆交易以 `(provider, environment, event_id)` 唯一鍵持久化事件與待處理工作，成功提交或確認重複後才回應 2xx。不可使用每次投遞的 transmission ID 去重。
- 背景處理器須限制可處理的事件種類，依種類讀取正確的訂閱與交易 ID。比對公司、收款方、原始方案與結帳 UUID，查核付款金額、幣別和結算結果。以付款交易 ID 再次去重，原子更新帳本與到期日。延遲、亂序或無法配對的事件轉入對帳流程。這些資料庫與背景工作尚待實作。

## 驗證

在專案根目錄執行 `node --import tsx --test tests/paypal.test.ts`。離線測試涵蓋三種週期、OAuth、建立重送、查詢、取消、驗章原文、輸入錯誤與上游失敗。下一階段需以獨立 Sandbox 帳戶實測授權、付款、取消與 Webhook 重送。官方 Webhooks Simulator 的模擬事件無法使用回傳驗章 API。

### PayPal 官方文件

- [OAuth 2.0](https://developer.paypal.com/api/rest/authentication/) 與 [計畫週期](https://developer.paypal.com/api/subscriptions/v1/plans-create)
- [建立訂閱](https://developer.paypal.com/api/subscriptions/v1/subscriptions-create)、[查詢](https://developer.paypal.com/api/subscriptions/v1/subscriptions-get)、[取消](https://developer.paypal.com/api/subscriptions/v1/subscriptions-cancel) 與 [冪等處理](https://developer.paypal.com/api/rest/reference/idempotency/)
- [Webhook 投遞與測試](https://developer.paypal.com/api/rest/webhooks/rest/) 與 [官方驗章 API](https://developer.paypal.com/api/webhooks/v1/verify-webhook-signature-post)
