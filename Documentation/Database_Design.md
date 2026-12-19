# V2 資料庫設計與口試交接

## 1. 新版 ER 關係（九張表）
下列 Mermaid 是 V2 的關係摘要，欄位以接下來的 schema 為準。TripID+StationID 的複合外鍵分別驗證起站與迄站。不是原 V1 的 ER 圖。

```mermaid
erDiagram
    USERS ||--o{ BOOKINGS : places
    BOOKINGS ||--o{ TICKETS : contains
    BOOKINGS ||--o{ BOOKING_AUDIT_LOG : records
    TRAINS ||--o{ TRIPS : operates
    TRAINS ||--o{ SEATS : contains
    STATIONS ||--o{ TRIP_STOPS : visited
    TRIPS ||--o{ TRIP_STOPS : stops
    TRIPS ||--o{ TICKETS : rides
    SEATS ||--o{ TICKETS : assigned
    TRIP_STOPS ||--o{ TICKETS : origin_stop
    TRIP_STOPS ||--o{ TICKETS : destination_stop
```
訂票程序保證一筆新訂單 1–4 張車票；ER 上 Bookings 0..N 關係是資料庫 FK 基本約束的上限，業務規則另由程序控制。

## 2. Schema 實際欄位型別
PK = primary key, FK = foreign key, UQ = unique；下列除標記 NULL 外皆 NOT NULL。IDENTITY 欄位由 DB 產生，前端不可寫入。源自 01_CreateDatabase_V2.sql。

| 表 | 欄位與型別 | 設計 |
|---|---|---|
| Users | UserID INT IDENTITY PK；UserName NVARCHAR(50)；Email VARCHAR(100) UQ；PasswordHash VARCHAR(255)；Phone VARCHAR(20) NULL；Role VARCHAR(20) | Role default User，枚舉 User/Admin；會員密碼不回傳 |
| Stations | StationID INT IDENTITY PK；StationName NVARCHAR(50) UQ | 12 個高鐵車站；模擬地理站序依 ID |
| Trains | TrainID INT IDENTITY PK；TrainModel NVARCHAR(50) | 實體 700T 列車，與每日車次號碼分離 |
| Trips | TripID INT IDENTITY PK；TrainID INT FK；TrainNumber VARCHAR(10)；ServiceDate DATE；ServiceType NVARCHAR(20)；TripStatus VARCHAR(20) | TrainNumber+ServiceDate UQ；車種直達/半直達/站站停；班次狀態 Scheduled/Cancelled/Completed（與訂單狀態不同） |
| Seats | SeatID INT IDENTITY PK；TrainID INT FK；CarNumber INT；SeatNumber VARCHAR(10)；SeatClass NVARCHAR(20) | TrainID+CarNumber+SeatNumber UQ；Car 1–12；標準/商務車廂 |
| TripStops | TripID INT PK/FK；StationID INT PK/FK；StopOrder INT；ArrivalTime DATETIME2 NULL；DepartureTime DATETIME2 NULL | 複合 PK；TripID+StopOrder UQ；首站無到站、末站無出發 |
| Bookings | BookingID INT IDENTITY PK；UserID INT FK；BookingDate DATETIME2；Status VARCHAR(20) | 一筆訂單多張車票，Status 默認 Confirmed |
| Tickets | TicketID INT IDENTITY PK；BookingID INT FK；TripID INT FK；SeatID INT FK；OriginStationID INT；DestinationStationID INT；PassengerName NVARCHAR(50)；Price DECIMAL(10,2)；Status VARCHAR(20) | 起迄站各以 (TripID, StationID) FK 至 TripStops；不同起迄站；票價非負；四態枚舉 |
| BookingAuditLog | AuditID BIGINT IDENTITY PK；BookingID INT FK；EventType VARCHAR(20)；OldStatus VARCHAR(20) NULL；NewStatus VARCHAR(20)；ChangedAt DATETIME2 | Created, StatusChanged；保留合法主訂單狀態變動 |

