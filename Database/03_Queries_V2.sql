-- HSR V2 第三階段：進階 SQL 查詢（14 題、7 項驗收）
-- 先執行 V2 的 01、02；本檔僅讀取正式資料，不修改任何正式資料表。
-- SSMS 全檔 F5。Q01~Q14 的名稱顯示於「訊息」，結果依序顯示。
-- 票價與 02 一致：地理站序差 × 車種費率（標準/商務）。
-- 空位只判斷 Tickets.Status='Confirmed'；不依訂單主檔代替判斷。
-- 營收/常客示範口徑：Confirmed + Completed 車票；排除 Cancelled、NoShow。
USE [HSR_Booking_V2];
GO
SET NOCOUNT ON;
IF DB_NAME()<>N'HSR_Booking_V2' OR COL_LENGTH(N'dbo.Trips',N'ServiceType') IS NULL
    OR COL_LENGTH(N'dbo.Tickets',N'Status') IS NULL
BEGIN
    RAISERROR(N'請先切換到已建立的 V2 資料庫。',16,1);
    RETURN;
END;

-- 共用測試參數：12/05 的直達 0105 有種子車票，方便展示空位。
DECLARE @ServiceDate DATE='20261205', @TrainNumber VARCHAR(10)='0105';
DECLARE @OriginID INT=2, @DestinationID INT=7;
DECLARE @TripID INT, @StartOrder INT, @EndOrder INT;
SELECT @TripID=TripID FROM dbo.Trips
WHERE ServiceDate=@ServiceDate AND TrainNumber=@TrainNumber;
SELECT @StartOrder=StopOrder FROM dbo.TripStops WHERE TripID=@TripID AND StationID=@OriginID;
SELECT @EndOrder=StopOrder FROM dbo.TripStops WHERE TripID=@TripID AND StationID=@DestinationID;
IF @TripID IS NULL OR @StartOrder IS NULL OR @EndOrder IS NULL OR @StartOrder>=@EndOrder
BEGIN
    RAISERROR(N'共用參數無效，請檢查第二階段或日期及起迄站。',16,1);
    RETURN;
END;

-- Q01 全月班次（INNER JOIN）
PRINT N'Q01 全月班次 248 筆';
SELECT T.TripID,T.TrainNumber,T.ServiceDate,T.ServiceType,T.TripStatus,
       R.TrainID,R.TrainModel
FROM dbo.Trips T INNER JOIN dbo.Trains R ON R.TrainID=T.TrainID
ORDER BY T.ServiceDate,T.TrainNumber;

-- Q02 指定班次完整停靠時刻表（多表 JOIN）
PRINT N'Q02 指定班次沿途停靠站';
SELECT T.TripID,T.TrainNumber,T.ServiceType,P.StopOrder,P.StationID,S.StationName,
       CONVERT(CHAR(5),P.ArrivalTime,108) ArrivalTime,
       CONVERT(CHAR(5),P.DepartureTime,108) DepartureTime
FROM dbo.Trips T JOIN dbo.TripStops P ON P.TripID=T.TripID
JOIN dbo.Stations S ON S.StationID=P.StationID
WHERE T.TripID=@TripID
ORDER BY P.StopOrder;

-- Q03 起迄站班次查詢（對照 GET /api/trips）
-- 同一張 TripStops JOIN 兩次；不存在任何一站即不列出班次。
-- A.StopOrder < D.StopOrder 確認方向。票價依地理站序差，不依停靠站數。
-- NOT EXISTS：排除同班次、同座位、有效且區間重疊的車票。
DECLARE @Routes TABLE (
    TripID INT PRIMARY KEY,TrainNumber VARCHAR(10),ServiceDate DATE,
    ServiceType NVARCHAR(20),StopCount INT,DepartureTime DATETIME2,ArrivalTime DATETIME2,
    DurationMinutes INT,StandardPrice DECIMAL(10,2),BusinessPrice DECIMAL(10,2),
    AvailableSeats INT
);
INSERT INTO @Routes
SELECT T.TripID,T.TrainNumber,T.ServiceDate,T.ServiceType,SC.StopCount,
       A.DepartureTime,D.ArrivalTime,DATEDIFF(MINUTE,A.DepartureTime,D.ArrivalTime),
       ABS(@DestinationID-@OriginID)*CASE T.ServiceType WHEN N'直達' THEN 140 WHEN N'半直達' THEN 120 ELSE 100 END,
       ABS(@DestinationID-@OriginID)*CASE T.ServiceType WHEN N'直達' THEN 250 WHEN N'半直達' THEN 200 ELSE 150 END,
       Av.AvailableSeats
