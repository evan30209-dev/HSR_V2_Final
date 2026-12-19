# 高鐵線上訂票系統 V2｜前端 API 交接規格書

**版本：** V2，2026-12-17。以最終版 Flask routes、SQL Views 與預存程序的實際介面為準，取代 V1 文件及改版草稿。僅模擬高鐵，不含真實付款。前端組員可將本文件與完整交接包給開發工具作為規格，勿提供 .env。

## 1. 串接約定

- Base URL（與後端同機）：`http://127.0.0.1:5000`。前端程式建議統一呼叫相對路徑 `/api/...`，使用 Vite proxy。
- 所有 Request JSON 用 snake_case（小寫底線）；Response 資料欄位 PascalCase，例外：舊成功外層 `ok`、`data` 及錯誤 `error`、`code`。
- 舊有成功格式保留 `{"ok":true,"data":...}`；V2 新格式直接回傳 JSON 物件，**不可統一取 response.data 或 response.data.data**。請依下表。
- JSON request 使用 `Content-Type: application/json`。金額是兩位小數字串（例如 `"700.00"`），不是數字；車次字串保留開頭零（`"0105"`）。
- 所有 ID 為正整數（資料庫 INT）；路徑與 Query 可用 URL 字串，JSON body ID 必須是 JSON integer。樣例 ID 僅展示資料形狀，實際 TripID、SeatID、BookingID、TicketID 均來自前一個 API，不要硬編。
- ServiceDate 為 YYYY-MM-DD。Trips/Stops 的 DepartureTime、ArrivalTime 為 HH:MM（Stops 首站 ArrivalTime=null、末站 DepartureTime=null）；歷史訂單與 AI 班次日期時間為 ISO 8601 本地模擬時間（YYYY-MM-DDTHH:MM:SS，可能含小數秒，無時區尾碼）；Dashboard ChangedAt 為 YYYY-MM-DD HH:MM:SS。
- 所有範例均為示意，非即時票價、實際座位數或固定訂單數。模擬日期為 2026-12-01～2026-12-31，動態從 dates API 讀取，不依電腦今天日期自行新增班次。
- 在請求送出中禁用按鈕、顯示 loading。訂票/退票如逾時或無法確認結果，先 GET /api/bookings 核對，**不要盲目重送寫入**。AI 不需登入；可稍後重試 502／503，但不要自動無限重試。
- 本包未附正式公網部署及跨來源 CORS，Vite proxy 請見最後一節。

### 1.1 API 總覽（17 個 API 及一個根路徑）

| # | HTTP | Path | Request / Query | 權限 | 成功 HTTP / 格式 |
|---:|---|---|---|---|---|
| 1 | GET | /api/health | 無 | 公開 | 200 flat |
| 2 | GET | /api/stations | 無 | 公開 | 200 ok/data array |
| 3 | GET | /api/dates | 無 | 公開 | 200 ok/data array |
| 4 | GET | /api/trips | date, origin_id, destination_id | 公開 | 200 {Trips:[...]} |
| 5 | GET | /api/trips/{trip_id}/stops | path trip_id | 公開 | 200 flat |
| 6 | GET | /api/trips/{trip_id}/seats | path trip_id; origin_id, destination_id | 公開 | 200 ok/data object |
| 7 | POST | /api/register | name, email, password | 公開 | 201 ok/data object |
| 8 | POST | /api/login | email, password | 公開 | 200 flat |
| 9 | GET | /api/bookings | 無 | Bearer JWT | 200 ok/data array |
| 10 | POST | /api/bookings | trip_id, origin_station_id, destination_station_id, seats[] | Bearer JWT | 201 flat |
| 11 | POST | /api/bookings/{booking_id}/cancel | path booking_id; body 不需欄位 | Bearer JWT | 200 ok/data object |
| 12 | POST | /api/tickets/{ticket_id}/cancel | path ticket_id; body 不需欄位 | Bearer JWT | 200 flat |
| 13 | POST | /api/ai/chat | message | 公開 | 200 ok/data object |
| 14 | GET | /api/admin/dashboard | 無 | Admin JWT | 200 flat |
| 15 | GET | /api/admin/bookings | 選填 status, train_number, service_date, email | Admin JWT | 200 {Bookings:[...]} |
| 16 | PATCH | /api/admin/bookings/{booking_id}/status | path booking_id; status | Admin JWT | 200 flat |
| 17 | PATCH | /api/admin/ai-toggle | enabled（JSON boolean） | Admin JWT | 200 flat |