### 正規化設計
- 1NF：一欄一值，乘客的多個座位拆成 Tickets，而非在 Bookings 存逗號字串。
- 2NF：TripStops 用 (TripID, StationID) 複合主鍵，停靠順序與時刻取決於該班次及該站整組；不重複儲存僅依賴 StationID 的 StationName。
- 3NF：座位所屬實體列車、會員、車站、班次分開；訂單以 UserID 關聯，不在訂單重複 Email；車站名稱 JOIN Stations 取得，票價保留購票當時的交易值。以實際業務功能相依解釋，未對所有可能業務 FD 聲稱形式化的完整 BCNF 證明。

## 3. 初始模擬資料（02）
初始筆數：Users 4、Stations 12、Trains 6、Seats 3540、Trips 248、TripStops 2046、Bookings 20、Tickets 50、BookingAuditLog 30。之後測試與訂票使會員/訂單/票券/日誌筆數改變，不能把初始數當最終數。
座位 = 6 × (11×10×5 + 1×10×4)=3540；每班有 590 席，標準 550、商務 40。12 月 31 天每日 8 班（4 南、4 北）=248。
- 直達：0105 / 0112，5 站，共 62 班；台北→台中 47 分鐘。
- 半直達：0613、0667 / 0650、0682，8 站，共 124 班；台北→台中 58 分鐘。
- 站站停：0809 / 0814，12 站，共 62 班；台北→台中 73 分鐘。
StopOrder 依方向排序，並非直接用 StationID 比較行進方向。
票價以地理站序差 ABS(DestinationStationID-OriginStationID) × 模擬每段費率：
| 車種 | 標準 | 商務 |
|---|---:|---:|
| 直達 | 140 | 250 |
| 半直達 | 120 | 200 |
| 站站停 | 100 | 150 |
單位 NT$，非實際票價。

## 4. 最重要的 SQL：找空位與防止重複訂票
1. 用 TripStops 查合法起迄站（同班次、StartOrder < EndOrder）。
2. 從 Trips.TrainID 找該列車所有 Seats。
3. 找不到同 TripID、SeatID 且 Confirmed 的重疊車票，便是空位。
簡化核心（實際程式另有固定參數）：
```sql
SELECT S.SeatID, S.CarNumber, S.SeatNumber
FROM dbo.Seats S
WHERE S.TrainID = @TrainID
  AND NOT EXISTS (
      SELECT 1 FROM dbo.vw_ActiveTicketRanges V
      WHERE V.TripID = @TripID AND V.SeatID = S.SeatID
        AND V.StartOrder < @EndOrder AND V.EndOrder > @StartOrder
  );
```
半開區間：舊起 < 新迄 AND 舊迄 > 新起。台北→台中與台中→左營端點相接，不重疊。同座可以賣給不同不重疊區間。
只有車票 Confirmed 會占位。取消、Completed、NoShow 都屬非有效占位的課堂規則；不是正式高鐵驗票業務。

### 原子訂票（04）
Flask 驗證一張到四張不重複 SeatID，將 UserID 從 JWT 取得；SQL 使用 OPENJSON 解析固定欄位、檢查實際 TrainID、依 SeatID 固定順序取得交易級 sp_getapplock 鎖（HSR_V2_Seat:TripID:SeatID），才做重疊檢查。全部通過才 INSERT 一筆 Bookings + N 張 Tickets，遇衝突 THROW 51007 並 ROLLBACK。價格 SQL 計算；結果兩個 result sets，pyodbc nextset() 讀取。查座位時顯示的空位只是快照，最終必須於鎖內重查。
所有程式的寫入都透過業務程序，直接任意 SQL 修改 Tickets 不具同樣的應用程式鎖保證。

