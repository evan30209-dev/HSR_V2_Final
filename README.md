# 台灣高鐵線上訂票模擬系統 V2

> **聲明**：本專案為資料庫管理課程期末專題之教學模擬系統，**非台灣高鐵官方售票服務**，所有班次時刻、票價與營運報表均為模擬資料，**不含真實金流、扣款或實際高鐵即時時刻**。

---

## 系統特色與規模

### 技術架構（前後端分離三層架構）
- **前端介面層**：React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + React Router v7，所有 API 請求統一走相對路徑 `/api/...` 經 Vite Proxy 轉送至後端。
- **後端應用層**：Flask（Blueprints 模組化路由）+ Waitress（Windows WSGI 伺服器），採用 JWT（HS256，效期 24 小時）進行身分驗證與 PBKDF2-SHA256 密碼加鹽雜湊。
- **資料持久層**：pyodbc + ODBC Driver 18 for SQL Server → Microsoft SQL Server Express（獨立資料庫 `HSR_Booking_V2`），將核心訂票、退票、稽核與統計邏輯封裝於預存程序（Stored Procedures）、觸發程序（Triggers）與檢視表（Views）。

### 模擬資料規模
| 項目 | 規模與規格 |
|---|---|
| 資料庫 | `HSR_Booking_V2`（共 9 張關聯式資料表） |
| 沿線車站 | 12 站（南港 → 左營，支援南下／北上雙向查詢） |
| 列車與席次 | 6 輛模擬列車、共 3,540 席（每車 12 車廂 × 10 排 = 590 席；標準車廂 3+2、第 6 車商務車廂 2+2 無 B 座） |
| 模擬營運班表 | 2026-12-01～2026-12-31（31 天，每日 8 班，共 248 班次、2,046 筆停靠紀錄） |
| RESTful API | 共 17 支 API（涵蓋公開查班、會員認證、訂票退票、AI 智慧助理與站務管理後台） |

### 核心功能亮點
- **原子多座位訂票與彈性退票**：單筆訂單支援 1–4 席原子建單（`usp_CreateBooking` + `OPENJSON`），由後端依車種、地理站序差與車廂等級計價（前端絕不傳送 `price` 與 `user_id`）；支援單張退票（`usp_CancelTicket`）與整單取消（`usp_CancelBooking`）。
- **區間重疊防呆與高併發 409 交易鎖**：透過 `vw_ActiveTicketRanges` 區間重疊演算法支援同座位分區間重複售票，並於預存程序交易內鎖定檢查；若發生撞位即整筆 `ROLLBACK` 並回傳 HTTP `409`（`SQL_51007` 與選填 `ConflictSeatID`），前端即時重抓座位圖、自動切換並標示衝突席次且保留其餘可選座位，不自動重送寫入。
- **Trigger 四態終態鎖死與稽核追蹤**：訂單與車票支援 `Confirmed`、`Completed`、`Cancelled`、`NoShow` 四態；已進入終態後不可逆轉換（回傳 `400 INVALID_STATUS_TRANSITION`），並透過 SQL Trigger 自動寫入 `BookingAuditLog` 紀錄每次建立與狀態異動。
- **站務營運管理後台（RBAC）**：後端即時查驗資料庫使用者角色（非管理員回傳 `403 FORBIDDEN`），提供「營運分析 Dashboard」（KPI、四態訂單分佈、熱門區間排行、三種車種統計、SQL `HAVING SUM(Price) > 500` 高消費常客榜、最新 10 筆稽核日誌）與「全站訂單管理」（多條件組合篩選、車票明細展開與二次確認終態更新）。
- **Gemini AI 結構化防幻覺助理**：公開免登入單輪自然語言查詢，僅由 Gemini 透過 JSON Schema 抽取查詢條件，再由 SQL Server 實查真實模擬班次與排序推薦（嚴禁 LLM 自由編造車次、時刻或票價），內建每日呼叫額度限流與併發控制（`429 LLM_QUOTA_EXCEEDED` / `LLM_BUSY`）以及後台即時啟用／暫停開關（`503 LLM_DISABLED`）。

---

## 專案目錄說明

| 目錄 | 用途說明 |
|---|---|
| `frontend/` | React + TypeScript + Vite 前端應用程式，包含班次查詢（`/`）、選位與多座位訂票（`/seats`）、我的訂單（`/bookings`）、Gemini AI 智慧助理（`/ai`）、會員認證（`/auth`）與站務營運後台（`/admin`），以及前端開發規範（`docs/RULES.md`）與協作紀錄（`docs/AI_Usage_Log.md`）。 |
| `backend/` | Flask 後端 API 服務，包含 5 組路由模組（`routes/public.py`、`auth.py`、`bookings.py`、`admin.py`、`ai.py`）、JWT 驗證、SQL Server ODBC 連線層、Gemini 結構化解析服務、環境初始化腳本（`setup_env.py`、`setup_gemini.py`、`check_database.py`）與自動化測試腳本。 |
| `Database/` | 10 支 SQL Server 建置與驗證腳本，涵蓋資料庫建表、12 月種子排班資料、訂票／退票預存程序、稽核 Trigger、分析 Views、索引建立、10 萬筆效能基準實驗與 SQL 單元測試。 |
| `Documentation/` | 專題核心技術文件、資料庫圖表與期末簡報（API 規格書、資料庫設計文件、驗證紀錄、ER Diagram、Relational Schema 與簡報 PDF）。 |