額外根路徑 `GET /`（無參數、公開）回傳 200 `{"Service":"HSR Booking API V2","Health":"/api/health"}`。
不存在的舊路由 `/api/ai/recommend` 應回 404，V2 不用 1-NN。未提供 /api/me、/api/admin/trips、saved passengers 或自動扣款 API。

## 2. 公開查詢 API

### 2.1 GET /api/health
無 request body/query。
```json
{"Status":"ok","Database":"HSR_Booking_V2","StationCount":12,"TripCount":248,"SeatCount":3540,"LLMEnabled":true,"DailyLLMUsage":0,"DailyLLMLimit":100}
```
前端可顯示連線狀態與 AI 開關／額度，false 不代表一般訂票故障，也不代表 AI key 已驗證成功。

### 2.2 GET /api/stations
無 request body/query。回傳站序（南港至左營）。
```json
{"ok":true,"data":[{"StationID":1,"StationName":"南港"},{"StationID":2,"StationName":"台北"},{"StationID":3,"StationName":"板橋"},{"StationID":4,"StationName":"桃園"},{"StationID":5,"StationName":"新竹"},{"StationID":6,"StationName":"苗栗"},{"StationID":7,"StationName":"台中"},{"StationID":8,"StationName":"彰化"},{"StationID":9,"StationName":"雲林"},{"StationID":10,"StationName":"嘉義"},{"StationID":11,"StationName":"台南"},{"StationID":12,"StationName":"左營"}]}
```

### 2.3 GET /api/dates
無 request body/query。以下只示意兩筆，正常 31 天。
```json
{"ok":true,"data":[{"ServiceDate":"2026-12-01"},{"ServiceDate":"2026-12-02"}]}
```
日期選單由後端回傳產生，不自行禁用過去模擬日。

### 2.4 GET /api/trips
Request：`GET /api/trips?date=2026-12-30&origin_id=2&destination_id=7`。三項必填；不同起迄站。南北方向由班次 StopOrder 判斷，不要在前端硬性限制 origin_id < destination_id。無符合班次回 200 `{"Trips":[]}`。
```json
{"Trips":[{"TripID":233,"TrainNumber":"0105","ServiceDate":"2026-12-30","ServiceType":"直達","StopCount":5,"DepartureTime":"08:00","ArrivalTime":"08:47","DurationMinutes":47,"StandardPrice":"700.00","BusinessPrice":"1250.00","AvailableSeats":590}]}
```
TripID、AvailableSeats 僅示例。AvailableSeats 是該乘車區間所有車廂空位數，不是整趟車的獨立庫存。StopCount 是全班次停靠站數。ServiceType：直達、半直達、站站停。台北→苗栗只會找到南下站站停 0809。

### 2.5 GET /api/trips/{trip_id}/stops
Request：`GET /api/trips/233/stops`。TripID 來自 Trips。
```json
{"TripID":233,"TrainNumber":"0105","ServiceType":"直達","Stops":[{"StopOrder":1,"StationID":1,"StationName":"南港","ArrivalTime":null,"DepartureTime":"07:50"},{"StopOrder":2,"StationID":2,"StationName":"台北","ArrivalTime":"07:58","DepartureTime":"08:00"},{"StopOrder":3,"StationID":3,"StationName":"板橋","ArrivalTime":"08:08","DepartureTime":"08:10"},{"StopOrder":4,"StationID":7,"StationName":"台中","ArrivalTime":"08:47","DepartureTime":"08:50"},{"StopOrder":5,"StationID":12,"StationName":"左營","ArrivalTime":"09:35","DepartureTime":null}]}
```
班次不存在 404 TRIP_NOT_FOUND。StopOrder 以乘車方向排序，北上順序反轉。

