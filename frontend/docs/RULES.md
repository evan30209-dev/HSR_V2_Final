# 高鐵線上訂票系統 V2｜前端開發規範（RULES）

> **本文件為本專案所有後續開發輪次的強制規範，撰寫或修改任何程式碼前必先核對。**

---

## 1. 唯一規格來源

- 所有 API 路徑、HTTP 方法、Request / Query 參數、Response 欄位、HTTP 狀態碼與錯誤碼，**嚴格以 `docs/HSR_V2_API_Spec.md` 為準**。
- 不得憑空臆測或新增規格書未記載的欄位、端點或行為。

---

## 2. 語系、視覺與法定聲明

- 所有**使用者介面文案**與**程式碼註解**一律使用**繁體中文**。
- 視覺主色採用高鐵橘（`#EA580C`，hover `#C2410C`）搭配深鐵灰（`#111827` / `#1F2937`）與白底（`#FFFFFF` / `#F9FAFB`）。
- 網站頁尾**必須固定標示**以下文字（不可省略）：
  > **課堂模擬系統，非台灣高鐵官網，無真實金流與扣款**
- 儀表板與訂單金額皆屬課堂模擬資料，不得標示為真實扣款或金流；售出票數可能因同座位區間共用而超過實體席次，**不可直接稱為上座率**。

---

## 3. 【關鍵防雷】混合回傳格式（嚴禁統一解包 `.data`）

本專案 17 支 API 依舊版與 V2 新版並存，**嚴禁**在共用 fetch 層或攔截器中統一做 `response.data` 或 `response.data.data` 解包。請嚴格依各支 API 的實際形狀存取：

### 3.1 回傳 `{"ok": true, "data": ...}`（7 支）
- `GET /api/stations`（`data` 為陣列）
- `GET /api/dates`（`data` 為陣列）
- `GET /api/trips/{trip_id}/seats`（`data` 為物件）
- `POST /api/register`（HTTP 201，`data` 為物件）
- `GET /api/bookings`（`data` 為陣列）
- `POST /api/bookings/{booking_id}/cancel`（`data` 為物件）
- `POST /api/ai/chat`（`data` 為物件）

### 3.2 直接回傳扁平 JSON 物件（8 支）
- `GET /api/health`
- `GET /api/trips/{trip_id}/stops`
- `POST /api/login`（取 `res.Token`、`res.User`，**不是** `res.data.Token`）
- `POST /api/bookings`（HTTP 201）
- `POST /api/tickets/{ticket_id}/cancel`
- `GET /api/admin/dashboard`
- `PATCH /api/admin/bookings/{booking_id}/status`
- `PATCH /api/admin/ai-toggle`

### 3.3 回傳專屬清單鍵（2 支）
- `GET /api/trips` → 取 `res.Trips`
- `GET /api/admin/bookings` → 取 `res.Bookings`

### 3.4 統一錯誤格式（所有 API）
- 錯誤回應皆為扁平 JSON：
  ```json
  {"error": "錯誤說明", "code": "ERROR_CODE"}
  ```
- 409 撞位（`SQL_51007`）可能額外附帶選填欄位 `ConflictSeatID`（number）。
- 前端**一律依 HTTP `status` + `code` 進行邏輯處理**，**不可寫死比對中文字串**，也**不可假設錯誤回應含有 `ok` 或 `data`**。
- 共用呼叫層統一拋出形狀：`{ status, error, code, ConflictSeatID? }`。

---

## 4. 欄位與資料格式規範

- **命名慣例**：Request JSON 與 Query 使用 `snake_case`；Response 資料欄位使用 `PascalCase`（例外：外層 `ok`、`data` 及錯誤 `error`、`code`）。
- **車次字串**：`TrainNumber` **必須保留前導零字串**（如 `"0105"`），不得轉為 `number`。
- **金額字串**：所有金額（`StandardPrice`、`BusinessPrice`、`Price`、`TotalAmount`、`OriginalAmount`、`ConfirmedTicketAmount`、`EffectiveAmount`、`TotalActiveRevenue`、`Revenue`、`TotalSpent`）皆為**兩位小數字串**（如 `"700.00"`），不是數字。
- **ID 型別與來源**：JSON body 內的 ID（`trip_id`、`origin_station_id`、`destination_station_id`、`seat_id` 等）**必須為 JSON 整數（integer）**，且一律取自前一個 API 回傳值，**不得硬編**。
- **模擬日期**：模擬區間為 `2026-12-01`～`2026-12-31`，**必須動態取自 `GET /api/dates`**，不得依使用者電腦系統日期自行新增班次，亦**不可禁用過去模擬日**。
- **日期與時間格式差異**：
  - `ServiceDate`：`YYYY-MM-DD`。
  - Trips / Stops 的 `DepartureTime` / `ArrivalTime`：`HH:MM`（Stops 首站 `ArrivalTime = null`、末站 `DepartureTime = null`）。
  - 訂單與 AI 班次時間：ISO 8601 本地模擬時間（`YYYY-MM-DDTHH:MM:SS`，可能含小數秒，無時區尾碼）。
  - Dashboard `RecentAuditLogs[].ChangedAt`：`YYYY-MM-DD HH:MM:SS`。