FROM dbo.Trips T
JOIN dbo.TripStops A ON A.TripID=T.TripID AND A.StationID=@OriginID
JOIN dbo.TripStops D ON D.TripID=T.TripID AND D.StationID=@DestinationID
CROSS APPLY (SELECT COUNT(*) StopCount FROM dbo.TripStops P WHERE P.TripID=T.TripID) SC
CROSS APPLY (
    SELECT COUNT(*) AvailableSeats FROM dbo.Seats S
    WHERE S.TrainID=T.TrainID AND NOT EXISTS (
        SELECT 1 FROM dbo.Tickets K
        JOIN dbo.TripStops KO ON KO.TripID=K.TripID AND KO.StationID=K.OriginStationID
        JOIN dbo.TripStops KD ON KD.TripID=K.TripID AND KD.StationID=K.DestinationStationID
        WHERE K.TripID=T.TripID AND K.SeatID=S.SeatID AND K.[Status]='Confirmed'
          AND KO.StopOrder<D.StopOrder AND KD.StopOrder>A.StopOrder
    )
) Av
WHERE T.ServiceDate=@ServiceDate AND T.TripStatus='Scheduled' AND A.StopOrder<D.StopOrder
  AND A.DepartureTime IS NOT NULL AND D.ArrivalTime IS NOT NULL;
PRINT N'Q03 台北至台中：車種、票價、時間與空位數';
SELECT TripID,TrainNumber,ServiceDate,ServiceType,StopCount,
       CONVERT(CHAR(5),DepartureTime,108) DepartureTime,
       CONVERT(CHAR(5),ArrivalTime,108) ArrivalTime,DurationMinutes,
       StandardPrice,BusinessPrice,AvailableSeats
FROM @Routes ORDER BY DepartureTime;

-- Q04 台北至苗栗（證明直達車不會被錯誤列出）
PRINT N'Q04 台北至苗栗，只列出實際停靠兩站且方向正確的車';
SELECT T.TripID,T.TrainNumber,T.ServiceType,
       CONVERT(CHAR(5),A.DepartureTime,108) DepartureTime,
       CONVERT(CHAR(5),D.ArrivalTime,108) ArrivalTime
FROM dbo.Trips T JOIN dbo.TripStops A ON A.TripID=T.TripID AND A.StationID=2
JOIN dbo.TripStops D ON D.TripID=T.TripID AND D.StationID=6
WHERE T.ServiceDate=@ServiceDate AND T.TripStatus='Scheduled' AND A.StopOrder<D.StopOrder
ORDER BY A.DepartureTime;

-- Q05 車廂艙等統計（GROUP BY）
PRINT N'Q05 每輛列車各艙等座位數';
SELECT T.TrainID,T.TrainModel,S.SeatClass,COUNT(*) SeatCount
FROM dbo.Trains T JOIN dbo.Seats S ON S.TrainID=T.TrainID
GROUP BY T.TrainID,T.TrainModel,S.SeatClass ORDER BY T.TrainID,S.SeatClass;

-- Q06 指定區間的座位圖資料（可用/已占，不只列空位）
-- 只有 Confirmed 票才占位。已取消的單張票不占位，即使主檔仍 Confirmed。
DECLARE @SeatMap TABLE (
    SeatID INT PRIMARY KEY,CarNumber INT,SeatNumber VARCHAR(10),
    SeatClass NVARCHAR(20),IsAvailable BIT
);
INSERT INTO @SeatMap
SELECT S.SeatID,S.CarNumber,S.SeatNumber,S.SeatClass,
       CAST(CASE WHEN EXISTS (
           SELECT 1 FROM dbo.Tickets K
           JOIN dbo.TripStops O ON O.TripID=K.TripID AND O.StationID=K.OriginStationID
           JOIN dbo.TripStops D ON D.TripID=K.TripID AND D.StationID=K.DestinationStationID
           WHERE K.TripID=T.TripID AND K.SeatID=S.SeatID AND K.[Status]='Confirmed'
             AND O.StopOrder<@EndOrder AND D.StopOrder>@StartOrder
       ) THEN 0 ELSE 1 END AS BIT)
FROM dbo.Trips T JOIN dbo.Seats S ON S.TrainID=T.TrainID
WHERE T.TripID=@TripID AND T.TripStatus='Scheduled';
PRINT N'Q06 1~12 車座位圖（1=可用；0=占用）';
SELECT SeatID,CarNumber,SeatNumber AS SeatLabel,SeatClass,IsAvailable
FROM @SeatMap ORDER BY CarNumber, SeatNumber;
PRINT N'Q06-2 各車廂剩餘座位';
SELECT CarNumber,SeatClass,COUNT(*) Capacity,
       SUM(CONVERT(INT,IsAvailable)) AvailableSeats,
       COUNT(*)-SUM(CONVERT(INT,IsAvailable)) OccupiedSeats