### 2.6 GET /api/trips/{trip_id}/seats
Request：`GET /api/trips/233/seats?origin_id=2&destination_id=7`。兩個 Query 參數必填。示例陣列只展示兩席；正常完整班次有 590 筆座位。
```json
{"ok":true,"data":{"TripID":233,"OriginStationID":2,"DestinationStationID":7,"TotalAvailable":589,"StandardPrice":"700.00","BusinessPrice":"1250.00","Seats":[{"SeatID":1,"CarNumber":1,"SeatNumber":"1A","SeatClass":"標準車廂","Available":false},{"SeatID":2,"CarNumber":1,"SeatNumber":"1B","SeatClass":"標準車廂","Available":true}]}}
```
每個班次實體列車 12 車廂，各 10 排。標準 1–5、7–12 車：A/B/C 走道 D/E；第 6 車商務 A/C 走道 D/E，沒有 B。依 Seats 回傳動態繪製，不造座位 ID。Available 是 JSON boolean。選擇 1–4 席，禁止重複或 Available=false；由後端交易再確認。非法班次區間 404 ROUTE_NOT_FOUND。

## 3. 會員與身分驗證

### 3.1 POST /api/register
```json
{"name":"測試會員","email":"new@example.com","password":"YourDemo123!"}
```
201：
```json
{"ok":true,"data":{"UserID":5,"UserName":"測試會員","Email":"new@example.com"}}
```
name 1–50、email <=100（ASCII email）、password 8–128 UTF-16 code units，禁止控制字元。Email 轉小寫且唯一，重複 409 EMAIL_EXISTS。新註冊一律 User，即使送 role=Admin 也不會提升權限。註冊後需再登入。

### 3.2 POST /api/login
```json
{"email":"test@example.com","password":"Demo1234!"}
```
200：
```json
{"Token":"<JWT 範例佔位符>","ExpiresIn":86400,"User":{"UserID":2,"UserName":"王小明","Email":"test@example.com","Role":"User"}}
```
Admin 登入同介面，Role 為 Admin。錯誤帳密回 HTTP 401 INVALID_LOGIN。密碼存 PBKDF2-SHA256 加鹽雜湊（600000 iterations），不回傳雜湊。

### 3.3 Token 使用
後續會員／管理員請求 header：
```http
Authorization: Bearer <login 回傳的 Token>
Content-Type: application/json
```
JWT HS256、效期 24 小時（86400 秒）；固定後端 JWT secret 使同電腦重啟仍可驗證未到期 Token；不同電腦的 key 不互通。先驗證 JWT 再從 DB 查目前 UserID/Role，UI 顯示 Role 不等於真正權限。401 清除登入狀態並提示重新登入；403 顯示權限不足，不需登出正常使用者。前端不傳 user_id 來指定訂單所有權。課堂頁面可暫存 token 於記憶體/sessionStorage，勿把它寫入程式或 log。無 /api/me 或 refresh token；登出清除前端 token/user。

模擬帳號：一般會員 test@example.com、demo2@example.com、demo3@example.com，共用示範密碼 Demo1234!；管理員 admin@example.com，示範密碼 Admin1234!。僅本機測試，不對外開放。

## 4. 訂票及退票 API