---

## 專題文件與影片索引

- **系統與 API 規格文件**：
  - [前端 API 規格書（Documentation/HSR_V2_API_Spec.md）](Documentation/HSR_V2_API_Spec.md)
  - [資料庫設計文件（Documentation/Database_Design.md）](Documentation/Database_Design.md)
  - [系統驗證與測試紀錄（Documentation/Verification.md）](Documentation/Verification.md)
- **期末簡報**：[Documentation/slides.pdf](Documentation/slides.pdf)
- **資料庫 ER Diagram / Relational Schema**：
  - ER Diagram：[Documentation/ER model.drawio.png](Documentation/ER%20model.drawio.png)
  - Relational Schema：[Documentation/schema diagram.drawio.png](Documentation/schema%20diagram.drawio.png)
- **書面報告**：（待補）
- **Demo 影片**：（待補）

---

## 團隊成員與分工

| 成員 | 負責角色 | 主要負責項目 |
|---|---|---|
| **賴昱誠** | 前端開發 | 介面實作、API 串接、系統整合與實測 |
| **林子荃** | 後端／資料庫開發 | SQL Server 結構設計、預存程序、Trigger、Flask API 與 AI 助理 |
| **吳承濂** | 書面報告 | 書面報告撰寫、規格整理與資料核對 |
| **吳羽程** | 專題報告者 | 期末簡報製作與上台發表 |

---

## 本機部署與啟動指南

### 環境需求
- **資料庫**：Windows SQL Server Express（相容性層級 ≥ 130，支援 `OPENJSON` 與 `CREATE OR ALTER`）、SQL Server Management Studio（SSMS）、ODBC Driver 18 for SQL Server
- **後端**：Python 3.12 以上（本專題測試環境為 Python 3.14）
- **前端**：Node.js 20 以上與 npm

### 步驟一：建置資料庫（`Database/`）
於 SSMS 連線至本機 SQL Server 執行個體，依下列順序開啟並執行核心 SQL 腳本：

1. `Database/01_CreateDatabase_V2.sql`（建立 `HSR_Booking_V2` 資料庫與 9 張資料表）
2. `Database/02_InsertData_V2.sql`（寫入 12 站、6 輛列車、3,540 席、12 月 248 班次與 20 筆示範訂單）
3. `Database/04_BookingSystem_V2.sql`（建立訂票、單票退票、整單取消預存程序）
4. `Database/05_BookingAudit_V2.sql`（建立狀態更新預存程序與稽核 Trigger）
5. `Database/06_Views_V2.sql`（建立班次路線、有效區間與營運分析 Views）
6. `Database/06_Indexes_V2.sql`（建立查詢效能索引）

> **選用驗證與實驗腳本**：`03_Queries_V2.sql`（基礎查詢驗收）、`04_TestBookingSystem_V2.sql`（訂票交易測試）、`05_TestBookingAudit_V2.sql`（稽核測試）、`06_IndexBenchmark_V2.sql`（10 萬筆索引效能實驗）。

### 步驟二：初始化並啟動後端（`backend/`）
開啟終端機並切換至 `backend/` 目錄，依序執行：

```cmd
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe setup_env.py
.venv\Scripts\python.exe setup_gemini.py
.venv\Scripts\python.exe check_database.py
```

- `setup_env.py` 會產生本機 `.env` 與隨機 `JWT_SECRET_KEY`（預設連線 `localhost\SQLEXPRESS` 與 `HSR_Booking_V2`）。
- `setup_gemini.py` 為選用步驟，用於配置 `GEMINI_API_KEY` 與模型名稱（未設定時 AI 助理預設關閉，一般查詢與訂票功能不受影響）。
- 確認 `check_database.py` 輸出 `DATABASE CHECK: PASS` 後，使用 Waitress 啟動後端服務：

```cmd
.venv\Scripts\python.exe -c "from waitress import serve; from app import app; serve(app, host='127.0.0.1', port=5000)"
```

啟動後可於瀏覽器開啟 `http://127.0.0.1:5000/api/health`，確認回傳 `Status: "ok"` 與 `Database: "HSR_Booking_V2"`。

### 步驟三：安裝並啟動前端（`frontend/`）
另開終端機並切換至 `frontend/` 目錄：

```cmd
npm install
npm run dev -- --host
```

前端預設透過 `frontend/vite.config.ts` 將 `/api` 代理轉送至 `http://127.0.0.1:5000`，啟動後即可由瀏覽器開啟終端機顯示之位址（預設 `http://localhost:5173`）。

### 內建課堂測試帳號
| 角色 | Email | 示範密碼 |
|---|---|---|
| 一般會員 | `test@example.com`、`demo2@example.com`、`demo3@example.com` | `Demo1234!` |
| 站務管理員 | `admin@example.com` | `Admin1234!` |

> **安全提醒**：請勿將 `backend/.env`、真實 `GEMINI_API_KEY`、`JWT_SECRET_KEY`、資料庫密碼或個人隱私資料提交至 Git 儲存庫或對外分享。專案根目錄 `.gitignore` 已設定忽略 `**/.env` 與 `**/.venv/`。