### 退票、四態、Trigger（04/05）
Confirmed → Completed / Cancelled / NoShow（三者不可逆）。
單票退票先鎖訂單再鎖座位，UPDATE 該票 Status=Cancelled。若仍有有效票，Booking.Status 不變；若全退，更新主訂單 Cancelled。整單取消更新所有仍 Confirmed 票券後更新主檔。管理員可完成或標記未搭乘，保留先退掉的歷史票，終態不可改回。
trg_Bookings_Audit：AFTER INSERT, UPDATE，inserted/deleted 比對前後狀態，合法新增/變更時 INSERT BookingAuditLog。新單必須 Confirmed；終態主檔不得留下有效車票；非法變更 THROW 51009。SET NOCOUNT ON、不回傳額外結果集，在同一交易提交或回滾。部分退一張但主檔不變時不新增主檔狀態變動稽核（不等於逐票稽核）。
本模擬允許管理員手動標記 Completed/NoShow，不限制實際車程已過。普通使用者透過 Token 只能操作自己的訂單。

## 5. SQL 功能、Views、Index
03 含 Q01–Q14：JOIN、LEFT JOIN、GROUP BY、HAVING、聚合、CTE/LEAD 逐區間上座率、資料完整性稽核。04/05 SQL 測試以唯一標記建立並清理該次測試資料，示範 DELETE 的有限用途，不刪除歷史正式訂單。
六個程序：usp_LockTripSeat、usp_CheckSeatConflict、usp_CreateBooking、usp_CancelTicket、usp_CancelBooking、usp_UpdateBookingStatus。
十個 View：
- vw_TripTimetable、vw_TripRoutes：時刻/合法區間，API 動態查詢。
- vw_TicketDetails、vw_BookingSummary：會員、管理員歷史與票數/營收。
- vw_ActiveTicketRanges、vw_TripSalesSummary：有效區間與每班統計。
- vw_DashboardKPI、vw_PopularRoutes、vw_ServiceTypeStats、vw_TopMembers：管理員營運分析。
基礎索引 3 個（Bookings.UserID、Tickets.BookingID、Tickets TripID/SeatID/Status），06 增加 4 個非叢集索引：
| Index | 主要 Key | 用途 |
|---|---|---|
| IX_Trips_ServiceDate_Status_Number | ServiceDate, TripStatus, TrainNumber | 日期/車次查詢 |
| IX_TripStops_Station_Trip | StationID, TripID | 起迄班次交集 |
| IX_Bookings_User_Date | UserID, BookingDate DESC, BookingID DESC | 我的訂單排序 |
| IX_Tickets_Status_Trip | Status, TripID | 有效車票與營收聚合 |
INCLUDE 欄位詳見 06_Indexes_V2.sql，減少回表讀取。
06_IndexBenchmark_V2.sql 用十萬筆暫存表比較 Heap 與非叢集索引、相同條件命中 80 筆、每階段熱機後 20 次、STATISTICS IO/TIME、實際執行計畫。實驗後刪除暫存表，十萬筆不是正式售票資料，不預設速度提升比；口試需使用自己 SSMS「訊息」的實測 logical reads 與時間。

## 6. Python / AI
Flask Blueprints public/auth/bookings/admin/ai → helpers 驗參數 → db.py pyodbc 參數化讀取或 EXEC → SQL Server → JSON。Waitress 處理 HTTP；JWT 由後端固定 key 簽發，驗證後查 DB 目前身分/角色。密碼採 PBKDF2 加鹽，前端不見雜湊。
AI 路徑：使用者文字 → Gemini 只回 action、origin、destination、date、preference → Python 驗證 enum/站名/日期 → SQL 固定查詢 View + 區間座位 → Python 排序與回覆。可推薦最快、最早、最晚、最便宜、最多標準空位。既有班次 API 獨立；LLM 無權寫入 DB，也不直接產生 SQL。這是真正 LLM 語意解析及資料庫查詢整合，不是向量 RAG，不聲稱 LLM 自行訓練。