### 4.1 POST /api/bookings（Bearer）
Request：一筆訂單同一班次、同一起迄站，可選 1–4 個不重複有效 SeatID，每席一個乘客名（1–50 字元）。
```json
{"trip_id":233,"origin_station_id":2,"destination_station_id":7,"seats":[{"seat_id":2,"passenger_name":"王小明"},{"seat_id":3,"passenger_name":"陳小華"}]}
```
201：
```json
{"BookingID":101,"Status":"Confirmed","TotalAmount":"1400.00","TicketCount":2,"Tickets":[{"TicketID":201,"SeatID":2,"CarNumber":1,"SeatLabel":"1B","PassengerName":"王小明","Price":"700.00","Status":"Confirmed"},{"TicketID":202,"SeatID":3,"CarNumber":1,"SeatLabel":"1C","PassengerName":"陳小華","Price":"700.00","Status":"Confirmed"}]}
```
注意：建立訂單回傳票券欄位是 SeatLabel，不是 SeatNumber；詳情查詢兩者都有。前端不能提交可信價格，後端依車種、地理站序差及 SeatClass 計價。任何一席衝突會使整筆交易 ROLLBACK，不會部分成功。
典型 409：
```json
{"error":"座位已被預訂，整筆訂單未成立，請重新選位","code":"SQL_51007","ConflictSeatID":2}
```
ConflictSeatID 在 SQL 可提取時才附帶（做 optional）。收到衝突重抓 seats API、保留仍空的其他選擇並請用戶重新確認，不要直接重送。

### 4.2 GET /api/bookings（Bearer）
無 request body/query。只回自己的訂單、依 BookingDate DESC, BookingID DESC 排序，所有歷史票券保留。空清單：`{"ok":true,"data":[]}`。下面示範一張仍有效車票。
```json
{"ok":true,"data":[{"BookingID":101,"BookingDate":"2026-12-17T19:00:00","BookingStatus":"Confirmed","Status":"Confirmed","TotalTickets":1,"ActiveTickets":1,"CompletedTickets":0,"CancelledTickets":0,"NoShowTickets":0,"OriginalAmount":"700.00","ConfirmedTicketAmount":"700.00","EffectiveAmount":"700.00","Tickets":[{"BookingID":101,"TicketID":201,"PassengerName":"王小明","TripID":233,"TrainNumber":"0105","ServiceDate":"2026-12-30","ServiceType":"直達","OriginStationID":2,"OriginStation":"台北","DestinationStationID":7,"DestinationStation":"台中","DepartureTime":"2026-12-30T08:00:00","ArrivalTime":"2026-12-30T08:47:00","SeatID":2,"CarNumber":1,"SeatNumber":"1B","SeatLabel":"1B","SeatClass":"標準車廂","Price":"700.00","TicketStatus":"Confirmed","Status":"Confirmed"}]}]}
```
狀態四種：Confirmed（有效）、Completed（已完成）、Cancelled（已取消）、NoShow（未搭乘）。前端可以自定中文標籤但不可改送英文枚舉值。訂單狀態和票券狀態各自顯示；部分退票時主訂單可仍 Confirmed。
OriginalAmount：所有原始票面金額（包含歷史退票）。
ConfirmedTicketAmount：仍 Confirmed 的票面金額。
EffectiveAmount：Confirmed + Completed 的票面金額（模擬營收）。
ActiveTickets 只數 Confirmed；TotalTickets 包含所有歷史票，其他票數按狀態。

### 4.3 POST /api/tickets/{ticket_id}/cancel（Bearer）
Request：`POST /api/tickets/201/cancel`；無 body 欄位必要（可傳 {}）。只允許本人仍 Confirmed 車票。假設原訂單 2 張，退其中一張：
```json
{"TicketID":201,"TicketStatus":"Cancelled","BookingID":101,"BookingStatus":"Confirmed","RemainingActiveTickets":1,"ConfirmedTicketAmount":"700.00"}
```
最後一張退掉時 RemainingActiveTickets=0、BookingStatus=Cancelled、ConfirmedTicketAmount="0.00"。退票後重新 GET /api/bookings。已終態回 400 INVALID_STATUS_TRANSITION，他人或不存在 404 SQL_51008。

### 4.4 POST /api/bookings/{booking_id}/cancel（Bearer）
Request：`POST /api/bookings/101/cancel`；可送 {}。一次取消所有仍 Confirmed 的車票，不重複取消已退票的歷史記錄。
```json
{"ok":true,"data":{"BookingID":101,"BookingStatus":"Cancelled","CancelledTickets":1,"Result":"訂單已取消"}}
```
CancelledTickets 是本次更新的票數。取消後重抓訂單。取消屬業務軟刪除（UPDATE Status），並非 DELETE。

