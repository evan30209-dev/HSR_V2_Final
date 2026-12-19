# AI 協作使用紀錄（AI_Usage_Log）

本文件紀錄本專案開發過程中與 AI 助理協作的各輪次摘要、產出檔案與驗證結果。

---

## 第 1 輪｜規範建立與專案底層骨架建置

- **日期**：2026-12-18
- **任務目標**：
  1. 完整閱讀 `docs/HSR_V2_API_Spec.md`，建立 `docs/RULES.md` 與 `docs/AI_Usage_Log.md`。
  2. 初始化 React + TypeScript + Vite + Tailwind CSS v4 + React Router 專案，設定 `/api` proxy 至 `http://127.0.0.1:5000`。
  3. 建立 `src/types/` 完整對應全部 17 支 API 之 Request / Response 與錯誤型別。
  4. 建立 `src/api/` 呼叫層（依規格 §8.2 保留各 API 混合成功形狀，不統一解包 `.data`，統一拋出 `{ status, error, code, ConflictSeatID? }`）。
  5. 建立 `AuthContext`、共用 `Navbar` 與 `Footer`（含 `/api/health` 連線狀態與模擬系統聲明）、路由守衛，以及 6 個頁面路由骨架（`/`, `/seats`, `/bookings`, `/ai`, `/auth`, `/admin`，不含 `/about`）。
- **主要產出檔案**：
  - `docs/RULES.md`、`docs/AI_Usage_Log.md`
  - `package.json`、`vite.config.ts`、`tsconfig.json`、`tsconfig.app.json`、`tsconfig.node.json`、`index.html`、`.gitignore`、`src/index.css`
  - `src/types/`（`common.ts`、`public.ts`、`auth.ts`、`booking.ts`、`ai.ts`、`admin.ts`、`index.ts`）
  - `src/api/`（`storage.ts`、`client.ts`、`public.ts`、`auth.ts`、`bookings.ts`、`ai.ts`、`admin.ts`、`index.ts`）
  - `src/context/AuthContext.tsx`
  - `src/components/layout/`（`Navbar.tsx`、`Footer.tsx`、`MainLayout.tsx`）
  - `src/components/routes/RouteGuards.tsx`
  - `src/pages/`（`SearchPage.tsx`、`SeatsPage.tsx`、`BookingsPage.tsx`、`AiAssistantPage.tsx`、`AuthPage.tsx`、`AdminPage.tsx`）
  - `src/App.tsx`、`src/main.tsx`、`src/vite-env.d.ts`
- **關鍵規格檢核**：
  - 保留 3 種成功回傳形狀（`ok/data` 7 支、扁平 JSON 8 支、`Trips`/`Bookings` 清單鍵 2 支）。
  - `POST /api/ai/chat` 與公開查詢不夾帶 `Authorization` header；AI 回覆僅以純文字渲染。
  - `POST /api/bookings` 回傳票券使用 `SeatLabel`；未傳送 `price` / `user_id`。
  - 401 `UNAUTHORIZED` 清除 `sessionStorage` 並導回 `/auth`；403 `FORBIDDEN` 顯示權限不足但不登出。
- **驗證狀態**：通過。
  - `npm install`：新增 90 個套件，0 vulnerabilities。
  - `npm run typecheck`（`tsc -b --noEmit`）：0 錯誤（補齊 `src/vite-env.d.ts` 後通過）。
  - `npm run build`（`tsc -b && vite build`）：成功輸出 `dist/`（1660 modules）。
  - Vite 開發伺服器冒煙測試：`http://127.0.0.1:5173/` 回傳 HTTP 200；`/api/health` proxy 正常轉送（未啟動本機後端 `:5000` 時回傳 HTTP 500，`Footer` 會安全攔截顯示連線異常）。
  - 規範靜態檢核：17 支 API 函式齊全；`src/` 無 `dangerouslySetInnerHTML`、`VITE_` 金鑰、`/api/ai/recommend`、`/about` 路由或 `console.log`（僅註解內出現防雷提醒字樣）。