FROM @SeatMap GROUP BY CarNumber,SeatClass ORDER BY CarNumber;

-- Q07 全站訂單明細（多表 JOIN；每張車票一列，不回傳密碼）
PRINT N'Q07 訂單與車票明細';
SELECT B.BookingID,B.BookingDate,B.[Status] BookingStatus,U.UserID,U.UserName,U.Email,
       K.TicketID,K.[Status] TicketStatus,K.PassengerName,K.Price,
       T.TrainNumber,T.ServiceDate,T.ServiceType,O.StationName Origin,D.StationName Destination,
       S.CarNumber,S.SeatNumber AS SeatLabel
FROM dbo.Bookings B JOIN dbo.Users U ON U.UserID=B.UserID
JOIN dbo.Tickets K ON K.BookingID=B.BookingID JOIN dbo.Trips T ON T.TripID=K.TripID
JOIN dbo.Seats S ON S.SeatID=K.SeatID
JOIN dbo.Stations O ON O.StationID=K.OriginStationID
JOIN dbo.Stations D ON D.StationID=K.DestinationStationID
ORDER BY B.BookingID DESC,K.TicketID;

-- Q08 訂單彙總（LEFT JOIN，保留未訂票的管理員/會員）
-- 先依訂單彙總，避免同一筆主檔的多張車票造成訂單數重複。
PRINT N'Q08 每位會員的訂單數與消費';
;WITH PerBooking AS (
    SELECT B.BookingID,B.UserID,
           SUM(CASE WHEN K.[Status] IN ('Confirmed','Completed') THEN K.Price ELSE 0 END) EffectiveAmount
    FROM dbo.Bookings B LEFT JOIN dbo.Tickets K ON K.BookingID=B.BookingID
    GROUP BY B.BookingID,B.UserID
)
SELECT U.UserID,U.UserName,U.Email,U.[Role],COUNT(P.BookingID) BookingCount,
       COALESCE(SUM(P.EffectiveAmount),0) TotalSpent
FROM dbo.Users U LEFT JOIN PerBooking P ON P.UserID=U.UserID
GROUP BY U.UserID,U.UserName,U.Email,U.[Role]
ORDER BY TotalSpent DESC,U.UserID;

-- Q09 常客榜（HAVING，管理員 Dashboard 使用）
DECLARE @TopMembers TABLE (
    UserID INT PRIMARY KEY,UserName NVARCHAR(50),Email VARCHAR(100),
    BookingCount INT,TotalSpent DECIMAL(38,2)
);
INSERT INTO @TopMembers
SELECT U.UserID,U.UserName,U.Email,COUNT(DISTINCT B.BookingID),SUM(K.Price)
FROM dbo.Users U JOIN dbo.Bookings B ON B.UserID=U.UserID
JOIN dbo.Tickets K ON K.BookingID=B.BookingID
WHERE K.[Status] IN ('Confirmed','Completed')
GROUP BY U.UserID,U.UserName,U.Email
HAVING SUM(K.Price)>500;
PRINT N'Q09 消費超過 500 元的會員';
SELECT * FROM @TopMembers ORDER BY TotalSpent DESC,UserID;

-- Q10 Dashboard KPI（分開統計訂單和車票，避免 COUNT/SUM 被 JOIN 放大）
PRINT N'Q10 Dashboard 總營運指標';
SELECT B.TotalBookings,B.ConfirmedBookings,B.CompletedBookings,B.CancelledBookings,B.NoShowBookings,
       CAST(COALESCE(100.0*B.CancelledBookings/NULLIF(B.TotalBookings,0),0) AS DECIMAL(6,2)) CancelRatePercent,
       K.TotalActiveRevenue,K.TotalTicketsSold
FROM (
    SELECT COUNT(*) TotalBookings,
           COUNT(CASE WHEN [Status]='Confirmed' THEN 1 END) ConfirmedBookings,
           COUNT(CASE WHEN [Status]='Completed' THEN 1 END) CompletedBookings,
           COUNT(CASE WHEN [Status]='Cancelled' THEN 1 END) CancelledBookings,
           COUNT(CASE WHEN [Status]='NoShow' THEN 1 END) NoShowBookings
    FROM dbo.Bookings
) B CROSS JOIN (
    SELECT COALESCE(SUM(Price),0) TotalActiveRevenue,COUNT(*) TotalTicketsSold
    FROM dbo.Tickets WHERE [Status] IN ('Confirmed','Completed')
) K;

