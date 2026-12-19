# 高鐵線上訂票系統 V2｜最終後端交接包

版本：V2（2026-12-17，依組員 2026-12-15 交接需求及實際完成的 01–09 階段）。
擁有獨立 SQL Server 資料庫 HSR_Booking_V2；舊資料庫 HSR_Booking_Final／V1 不在本包、不會被重建。
本系統為課堂模擬，不是台灣高鐵官方售票服務，無真實金流。

## 給 Jeremy（已完成的電腦）
目前不須重新執行 SQL、不須重建 .venv、不須重裝套件，也不要把整包覆蓋自己已通過驗收的專題。
保留目前桌面 HSR_V2\Backend\backend 裡的 .env 與 .venv。把這份 ZIP 與 API 規格書交給前端組員。
下次開機，在 CMD 執行：
```cmd
cd /d "%USERPROFILE%\Desktop\HSR_V2\Backend\backend"
.venv\Scripts\python.exe -c "from waitress import serve; from app import app; serve(app, host='127.0.0.1', port=5000)"
```
保留伺服器視窗，瀏覽 http://127.0.0.1:5000/api/health。
不要分享你的 .env、API Key、JWT secret、虛擬環境、真實個資或本機資料庫備份。

## 交接包目錄
- Database/：十支 V2 SQL（建表、種子資料、查詢、訂票、稽核、Views、Indexes、十萬筆效能及兩支 SQL 測試）。
- backend/：Flask Blueprints、SQL Server ODBC、JWT、Gemini、設定範本、四支原測試與一支補測工具。
- Documentation/HSR_V2_API_Spec.md：實際 API 規格、JSON 範例、完整錯誤格式、前端串接方式。
- Documentation/Database_Design.md：九表 ER 關係、欄位型別、核心演算法及 SQL 摘要。
- Documentation/Verification.md：驗收結果與限制、實機重測清單。

## 組員的新電腦（只有需要自己獨立跑後端才做）
### 1. 建立 SQL Server 資料庫
使用 Windows SQL Server Express、SSMS、ODBC Driver 18、Python 3.14（Jeremy 的既有環境）。
在 SSMS 連到自己的 SQL Server instance，按以下順序逐支開啟、執行整份 SQL，確認結果或 PASS 再下一支：
1. 01_CreateDatabase_V2.sql
2. 02_InsertData_V2.sql
3. 03_Queries_V2.sql（查詢與種子資料驗收，可選）
4. 04_BookingSystem_V2.sql
5. 04_TestBookingSystem_V2.sql（可選，13 項，單人測試環境）
6. 05_BookingAudit_V2.sql
7. 05_TestBookingAudit_V2.sql（可選，13 項，單人測試環境）
8. 06_Views_V2.sql
9. 06_Indexes_V2.sql
10. 06_IndexBenchmark_V2.sql（可選，100000 筆暫存效能實驗）

SQL Server 須支援 OPENJSON 與 CREATE OR ALTER（相容性層級 >=130，SQL Server 2016 SP1 或更新）。01、02、04、05、06 Views、06 Indexes 是建置必需，其餘為查詢或驗收。已存在完整資料庫時不必重跑。02 只在全空的九表初始化；如果已有不相容或不完整的資料，不要刪除 V1/V2，先找後端組員處理。03 部分固定空位斷言是針對初始種子資料。SQL 測試請在沒有其他人同時寫入時執行，避免筆數檢查受到干擾。

### 2. Python（開啟解壓縮後 backend 目錄 CMD）
一行一次：
```cmd
py -3.14 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe setup_env.py
.venv\Scripts\python.exe check_database.py
```
如果 Python Launcher 不能用，以已確認的 Python 版本執行 `python -m venv .venv`。
預期 DATABASE CHECK: PASS。金鑰尚未設定時，其他 API 仍可使用。
預設 DB_SERVER=localhost\SQLEXPRESS；不符時執行 `notepad .env`，改成 SSMS 連線的 instance，保留 DB_NAME=HSR_Booking_V2。
JWT_SECRET_KEY 由 setup_env.py 建立，每台獨立環境自己的 key；同一台電腦重啟請保留。
DB_AUTH 預設 windows；本機自簽 SQL 憑證使用 DB_TRUST_SERVER_CERTIFICATE=true，正式部署需使用驗證憑證與適當的資料庫權限。