---

## 第 2 輪｜乘客前台三頁實作（/、/seats、/bookings）

- **日期**：2026-12-18
- **任務目標**：依 RULES.md 與 API 規格書實作班次查詢、選位與多座位原子訂票、我的訂單。
- **主要修改／新增檔案**：
  - `src/pages/SearchPage.tsx`：stations / dates 取 `.data`（完整 31 天、不禁用過去日）、起迄互換、僅限制起訖站不同；`getTrips` 取 `.Trips`；班次卡（車種徽章、StopCount、前導零車次、時刻、DurationMinutes、標準／商務票價、AvailableSeats）；「查看沿途停靠站」展開時間軸（首站無到站、末站無離站，高亮上／下車站與乘車區間，結果快取、失敗可重試）。
  - `src/pages/SeatsPage.tsx`：seats 取 `.data`；1–12 車切換；標準 3+2、商務 2+2（無 B 座）依 API 動態繪製，已占用／可選／已選取／衝突四態；1–4 席、每席乘客姓名 1–50 字元、依 SeatClass 預估小計；請求不含 price、user_id；未登入暫存選位草稿（sessionStorage，僅 SeatID 與姓名）並導向 `/auth`（state.from 保留網址）；送出鎖定 + loading；201 顯示 BookingID、TotalAmount、票券 `SeatLabel`；409 `SQL_51007` 高亮 `ConflictSeatID`、重抓座位圖、保留其他仍可用選擇、顯示提示且不自動重送；逾時／5xx 提示先核對訂單。
  - `src/pages/BookingsPage.tsx`：bookings 取 `.data`；四種狀態中文標籤；三種金額與各狀態票數；逐張票明細與獨立 TicketStatus；Confirmed 票「單張退票」、訂單 Confirmed 且有有效票時「整筆取消」，皆有二次確認彈窗，成功／失敗後皆重抓 `/api/bookings`（401 交由全域處理）。
  - 共用：`src/lib/format.ts`、`src/lib/errors.ts`（依 status + code 對應訊息，不比對中文）、`src/components/ui/ConfirmDialog.tsx`、`src/components/ui/Alert.tsx`。
- **驗證結果**：
  - `npx tsc --noEmit`、`npx tsc --noEmit -p tsconfig.app.json`：0 錯誤；`npm run build` 成功。
  - 靜態掃描：無 `dangerouslySetInnerHTML`、`VITE_`、`console.log`、請求端 `price`／`user_id`。
  - 尚未對接真實後端做端到端實測（本機 :5000 未啟動）。
- **已知待辦／假設**：
  - `AuthPage` 仍為骨架，登入成功後導回 `state.from` 須於下一輪實作；選位草稿會在回到 `/seats` 時自動還原。
  - 座位格狀依 `SeatNumber`（如 `1A`＝排+座位字母）解析；若實際格式與預期不符，會改依 SeatID 順序補位，需以真實資料確認。

---

## 第 3 輪｜會員認證、Gemini AI 智慧助理、站務營運後台與最終驗證