-- Q11 熱門路線、車種營收（GROUP BY、COUNT、SUM、ORDER BY）
PRINT N'Q11-1 熱門起迄站';
SELECT O.StationName Origin,D.StationName Destination,COUNT(*) TicketCount,SUM(K.Price) Revenue
FROM dbo.Tickets K JOIN dbo.Stations O ON O.StationID=K.OriginStationID
JOIN dbo.Stations D ON D.StationID=K.DestinationStationID
WHERE K.[Status] IN ('Confirmed','Completed')
GROUP BY O.StationName,D.StationName ORDER BY TicketCount DESC,Origin,Destination;
PRINT N'Q11-2 三種車種售票統計（即使沒有售票仍顯示）';
;WITH Types AS (SELECT DISTINCT ServiceType FROM dbo.Trips),
Sales AS (
    SELECT T.ServiceType,COUNT(*) TicketCount,SUM(K.Price) Revenue
    FROM dbo.Tickets K JOIN dbo.Trips T ON T.TripID=K.TripID
    WHERE K.[Status] IN ('Confirmed','Completed') GROUP BY T.ServiceType
)
SELECT V.ServiceType,COALESCE(S.TicketCount,0) TicketCount,COALESCE(S.Revenue,0) Revenue
FROM Types V LEFT JOIN Sales S ON S.ServiceType=V.ServiceType
ORDER BY TicketCount DESC,V.ServiceType;

-- Q12 訂單異動稽核（目前讀取第二階段種子日誌，Trigger 於後續安裝）
PRINT N'Q12 最近 10 筆訂單異動';
SELECT TOP (10) AuditID,BookingID,EventType,OldStatus,NewStatus,ChangedAt
FROM dbo.BookingAuditLog ORDER BY AuditID DESC;

-- Q13 逐區間上座率（CTE、LEAD 視窗函數、COUNT DISTINCT）
-- 同座位同一區間只計一次，依班次停站順序而不是 StationID。
PRINT N'Q13 指定班次逐區間占用率';
;WITH Segments AS (
    SELECT P.StopOrder,P.StationID,
           LEAD(P.StationID) OVER (ORDER BY P.StopOrder) NextStationID,
           LEAD(P.StopOrder) OVER (ORDER BY P.StopOrder) NextOrder
    FROM dbo.TripStops P WHERE P.TripID=@TripID
), ActiveTickets AS (
    SELECT K.SeatID,O.StopOrder StartOrder,D.StopOrder EndOrder
    FROM dbo.Tickets K
    JOIN dbo.TripStops O ON O.TripID=K.TripID AND O.StationID=K.OriginStationID
    JOIN dbo.TripStops D ON D.TripID=K.TripID AND D.StationID=K.DestinationStationID
    WHERE K.TripID=@TripID AND K.[Status]='Confirmed'
)
SELECT P.StopOrder,O.StationName Origin,D.StationName Destination,
       COUNT(DISTINCT K.SeatID) OccupiedSeats,C.Capacity,
       CAST(100.0*COUNT(DISTINCT K.SeatID)/NULLIF(C.Capacity,0) AS DECIMAL(6,2)) OccupancyPercent
FROM Segments P JOIN dbo.Stations O ON O.StationID=P.StationID
JOIN dbo.Stations D ON D.StationID=P.NextStationID
LEFT JOIN ActiveTickets K ON K.StartOrder<P.NextOrder AND K.EndOrder>P.StopOrder
CROSS JOIN (SELECT COUNT(*) Capacity FROM dbo.Seats S JOIN dbo.Trips T ON T.TrainID=S.TrainID
            WHERE T.TripID=@TripID) C
GROUP BY P.StopOrder,O.StationName,D.StationName,C.Capacity ORDER BY P.StopOrder;