- **南北方向**：查詢班次僅驗證 `origin_id !== destination_id`，**不可限制 `origin_id < destination_id`**（北上與南下由後端依 `StopOrder` 判斷）。
- **座號欄位差異**：
  - `POST /api/bookings`（建單回傳）的票券座號欄位為 **`SeatLabel`**（沒有 `SeatNumber`）。
  - `GET /api/bookings` 與 `GET /api/admin/bookings`（詳情查詢）同時提供 `SeatNumber` 與 `SeatLabel`。
- **禁止前端提交敏感／可信欄位**：**絕不傳送 `price` 與 `user_id`**（票價由後端計算，訂單所有權由 JWT 決定）。
- **狀態枚舉**：訂單與票券狀態為 `Confirmed`、`Completed`、`Cancelled`、`NoShow`。UI 可顯示中文標籤，但**送給後端必須維持英文原值**。
- **金額語意**：`OriginalAmount`（等同 `AdminBooking.TotalAmount`）為歷史原始票面總額；`ConfirmedTicketAmount` 為仍 `Confirmed` 之金額；`EffectiveAmount` 為 `Confirmed + Completed` 之有效模擬營收。

---

## 5. 座位配置與撞位處理

- 每班次實體列車共 **12 節車廂**，每車 **10 排**，總計 **590 席**：
  - **1–5、7–12 車（標準車廂）**：`3+2` 配置（`A / B / C` ｜ 走道 ｜ `D / E`）。
  - **第 6 車（商務車廂）**：`2+2` 配置（`A / C` ｜ 走道 ｜ `D / E`，**無 `B` 座**）。
- **必須依 `GET /api/trips/{id}/seats` 回傳的 `Seats` 陣列動態渲染**，嚴禁自行捏造 `SeatID`。
- 單筆訂單限選 **1–4 席**，禁止重複選取或選取 `Available === false` 的座位；每席需填寫 1–50 字元乘客姓名。
- **遇 409 `SQL_51007`（座位衝突）**：整筆交易已由後端 ROLLBACK，前端**必須**：
  1. 重新呼叫 `GET /api/trips/{id}/seats` 抓取最新座位圖。
  2. 清楚標示衝突席次（若錯誤附帶 `ConflictSeatID` 則高亮顯示）。
  3. 保留使用者其餘仍為 `Available === true` 的已選座位。
  4. 請使用者重新確認後手動送出，**嚴禁自動重送**。

---

## 6. 認證與權限

- JWT（HS256，效期 24 小時 / 86400 秒）與 `User`（含 `Role: "User" | "Admin"`）存於 **`sessionStorage`**。
- **禁止**將 token 或密碼寫死於程式碼中，亦**禁止**透過 `console.log` 輸出。
- 後端**無 `/api/me`**、無 refresh token；登出時直接清除 `sessionStorage` 中的 token 與 user。
- 前端顯示的 `Role` 僅供 UI 導引，真正權限由後端驗證 JWT 並查 DB 決定。
- **遇 HTTP 401（`UNAUTHORIZED`）**：清除登入狀態並導回 `/auth` 提示重新登入（登入表單本身回傳 `401 INVALID_LOGIN` 時僅顯示帳密錯誤，不觸發強制跳轉迴圈）。
- **遇 HTTP 403（`FORBIDDEN`）**：顯示「權限不足」提示，**不可登出一般會員**。

---

## 7. 禁止項目、安全與互動體驗

- **禁止建立假資料 Mock 模式**（所有資料皆須走真實後端 API）。
- **禁止實作或呼叫舊版 1-NN 推薦（`/api/ai/recommend`）**。
- **禁止建立「專題說明（`/about`）」頁面**。
- **AI 智慧助理安全與行為**：
  - `POST /api/ai/chat` 為公開 API，**不應附加 `Authorization` token**，且 UI 須提醒使用者勿輸入私人資料、密碼或訂單資訊。
  - AI 回覆的 `Reply` 與 `Notice` **必須以純文字渲染，嚴禁使用 `dangerouslySetInnerHTML`**。
  - 單次查詢（1–300 UTF-16 字元），不支援多輪記憶。
  - 若 `LLMEnabled === false` 或遇 `503 LLM_DISABLED` / `429` / `502`，應顯示友善提示並引導改用一般班次查詢；**禁止自動無限重試**。
- **網路與環境變數**：
  - 所有 API 呼叫一律使用相對路徑 `/api/...`，搭配 `vite.config.ts` 的 proxy 轉送至 `http://127.0.0.1:5000`。
  - **嚴禁在任何 `VITE_` 環境變數中放置金鑰（如 Gemini API Key）或機密**。
  - 錯誤訊息不得暴露本機 stack trace、SQL 密碼、JWT 或金鑰。
- **按鈕與寫入保護**：
  - 所有請求送出中**必須禁用對應按鈕並顯示 loading 狀態**，防止重複點擊。
  - 訂票或退票若發生逾時或無法確認結果，須提示使用者先至 `GET /api/bookings` 核對，**不可盲目重送寫入**。
  - **退票（單張／整單）與管理員終態更新**，送出前**必須有二次確認彈窗**。