## 5. Gemini AI 智慧助理

### 5.1 POST /api/ai/chat（公開）
```json
{"message":"2026-12-30 台北到台中，我想搭車程最短的車"}
```
message 1–300 UTF-16 字元、單一字串，不支援多輪記憶。以下示意推薦結果：
```json
{"ok":true,"data":{"Model":"gemini-3.5-flash-lite","Source":"SQL Server","Status":"recommended","Intent":"fastest","Preference":"最短車程","OriginStation":"台北","DestinationStation":"台中","ServiceDate":"2026-12-30","AvailableDates":["2026-12-01","2026-12-30","2026-12-31"],"Recommendation":{"TripID":233,"TrainNumber":"0105","ServiceDate":"2026-12-30","OriginStationID":2,"DestinationStationID":7,"OriginStation":"台北","DestinationStation":"台中","DepartureTime":"2026-12-30T08:00:00","ArrivalTime":"2026-12-30T08:47:00","TravelMinutes":47,"DurationMinutes":47,"ServiceType":"直達","StopCount":5,"StandardPrice":"700.00","BusinessPrice":"1250.00","AvailableSeats":590,"AvailableStandardSeats":550},"Candidates":[{"TripID":233,"TrainNumber":"0105","ServiceDate":"2026-12-30","OriginStationID":2,"DestinationStationID":7,"OriginStation":"台北","DestinationStation":"台中","DepartureTime":"2026-12-30T08:00:00","ArrivalTime":"2026-12-30T08:47:00","TravelMinutes":47,"DurationMinutes":47,"ServiceType":"直達","StopCount":5,"StandardPrice":"700.00","BusinessPrice":"1250.00","AvailableSeats":590,"AvailableStandardSeats":550}],"Reply":"2026-12-30 台北到台中，依最短車程推薦 0105 車次，08:00 出發、08:47 抵達，車程 47 分鐘，標準票價 NT$ 700.00，目前區間有 550 個可用標準座位。","Notice":"本系統使用模擬時刻與票價；座位須於正式訂票時重新確認。LLM 不會代為訂票。"}}
```
AvailableDates 範例省略部分日期；Candidates 實際可有多筆。AvailableStandardSeats 是標準車廂，不含第 6 車；AvailableSeats 含所有車廂。AI 只推薦有標準空位的班次。Intent 可為 fastest（最短車程）、earliest（最早出發）、latest（最晚出發）、cheapest（最低票價）、most_seats（最多空位）。未明示偏好採 earliest；同分依出發時間等規則穩定排序。未指定日期採該起迄區間最早模擬日；指定日期不存在不自動換日。AI 回覆由真實模擬 SQL 結果組成，不讓 LLM 自由給車次時間或票價。

HTTP 200 的 Status：
- recommended：Recommendation 物件及 Candidates 陣列；顯示推薦魔法按鈕「選位」時帶 Recommendation.TripID、OriginStationID、DestinationStationID 進 seats API。
- no_service：指定日期/區間無班次或無標準座位。
- clarify：站名缺少、相同、無效或日期模糊。
- help / unsupported：說明可查範圍；不代訂票、付款或取消。