### 3. 選擇性配置 Gemini
在 Google AI Studio 使用自己的金鑰與有權限的模型；免費額度、模型存取依帳戶，若啟用付費可能產生費用。不要輸入個資、不要傳金鑰給其他人。
```cmd
.venv\Scripts\python.exe setup_gemini.py
```
貼上金鑰、按 Enter；模型欄 Enter 採預設 gemini-3.5-flash-lite。最終包修正輔助工具允許含點號的金鑰。若仍不適用，直接 `notepad .env` 只修改 GEMINI_API_KEY 與 HSR_GEMINI_MODEL 並儲存。不可傳出 .env。
無 key 時預設 AI off；配置後重啟，預設 AI on。管理員可關閉。模型預設值可更改，但若更換模型請驗證真實請求。

### 4. 啟動
```cmd
.venv\Scripts\python.exe -c "from waitress import serve; from app import app; serve(app, host='127.0.0.1', port=5000)"
```
此方式是 Jeremy 實際確認成功的入口，保留 CMD 運行；Ctrl+C 停止。
可用瀏覽器查 http://127.0.0.1:5000/api/health，預期 Status=ok，Database=HSR_Booking_V2，StationCount=12，TripCount=248，SeatCount=3540。設定 Gemini 時 LLMEnabled=true，否則 false。用量起始為 0。
不使用 V1 的 app.py/ai_app.py/llm_app.py 或 /api/ai/recommend。

### 5. 前端串接
同機前端建議 Vite proxy，瀏覽器呼叫相對路徑 /api/...，代理轉送 http://127.0.0.1:5000。此後端無跨源 CORS 設定。完整 Vite 範例在 API 文件。
如果兩台電腦同一可信私有區網，需另行取得組員同意：後端可改 serve(..., host='0.0.0.0', port=5000)，僅允許前端組員的私有區網來源防火牆連入；前端代理目標改成實際後端區網 IP。不同電腦不能把 127.0.0.1 當成彼此地址；不需隧道，不對外網公開。
課堂模擬帳號（僅本機練習）：test@example.com、demo2@example.com、demo3@example.com / Demo1234!；admin@example.com / Admin1234!。請勿用於任何公共部署。

### 6. 驗收（第二個 CMD）
```cmd
.venv\Scripts\python.exe test_api.py
.venv\Scripts\python.exe test_admin_api.py
.venv\Scripts\python.exe test_ai_offline.py
```
16/16、12/12、12/12。前兩者會新增唯一標記的模擬歷史訂單，無法當作只讀；請不要無故重跑。
如同意使用 Gemini 額度，再執行 test_ai_api.py（最多 4 次外部呼叫）。若前五項已 PASS，只需 test_ai_remaining.py 補測 6–8（最多 1 次呼叫；單次計數而非原四次計數驗證）。上游 502 不是必然代表 SQL 故障，勿不停重試。
注意：此交接包不包含真實資料庫檔案或現有 Windows 專題運行中的資料。SQL 可建立相同模擬種子環境，當前追加的訂單與稽核不會藉由 ZIP 移轉。

## 開發範圍
九表、六輛、248 班次、12 站、3540 個實體座位、1–4 人原子訂票、單票退票、同座分區間、四態與稽核、管理員統計/API、Gemini 自然語言推薦。
無前端頁面（由組員開發）、無支付、無真實高鐵時刻、無公共部署、無永久跨行程 AI 配額、無 LLM 多輪對話或向量 RAG。