-- Q14 資料完整性：三類違規數量應全部為 0。
DECLARE @Integrity TABLE (CheckName NVARCHAR(80),ViolationCount INT);
INSERT INTO @Integrity
SELECT N'座位不屬於該班次實體列車',COUNT(*)
FROM dbo.Tickets K JOIN dbo.Trips T ON T.TripID=K.TripID
JOIN dbo.Seats S ON S.SeatID=K.SeatID WHERE S.TrainID<>T.TrainID
UNION ALL
SELECT N'起迄站順序錯誤',COUNT(*)
FROM dbo.Tickets K JOIN dbo.TripStops O ON O.TripID=K.TripID AND O.StationID=K.OriginStationID
JOIN dbo.TripStops D ON D.TripID=K.TripID AND D.StationID=K.DestinationStationID
WHERE O.StopOrder>=D.StopOrder
UNION ALL
SELECT N'有效車票同座位重疊',COUNT(*)
FROM dbo.Tickets A JOIN dbo.Tickets B ON B.TripID=A.TripID AND B.SeatID=A.SeatID AND B.TicketID>A.TicketID
JOIN dbo.TripStops AO ON AO.TripID=A.TripID AND AO.StationID=A.OriginStationID
JOIN dbo.TripStops AD ON AD.TripID=A.TripID AND AD.StationID=A.DestinationStationID
JOIN dbo.TripStops BO ON BO.TripID=B.TripID AND BO.StationID=B.OriginStationID
JOIN dbo.TripStops BD ON BD.TripID=B.TripID AND BD.StationID=B.DestinationStationID
WHERE A.[Status]='Confirmed' AND B.[Status]='Confirmed'
  AND AO.StopOrder<BD.StopOrder AND AD.StopOrder>BO.StopOrder;
PRINT N'Q14 完整性稽核';
SELECT CheckName,ViolationCount FROM @Integrity;

-- 驗收（新初始化的種子資料、未新增訂單時的預期值）
-- 如日後有真實新訂單，測試 3、4 的固定座位數可能需調整。
DECLARE @CancelledTrip INT;
SELECT @CancelledTrip=TripID FROM dbo.Trips WHERE ServiceDate='20261224' AND TrainNumber='0105';
PRINT N'V2 第三階段驗收';
SELECT 1 TestNo,N'台北至台中有 4 班、3 種車種' TestName,
       CASE WHEN (SELECT COUNT(*) FROM @Routes)=4 AND (SELECT COUNT(DISTINCT ServiceType) FROM @Routes)=3
            THEN 'PASS' ELSE 'FAIL' END Result
UNION ALL SELECT 2,N'台北至苗栗只有站站停 0809',
       CASE WHEN (SELECT COUNT(*) FROM dbo.Trips T JOIN dbo.TripStops O ON O.TripID=T.TripID AND O.StationID=2
                         JOIN dbo.TripStops D ON D.TripID=T.TripID AND D.StationID=6
                    WHERE T.ServiceDate=@ServiceDate AND T.TripStatus='Scheduled' AND O.StopOrder<D.StopOrder)=1
             AND EXISTS(SELECT 1 FROM dbo.Trips T JOIN dbo.TripStops P ON P.TripID=T.TripID AND P.StationID=6
                        WHERE T.ServiceDate=@ServiceDate AND T.TrainNumber='0809')
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 3,N'直達 0105 原有 590 席、589 席空位',
       CASE WHEN (SELECT COUNT(*) FROM @SeatMap)=590
             AND (SELECT COUNT(*) FROM @SeatMap WHERE IsAvailable=1)=589
             AND (SELECT AvailableSeats FROM @Routes WHERE TrainNumber=@TrainNumber)=589
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 4,N'1 車 1A 為已占用、1B 可訂',
       CASE WHEN EXISTS(SELECT 1 FROM @SeatMap WHERE CarNumber=1 AND SeatNumber='1A' AND IsAvailable=0)
             AND EXISTS(SELECT 1 FROM @SeatMap WHERE CarNumber=1 AND SeatNumber='1B' AND IsAvailable=1)
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 5,N'取消的種子車票 12/24 0105 1A 不占位',
       CASE WHEN EXISTS(SELECT 1 FROM dbo.Tickets K JOIN dbo.Seats S ON S.SeatID=K.SeatID
                        WHERE K.TripID=@CancelledTrip AND S.CarNumber=1 AND S.SeatNumber='1A' AND K.[Status]='Cancelled')
             AND NOT EXISTS(SELECT 1 FROM dbo.Tickets K JOIN dbo.Seats S ON S.SeatID=K.SeatID
                        WHERE K.TripID=@CancelledTrip AND S.CarNumber=1 AND S.SeatNumber='1A' AND K.[Status]='Confirmed')
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 6,N'至少 2 位會員有效消費超過 500 元',
       CASE WHEN (SELECT COUNT(*) FROM @TopMembers)>=2 THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT 7,N'完整性稽核全部 0 筆',
       CASE WHEN NOT EXISTS(SELECT 1 FROM @Integrity WHERE ViolationCount<>0) THEN 'PASS' ELSE 'FAIL' END
ORDER BY TestNo;
GO