非 recommended 的 Recommendation=null、Candidates=[]。例（可用日期欄僅示範部分）：
```json
{"ok":true,"data":{"Model":"gemini-3.5-flash-lite","Source":"SQL Server","Status":"no_service","Intent":"earliest","Preference":"最早出發","OriginStation":"台北","DestinationStation":"台中","ServiceDate":"2027-01-01","AvailableDates":["2026-12-01","2026-12-31"],"Recommendation":null,"Candidates":[],"Reply":"這天沒有模擬班次。可查詢日期：2026-12-01、2026-12-31","Notice":"本系統使用模擬時刻與票價；座位須於正式訂票時重新確認。LLM 不會代為訂票。"}}
```
AI key 僅後端本機保存，使用前注意費用；UI 應提示不要送出私人資料，Reply 和 Notice 當純文字呈現，不當 HTML 注入。不應送 token、乘客、訂單、密碼。若 LLMEnabled=false，停用 AI 查詢按鈕或顯示友善提示，仍能用一般班次查詢。
AI 受台灣日期跨日歸零的記憶體上限（預設 100）及 2 個同時外部呼叫槽保護；上游失敗也計一次嘗試。重啟伺服器重置為 0 並依是否有 key 決定開關。HTTP 502 可能是暫時性的上游問題，不需重建 SQL。前端應顯示可先使用一般查詢的提示、避免自動無限重試。

## 6. 管理員 API（四支均需 Admin JWT）

### 6.1 GET /api/admin/dashboard
無 query/body。以下數值只示意型別與結構，不是驗收時實際 KPI。
```json
{"KPI":{"TotalBookings":24,"ConfirmedBookings":14,"CompletedBookings":5,"CancelledBookings":4,"NoShowBookings":1,"CancelRatePercent":16.67,"TotalActiveRevenue":"24800.00","TotalTicketsSold":35},"PopularRoutes":[{"Origin":"台北","Destination":"台中","TicketCount":10,"Revenue":"7000.00"}],"ServiceTypeStats":[{"ServiceType":"直達","TicketCount":10,"Revenue":"7000.00"},{"ServiceType":"半直達","TicketCount":15,"Revenue":"12000.00"},{"ServiceType":"站站停","TicketCount":10,"Revenue":"5800.00"}],"TopMembers":[{"UserID":2,"UserName":"王小明","Email":"test@example.com","BookingCount":5,"TotalSpent":"3500.00"}],"RecentAuditLogs":[{"AuditID":35,"BookingID":101,"EventType":"StatusChanged","OldStatus":"Confirmed","NewStatus":"Completed","ChangedAt":"2026-12-17 19:00:00"}],"AIStatus":{"LLMEnabled":true,"DailyLLMUsage":5,"DailyLLMLimit":100}}
```
CancelRatePercent 是數字（取消整單數/所有訂單數 ×100），不是貨幣；TotalActiveRevenue 及 Revenue 是 Confirmed+Completed 車票金額，排除 Cancelled/NoShow。TotalTicketsSold 使用相同狀態。PopularRoutes 依售票數 DESC；ServiceTypeStats 包含三種車種，零售票仍保留；TopMembers 依 TotalSpent DESC 且 HAVING SUM(Price)>500（不包含取消與未搭乘票）。RecentAuditLogs 取最新 10 筆，EventType 為 Created（OldStatus=null）或 StatusChanged。行銷、儀表板金額均為模擬，不是金流。
注意：售出票數可能因同座位區間共用而超過物理容量，不應直接稱為上座率。

### 6.2 GET /api/admin/bookings
Request（全選填；可組合）：
`GET /api/admin/bookings?status=Confirmed&train_number=0105&service_date=2026-12-30&email=test`
- status：Confirmed / Completed / Cancelled / NoShow。
- train_number：1–10 位數字字串，保留前導零。
- service_date：YYYY-MM-DD。
- email：不分大小寫子字串搜尋，ASCII <=100。所有條件 AND；車次及日期需同一張票符合；找出匹配訂單後保留其完整 Tickets。
```json
{"Bookings":[{"BookingID":101,"UserID":2,"UserName":"王小明","Email":"test@example.com","BookingDate":"2026-12-17T19:00:00","BookingStatus":"Confirmed","Status":"Confirmed","TotalTickets":1,"ActiveTickets":1,"CompletedTickets":0,"CancelledTickets":0,"NoShowTickets":0,"OriginalAmount":"700.00","ConfirmedTicketAmount":"700.00","EffectiveAmount":"700.00","TotalAmount":"700.00","TripID":233,"TrainNumber":"0105","ServiceDate":"2026-12-30","ServiceType":"直達","OriginStationID":2,"OriginStation":"台北","DestinationStationID":7,"DestinationStation":"台中","DepartureTime":"2026-12-30T08:00:00","ArrivalTime":"2026-12-30T08:47:00","Tickets":[{"BookingID":101,"TicketID":201,"PassengerName":"王小明","TripID":233,"TrainNumber":"0105","ServiceDate":"2026-12-30","ServiceType":"直達","OriginStationID":2,"OriginStation":"台北","DestinationStationID":7,"DestinationStation":"台中","DepartureTime":"2026-12-30T08:00:00","ArrivalTime":"2026-12-30T08:47:00","SeatID":2,"CarNumber":1,"SeatNumber":"1B","SeatLabel":"1B","SeatClass":"標準車廂","Price":"700.00","TicketStatus":"Confirmed","Status":"Confirmed"}]}]}
```
BookingID DESC，無資料 `{"Bookings":[]}`。TotalAmount 等於 OriginalAmount（歷史票面）；若顯示有效營收，用 EffectiveAmount。管理員回傳頂層也含第一張票的路線欄位；若無車票可能為 null，Tickets 為 []。