- **日期**：2026-12-18
- **任務目標**：依 `docs/RULES.md` 與 `docs/HSR_V2_API_Spec.md` 完成 `/auth` 登入註冊與權限導覽分流、`/ai` Gemini AI 智慧助理頁、`/admin` 站務營運管理後台雙分頁，並執行全專案型別檢查、正式建置與規範稽核。
- **主要修改檔案**：
  - `src/pages/AuthPage.tsx`：實作登入（`POST /api/login` 扁平物件取 `Token` / `User` 寫入 `sessionStorage`）與註冊（`POST /api/register` 取 `.data`，驗證姓名 1–50 字、ASCII Email ≤100 字、密碼 8–128 字且禁控制字元，處理 `409 EMAIL_EXISTS` 後提示並切回登入頁籤）；登入成功若 `state.from` 來自 `/seats`、`/bookings` 等原頁則自動導回以銜接選位草稿還原，否則導回首頁；附上 4 組課堂測試帳號一鍵填入卡片（不在前端比對密碼）。
  - `src/components/layout/Navbar.tsx`、`src/components/routes/RouteGuards.tsx`：當 `User.Role === "Admin"` 時於導覽列顯示醒目的「營運後台」入口連至 `/admin`；未登入者或一般會員直接進入 `/admin` 皆顯示 403 權限不足提示頁，且絕不登出正常會員。
  - `src/pages/AiAssistantPage.tsx`：公開免登入單輪 1–300 字查詢（呼叫 `POST /api/ai/chat` 取 `.data`，不夾帶 token）；載入與查詢後同步 `GET /api/health` 顯示 AI 開關與當日用量（`LLMEnabled === false` 時停用送出按鈕並引導一般查詢）；內建 4 顆 12 月快捷範例按鈕；完整處理 `recommended`（高亮推薦車次＋候選清單＋一鍵跳轉 `/seats` 帶入 `TripID` / `OriginStationID` / `DestinationStationID`）、`no_service`、`clarify`、`help`、`unsupported`；`Reply` 與 `Notice` 嚴格純文字呈現並加註勿輸入個資；妥善處理 `429 LLM_QUOTA_EXCEEDED`、`503 LLM_DISABLED`、`502` 等錯誤且不自動無限重試。
  - `src/pages/AdminPage.tsx`：拆為雙分頁：
    - 「營運分析 Dashboard」（`GET /api/admin/dashboard` 扁平物件）：頂部 4 張 KPI 卡（總訂單數、有效模擬營收、取消率 %、售出車票數——文案明確不寫成上座率）、四態訂單數分佈比例條、Gemini AI 服務控制卡（呼叫 `PATCH /api/admin/ai-toggle` 並以後端回傳值更新狀態）、熱門區間排行、三種車種統計、高消費常客榜（標註 SQL `HAVING SUM(Price) > 500`）與最新 10 筆稽核日誌表（`RecentAuditLogs`）。
    - 「全站訂單管理」（`GET /api/admin/bookings` 取 `.Bookings`）：支援 `status`、`train_number`、`service_date`、`email` 組合篩選與重設；列表顯示訂購人、路線、狀態、歷史金額（`OriginalAmount`）與有效金額（`EffectiveAmount`）並可展開車票明細；僅對 `Confirmed` 訂單提供 `Completed` / `Cancelled` / `NoShow` 三顆終態按鈕，附不可逆二次確認彈窗，呼叫 `PATCH /api/admin/bookings/{id}/status` 成功或遇 `400 INVALID_STATUS_TRANSITION` 皆自動刷新訂單列表與 Dashboard。
  - `src/lib/errors.ts`、`src/components/layout/Footer.tsx`：補齊認證與 AI 全系列錯誤碼映射；新增 `hsr:health-refresh` 事件讓 AI 查詢或後台切換開關後即時同步頁尾狀態。
- **驗證結果**：
  - `npx tsc --noEmit` 與 `npx tsc --noEmit -p tsconfig.app.json`：0 錯誤。
  - `npm run build`（`tsc -b && vite build`）：0 錯誤，成功建置 `dist/`（1664 modules）。
  - 規範靜態稽核：全專案無 `.env` 或任何 API 金鑰、無 `/api/ai/recommend`、無 Mock 開關、無 `/about` 頁面、無 `dangerouslySetInnerHTML`、無 `console.log`、無「上座率」誤用文案。

---

## 後續輪次範本

```markdown
## 第 N 輪｜<任務名稱>

- **日期**：YYYY-MM-DD
- **任務目標**：
  - ...
- **主要修改檔案**：
  - ...
- **驗證結果**：
  - ...
```