### 6.3 PATCH /api/admin/bookings/{booking_id}/status
Request：
```json
{"status":"Completed"}
```
允許 Confirmed → Completed / Cancelled / NoShow，已終態不可逆回 Confirmed 或轉其他終態。只更新原本 Confirmed 的票；已 Cancelled 的票保留。Cancelled 走同一個取消訂單程序。
```json
{"BookingID":101,"OldStatus":"Confirmed","NewStatus":"Completed","Message":"訂單狀態已更新為 Completed"}
```
非法轉換 400 INVALID_STATUS_TRANSITION。前端按鈕只對 Confirmed 訂單提供終態選項並二次確認；成功後刷新訂單、Dashboard、必要時刷新座位。

### 6.4 PATCH /api/admin/ai-toggle
Request：`{"enabled":false}`（只能 boolean）。
```json
{"LLMEnabled":false,"DailyLLMUsage":5,"DailyLLMLimit":100,"Message":"Gemini AI 助理已暫停服務"}
```
開啟送 true，回對應 Message。關閉後新 AI 請求回 503 LLM_DISABLED（不消耗外部呼叫次數）；已送出的在途請求可能完成。重啟重置開關和用量；顯示後端回傳狀態，不僅修改本機 toggle。沒有配置 key 即使開啟也不能成功發外部請求。

## 7. 錯誤格式（所有 API 統一）

```json
{"error":"權限不足，僅限管理員存取","code":"FORBIDDEN"}
```
特殊衝突可能額外包含 ConflictSeatID。以 HTTP status + code 處理，不用中文字串比對；不可假設錯誤有 ok/data。

| HTTP | code | 前端處理 |
|---:|---|---|
| 400 | BAD_REQUEST | 檢查 query/body、日期、ID、email、名稱、座位數、enabled |
| 400 | SQL_51001 | 座位或班次不合法 |
| 400 | SQL_51002 | 起迄站未停靠或方向錯誤 |
| 400 | SQL_51005 | 座位資料不合法（一筆 1–4 席） |
| 400 | INVALID_STATUS_TRANSITION | 已終態／非法狀態轉換；刷新訂單 |
| 401 | INVALID_LOGIN | 登入帳密錯誤 |
| 401 | UNAUTHORIZED | JWT 無效、過期、未登入、使用者不存在；重新登入 |
| 403 | FORBIDDEN | 非 Admin，拒絕管理員操作 |
| 404 | TRIP_NOT_FOUND | 班次不存在 |
| 404 | ROUTE_NOT_FOUND | 區間不合法或不可售 |
| 404 | SQL_51008 | 不存在的或不屬於本人的訂單／車票 |
| 404 | HTTP_404 | 路由不存在 |
| 405 | HTTP_405 | HTTP 方法錯誤 |
| 409 | EMAIL_EXISTS | email 已註冊 |
| 409 | SQL_51006 | 班次不存在或未開放 |
| 409 | SQL_51007 | 座位區間衝突；整單失敗，重抓座位 |
| 413 | HTTP_413 | 請求過大（上限 32768 bytes；AI message 另有限制） |
| 429 | LLM_QUOTA_EXCEEDED | 本機每日外部呼叫上限；改用一般班次查詢 |
| 429 | LLM_QUOTA | Gemini 上游額度／速率限制 |
| 429 | LLM_BUSY | AI 兩個並行槽已滿 |
| 502 | LLM_UPSTREAM / LLM_BAD_RESPONSE | 上游失敗或解析不完整，稍後手動重試 |
| 503 | LLM_DISABLED | 管理員已關閉 AI |
| 503 | LLM_NOT_CONFIGURED / LLM_CONFIG | 缺少 key 或模型、權限、請求設定問題 |
| 503 | LLM_NETWORK | Gemini 網路或逾時 |
| 503 | SQL_51003 / DATABASE_BUSY | SQL 鎖或死結；先核對訂單再重試 |
| 503 | DATABASE_UNAVAILABLE | DB 連線/操作逾時；先核對訂單 |
| 500 | NO_RESULT / DATABASE_ERROR / INTERNAL_ERROR | 顯示友善提示；聯絡後端；先核對寫入結果 |

其他 HTTPException 使用 HTTP_{status}。前端不應顯示本機 stack trace、SQL 密碼、JWT 或金鑰。

## 8. 前端實作流程及 Vite 代理

### 8.1 開發環境
前端和後端同機時（沒有限制使用何種前端框架，以下是 Vite 示意）：
```ts
import { defineConfig } from 'vite'
// 合併到既有 vite.config.ts，保留現有 plugins。
export default defineConfig({
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:5000', changeOrigin: true }
    }
  }
})
```
若組員與後端不同台，才依 README 的可信區網操作將 target 改成後端 LAN IP。迴圈選擇日期/車次、查詢座位，使用真正 API，移除 mock 開關或切 false。不要在 VITE_ 變數放 Gemini key。

### 8.2 Fetch 參考（保留各 API 的不同成功形狀）
```ts
async function api(path: string, options: RequestInit = {}, token?: string) {
  const headers = new Headers(options.headers)
  if (options.body != null) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', 'Bearer ' + token)
  const response = await fetch(path, { ...options, headers })
  const value = await response.json()
  if (!response.ok) {
    // UI 統一處理 HTTP status + value.code
    throw { status: response.status, ...value }
  }
  return value
}

const route = await api('/api/trips?date=2026-12-30&origin_id=2&destination_id=7')
const trips = route.Trips
const stations = (await api('/api/stations')).data
// 登入成功取 Token / User，不是 value.data.Token。
```

### 8.3 驗收用操作順序（分工）
1. 連線 health，載入 12 站、31 天。
2. 一般會員註冊登入，測試角色與過期/缺 token。
3. 台北至台中查詢 4 班、三種車種；台北到苗栗只有 0809；展開 stops。
4. 12 車廂座位格 590 席、第 6 車不出現 B 座；Available 正確；選 1–4 席。
5. 兩張票原子訂單：送出不傳票價、不傳 user_id。
6. 同區間已選座位收到 409 後重新抓座位；非重疊相鄰區間允許同座。
7. 我的訂單顯示票券狀態；退單張保留其他；退最後一張／整單取消。
8. 普通會員管理員 API 收 403；登入管理員查 Dashboard、訂單篩選，合法終態更新及非法拒絕。
9. AI 以最快／最便宜／苗栗查詢展示真實模擬結果，推薦一鍵跳轉選位；關閉 AI 或用量滿時顯示替代班次查詢。
10. 示範 /api/health、錯誤提示、Loading/禁連點、模擬非官方/無金流聲明、行程日期與車次前導零。
前端視覺、互動與跨機聯調由組員完成；後端負責提供可運作 API、協助聯調。詳見 README 啟動流程及 Verification 測試限制。
