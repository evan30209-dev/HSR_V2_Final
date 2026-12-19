-- HSR V2 第六階段 A：10 個檢視表、12 項驗收
-- 先完成 01~05；本檔只部署 View，不修改正式資料。
-- 普通 View 儲存 SQL 定義，查詢時取得最新資料；不接受參數。
-- 營收口徑沿用 03：Confirmed + Completed，有效占位只計 Confirmed。
-- API 會以 UserID 或 Admin 權限控制資料範圍；View 不是登入/授權機制。
USE [HSR_Booking_V2];
GO
SET NOCOUNT ON;
IF DB_NAME()<>N'HSR_Booking_V2' OR COL_LENGTH(N'dbo.Trips',N'ServiceType') IS NULL
 OR COL_LENGTH(N'dbo.Tickets',N'Status') IS NULL OR COL_LENGTH(N'dbo.Users',N'Role') IS NULL
 OR OBJECT_ID(N'dbo.usp_UpdateBookingStatus',N'P') IS NULL
BEGIN
    RAISERROR(N'請先完成 V2 第一至第五階段。',16,1);
    RETURN;
END;
IF @@TRANCOUNT<>0
BEGIN
    RAISERROR(N'請先結束外部交易。',16,1);
    RETURN;
END;
SET IMPLICIT_TRANSACTIONS OFF;
SET XACT_ABORT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;

BEGIN TRY
    BEGIN TRANSACTION;
    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_TripTimetable
AS
-- 一列 = 某班次的某停靠站；由 API 依 TripID 篩選並依 StopOrder 排序。
SELECT T.TripID,T.TrainID,T.TrainNumber,T.ServiceDate,T.ServiceType,T.TripStatus,
       R.TrainModel,P.StationID,S.StationName,P.StopOrder,P.ArrivalTime,P.DepartureTime
FROM dbo.Trips T JOIN dbo.Trains R ON R.TrainID=T.TrainID
JOIN dbo.TripStops P ON P.TripID=T.TripID
JOIN dbo.Stations S ON S.StationID=P.StationID;';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_TripRoutes
AS
-- 一列 = 某班次的一組合法起迄站。站序決定方向；票價依地理站序差。
WITH StopCounts AS (
    SELECT TripID,COUNT(*) StopCount FROM dbo.TripStops GROUP BY TripID
)
SELECT T.TripID,T.TrainID,T.TrainNumber,T.ServiceDate,T.ServiceType,T.TripStatus,C.StopCount,
       A.StationID OriginStationID,O.StationName OriginStation,
       D.StationID DestinationStationID,Z.StationName DestinationStation,
       A.StopOrder StartOrder,D.StopOrder EndOrder,A.DepartureTime,D.ArrivalTime,
       DATEDIFF(MINUTE,A.DepartureTime,D.ArrivalTime) DurationMinutes,
       CAST(ABS(D.StationID-A.StationID)*CASE T.ServiceType
                 WHEN N''直達'' THEN 140 WHEN N''半直達'' THEN 120 ELSE 100 END AS DECIMAL(10,2)) StandardPrice,
       CAST(ABS(D.StationID-A.StationID)*CASE T.ServiceType
                 WHEN N''直達'' THEN 250 WHEN N''半直達'' THEN 200 ELSE 150 END AS DECIMAL(10,2)) BusinessPrice
FROM dbo.Trips T JOIN dbo.TripStops A ON A.TripID=T.TripID
JOIN dbo.TripStops D ON D.TripID=T.TripID AND A.StopOrder<D.StopOrder
JOIN dbo.Stations O ON O.StationID=A.StationID
JOIN dbo.Stations Z ON Z.StationID=D.StationID
JOIN StopCounts C ON C.TripID=T.TripID
WHERE T.TripStatus=''Scheduled'' AND A.DepartureTime IS NOT NULL AND D.ArrivalTime IS NOT NULL;';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_TicketDetails
AS
-- 一列 = 一張車票，保留終態歷史。不得直接對外公開；會員 API 需以 UserID 篩選。
SELECT B.BookingID,B.UserID,U.UserName,U.Email,B.BookingDate,B.[Status] BookingStatus,
       K.TicketID,K.PassengerName,K.TripID,T.TrainNumber,T.ServiceDate,T.ServiceType,
       K.SeatID,S.CarNumber,S.SeatNumber,S.SeatClass,
       K.OriginStationID,O.StationName OriginStation,K.DestinationStationID,D.StationName DestinationStation,
       A.DepartureTime,Z.ArrivalTime,K.Price,K.[Status] TicketStatus
FROM dbo.Tickets K JOIN dbo.Bookings B ON B.BookingID=K.BookingID
JOIN dbo.Users U ON U.UserID=B.UserID JOIN dbo.Trips T ON T.TripID=K.TripID
JOIN dbo.Seats S ON S.SeatID=K.SeatID
JOIN dbo.Stations O ON O.StationID=K.OriginStationID
JOIN dbo.Stations D ON D.StationID=K.DestinationStationID
JOIN dbo.TripStops A ON A.TripID=K.TripID AND A.StationID=K.OriginStationID
JOIN dbo.TripStops Z ON Z.TripID=K.TripID AND Z.StationID=K.DestinationStationID;';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_BookingSummary
AS
-- 一列 = 一筆訂單。OriginalAmount 含所有歷史票；ConfirmedTicketAmount 只算仍有效車票。
-- EffectiveAmount 的營收統計口徑 = Confirmed + Completed（非實際金流）。
SELECT B.BookingID,B.UserID,U.UserName,U.Email,B.BookingDate,B.[Status] BookingStatus,
       COUNT(K.TicketID) TotalTickets,
       COUNT(CASE WHEN K.[Status]=''Confirmed'' THEN 1 END) ActiveTickets,
       COUNT(CASE WHEN K.[Status]=''Completed'' THEN 1 END) CompletedTickets,
       COUNT(CASE WHEN K.[Status]=''Cancelled'' THEN 1 END) CancelledTickets,
       COUNT(CASE WHEN K.[Status]=''NoShow'' THEN 1 END) NoShowTickets,
       COALESCE(SUM(K.Price),0) OriginalAmount,
       SUM(CASE WHEN K.[Status]=''Confirmed'' THEN K.Price ELSE 0 END) ConfirmedTicketAmount,
       SUM(CASE WHEN K.[Status] IN (''Confirmed'',''Completed'') THEN K.Price ELSE 0 END) EffectiveAmount
FROM dbo.Bookings B JOIN dbo.Users U ON U.UserID=B.UserID
LEFT JOIN dbo.Tickets K ON K.BookingID=B.BookingID
GROUP BY B.BookingID,B.UserID,U.UserName,U.Email,B.BookingDate,B.[Status];';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_ActiveTicketRanges
AS
-- 唯一有效占位條件：車票 Confirmed，部分退票後的 Cancelled 車票不在此 View。
SELECT K.TicketID,K.TripID,K.SeatID,K.OriginStationID,K.DestinationStationID,
       O.StopOrder StartOrder,D.StopOrder EndOrder
FROM dbo.Tickets K
JOIN dbo.TripStops O ON O.TripID=K.TripID AND O.StationID=K.OriginStationID
JOIN dbo.TripStops D ON D.TripID=K.TripID AND D.StationID=K.DestinationStationID
WHERE K.[Status]=''Confirmed'';';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_TripSalesSummary
AS
-- 每班次一列，即使沒有售票。售出票數可能大於容量（區間共用），不是上座率。
SELECT T.TripID,T.TrainNumber,T.ServiceDate,T.ServiceType,T.TripStatus,
       COUNT(CASE WHEN K.[Status]=''Confirmed'' THEN 1 END) ActiveTickets,
       COUNT(CASE WHEN K.[Status] IN (''Confirmed'',''Completed'') THEN 1 END) TotalTicketsSold,
       SUM(CASE WHEN K.[Status] IN (''Confirmed'',''Completed'') THEN K.Price ELSE 0 END) Revenue
FROM dbo.Trips T LEFT JOIN dbo.Tickets K ON K.TripID=T.TripID
GROUP BY T.TripID,T.TrainNumber,T.ServiceDate,T.ServiceType,T.TripStatus;';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_DashboardKPI
AS
-- 訂單和車票分開統計，避免 1:N JOIN 放大數量與金額。
SELECT B.TotalBookings,B.ConfirmedBookings,B.CompletedBookings,B.CancelledBookings,B.NoShowBookings,
       CAST(COALESCE(100.0*B.CancelledBookings/NULLIF(B.TotalBookings,0),0) AS DECIMAL(6,2)) CancelRatePercent,
       K.TotalActiveRevenue,K.TotalTicketsSold
FROM (
    SELECT COUNT(*) TotalBookings,
           COUNT(CASE WHEN [Status]=''Confirmed'' THEN 1 END) ConfirmedBookings,
           COUNT(CASE WHEN [Status]=''Completed'' THEN 1 END) CompletedBookings,
           COUNT(CASE WHEN [Status]=''Cancelled'' THEN 1 END) CancelledBookings,
           COUNT(CASE WHEN [Status]=''NoShow'' THEN 1 END) NoShowBookings
    FROM dbo.Bookings
) B CROSS JOIN (
    SELECT COALESCE(SUM(Price),0) TotalActiveRevenue,COUNT(*) TotalTicketsSold
    FROM dbo.Tickets WHERE [Status] IN (''Confirmed'',''Completed'')
) K;';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_PopularRoutes
AS
SELECT O.StationName Origin,D.StationName Destination,COUNT(*) TicketCount,SUM(K.Price) Revenue
FROM dbo.Tickets K JOIN dbo.Stations O ON O.StationID=K.OriginStationID
JOIN dbo.Stations D ON D.StationID=K.DestinationStationID
WHERE K.[Status] IN (''Confirmed'',''Completed'')
GROUP BY O.StationName,D.StationName;';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_ServiceTypeStats
AS
-- 保留零售票之車種；從每班次售票摘要再聚合。
SELECT ServiceType,SUM(TotalTicketsSold) TicketCount,SUM(Revenue) Revenue
FROM dbo.vw_TripSalesSummary GROUP BY ServiceType;';

    EXEC sys.sp_executesql N'CREATE OR ALTER VIEW dbo.vw_TopMembers
AS
-- 正式使用 GROUP BY + HAVING；不計已取消或 NoShow 的車票。
SELECT U.UserID,U.UserName,U.Email,COUNT(DISTINCT B.BookingID) BookingCount,SUM(K.Price) TotalSpent
FROM dbo.Users U JOIN dbo.Bookings B ON B.UserID=U.UserID
JOIN dbo.Tickets K ON K.BookingID=B.BookingID
WHERE K.[Status] IN (''Confirmed'',''Completed'')
GROUP BY U.UserID,U.UserName,U.Email
HAVING SUM(K.Price)>500;';
    COMMIT TRANSACTION;
    PRINT N'V2 十個 View 建立完成。';
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;

-- 測試查詢在所有 View 安裝完成後才編譯。
    EXEC sys.sp_executesql N'
DECLARE @Date DATE=''20261205'',@TripID INT,@UserID INT,@StartOrder INT,@EndOrder INT;
SELECT @TripID=TripID FROM dbo.Trips WHERE ServiceDate=@Date AND TrainNumber=''0105'';
SELECT @UserID=UserID FROM dbo.Users WHERE Email=''test@example.com'';
SELECT @StartOrder=StartOrder,@EndOrder=EndOrder
FROM dbo.vw_TripRoutes WHERE TripID=@TripID AND OriginStationID=2 AND DestinationStationID=7;
DECLARE @Available INT;
SELECT @Available=COUNT(*) FROM dbo.Trips T JOIN dbo.Seats S ON S.TrainID=T.TrainID
WHERE T.TripID=@TripID AND @StartOrder<@EndOrder AND NOT EXISTS(
    SELECT 1 FROM dbo.vw_ActiveTicketRanges V WHERE V.TripID=T.TripID AND V.SeatID=S.SeatID
      AND V.StartOrder<@EndOrder AND V.EndOrder>@StartOrder);

PRINT N''V2 直達 0105 完整停靠時刻'';
SELECT TrainNumber,ServiceType,StationName,StopOrder,ArrivalTime,DepartureTime
FROM dbo.vw_TripTimetable WHERE TripID=@TripID ORDER BY StopOrder;
PRINT N''V2 台北至台中四班列車'';
SELECT TripID,TrainNumber,ServiceType,StopCount,DepartureTime,ArrivalTime,DurationMinutes,StandardPrice,BusinessPrice
FROM dbo.vw_TripRoutes WHERE ServiceDate=@Date AND OriginStationID=2 AND DestinationStationID=7
ORDER BY DepartureTime;
PRINT N''V2 登入會員自己的訂單明細'';
SELECT BookingID,BookingStatus,TicketID,TicketStatus,PassengerName,Price,SeatNumber,TrainNumber,ServiceDate
FROM dbo.vw_TicketDetails WHERE UserID=@UserID ORDER BY BookingID DESC,TicketID;
SELECT BookingID,UserName,BookingStatus,TotalTickets,ActiveTickets,CompletedTickets,CancelledTickets,
       NoShowTickets,OriginalAmount,ConfirmedTicketAmount,EffectiveAmount
FROM dbo.vw_BookingSummary ORDER BY BookingID DESC;
SELECT @Available AvailableSeats;
PRINT N''V2 管理員 Dashboard：KPI、熱門路線、車種、常客、稽核'';
SELECT * FROM dbo.vw_DashboardKPI;
SELECT * FROM dbo.vw_PopularRoutes ORDER BY TicketCount DESC,Origin,Destination;
SELECT * FROM dbo.vw_ServiceTypeStats ORDER BY TicketCount DESC,ServiceType;
SELECT * FROM dbo.vw_TopMembers ORDER BY TotalSpent DESC,UserID;
SELECT TOP(10) AuditID,BookingID,EventType,OldStatus,NewStatus,ChangedAt
FROM dbo.BookingAuditLog ORDER BY AuditID DESC;

-- 預設種子資料：10 個 View、8184 組有效乘車方向、589 個指定區間空位。
-- 金額/車票統計用原始資料交叉驗證；資料增長時仍可驗證，而非寫死金額。
DECLARE @ExpectedRouteRows INT;
SELECT @ExpectedRouteRows=COALESCE(SUM(N*(N-1)/2),0) FROM (
    SELECT COUNT(*) N FROM dbo.TripStops P JOIN dbo.Trips T ON T.TripID=P.TripID
    WHERE T.TripStatus=''Scheduled'' GROUP BY P.TripID
) X;
SELECT 1 TestNo,N''10 個 V2 View 已建立'' TestName,
    CASE WHEN (SELECT COUNT(*) FROM sys.views WHERE schema_id=SCHEMA_ID(N''dbo'') AND name IN
    (N''vw_TripTimetable'',N''vw_TripRoutes'',N''vw_TicketDetails'',N''vw_BookingSummary'',N''vw_ActiveTicketRanges'',
     N''vw_TripSalesSummary'',N''vw_DashboardKPI'',N''vw_PopularRoutes'',N''vw_ServiceTypeStats'',N''vw_TopMembers''))=10
    THEN ''PASS'' ELSE ''FAIL'' END Result
UNION ALL SELECT 2,N''時刻表與原始停靠筆數相同'',
    CASE WHEN (SELECT COUNT(*) FROM dbo.vw_TripTimetable)=(SELECT COUNT(*) FROM dbo.TripStops) THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 3,N''合法方向組合正確且沒有逆向班次'',
    CASE WHEN (SELECT COUNT(*) FROM dbo.vw_TripRoutes)=@ExpectedRouteRows
         AND NOT EXISTS(SELECT 1 FROM dbo.vw_TripRoutes WHERE StartOrder>=EndOrder) THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 4,N''台北到台中四班、直達47分/700元、苗栗排除直達'',
    CASE WHEN (SELECT COUNT(*) FROM dbo.vw_TripRoutes WHERE ServiceDate=@Date AND OriginStationID=2 AND DestinationStationID=7)=4
         AND EXISTS(SELECT 1 FROM dbo.vw_TripRoutes WHERE TripID=@TripID AND OriginStationID=2 AND DestinationStationID=7
            AND ServiceType=N''直達'' AND StopCount=5 AND DurationMinutes=47 AND StandardPrice=700 AND BusinessPrice=1250)
         AND NOT EXISTS(SELECT 1 FROM dbo.vw_TripRoutes WHERE ServiceType=N''直達'' AND (OriginStationID=6 OR DestinationStationID=6))
         THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 5,N''車票明細一張票一列'',
    CASE WHEN (SELECT COUNT(*) FROM dbo.vw_TicketDetails)=(SELECT COUNT(*) FROM dbo.Tickets)
         AND NOT EXISTS(SELECT TicketID FROM dbo.vw_TicketDetails GROUP BY TicketID HAVING COUNT(*)<>1) THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 6,N''訂單彙總沒有重複計算'',
    CASE WHEN (SELECT COUNT(*) FROM dbo.vw_BookingSummary)=(SELECT COUNT(*) FROM dbo.Bookings)
         AND (SELECT COALESCE(SUM(TotalTickets),0) FROM dbo.vw_BookingSummary)=(SELECT COUNT(*) FROM dbo.Tickets)
         AND (SELECT COALESCE(SUM(OriginalAmount),0) FROM dbo.vw_BookingSummary)=(SELECT COALESCE(SUM(Price),0) FROM dbo.Tickets)
         THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 7,N''占位只計 Confirmed 車票'',
    CASE WHEN NOT EXISTS(SELECT TicketID FROM dbo.vw_ActiveTicketRanges EXCEPT SELECT TicketID FROM dbo.Tickets WHERE [Status]=''Confirmed'')
         AND NOT EXISTS(SELECT TicketID FROM dbo.Tickets WHERE [Status]=''Confirmed'' EXCEPT SELECT TicketID FROM dbo.vw_ActiveTicketRanges)
         THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 8,N''空位 View 與原始座位及有效車票交叉一致'',
    CASE WHEN @TripID IS NOT NULL AND @StartOrder<@EndOrder AND @Available=(
        SELECT COUNT(*) FROM dbo.Trips T JOIN dbo.Seats S ON S.TrainID=T.TrainID
        WHERE T.TripID=@TripID AND NOT EXISTS(
          SELECT 1 FROM dbo.Tickets K JOIN dbo.TripStops O ON O.TripID=K.TripID AND O.StationID=K.OriginStationID
          JOIN dbo.TripStops D ON D.TripID=K.TripID AND D.StationID=K.DestinationStationID
          WHERE K.TripID=T.TripID AND K.SeatID=S.SeatID AND K.[Status]=''Confirmed''
            AND O.StopOrder<@EndOrder AND D.StopOrder>@StartOrder
        )) THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 9,N''班次售票摘要包含零售票班次、金額與票數一致'',
    CASE WHEN (SELECT COUNT(*) FROM dbo.vw_TripSalesSummary)=(SELECT COUNT(*) FROM dbo.Trips)
         AND (SELECT COALESCE(SUM(TotalTicketsSold),0) FROM dbo.vw_TripSalesSummary)=(SELECT COUNT(*) FROM dbo.Tickets WHERE [Status] IN (''Confirmed'',''Completed''))
         AND (SELECT COALESCE(SUM(Revenue),0) FROM dbo.vw_TripSalesSummary)=(SELECT COALESCE(SUM(Price),0) FROM dbo.Tickets WHERE [Status] IN (''Confirmed'',''Completed''))
         THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 10,N''Dashboard KPI 四態及營收與原始資料相符'',
    CASE WHEN EXISTS(SELECT 1 FROM dbo.vw_DashboardKPI K
        WHERE K.TotalBookings=(SELECT COUNT(*) FROM dbo.Bookings)
          AND K.ConfirmedBookings=(SELECT COUNT(*) FROM dbo.Bookings WHERE [Status]=''Confirmed'')
          AND K.CompletedBookings=(SELECT COUNT(*) FROM dbo.Bookings WHERE [Status]=''Completed'')
          AND K.CancelledBookings=(SELECT COUNT(*) FROM dbo.Bookings WHERE [Status]=''Cancelled'')
          AND K.NoShowBookings=(SELECT COUNT(*) FROM dbo.Bookings WHERE [Status]=''NoShow'')
          AND K.TotalActiveRevenue=(SELECT COALESCE(SUM(Price),0) FROM dbo.Tickets WHERE [Status] IN (''Confirmed'',''Completed''))
          AND K.TotalTicketsSold=(SELECT COUNT(*) FROM dbo.Tickets WHERE [Status] IN (''Confirmed'',''Completed'')))
        THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 11,N''熱門路線及三種車種營收加總相符'',
    CASE WHEN (SELECT COUNT(*) FROM dbo.vw_ServiceTypeStats)=3
         AND (SELECT COALESCE(SUM(TicketCount),0) FROM dbo.vw_PopularRoutes)=(SELECT TotalTicketsSold FROM dbo.vw_DashboardKPI)
         AND (SELECT COALESCE(SUM(Revenue),0) FROM dbo.vw_PopularRoutes)=(SELECT TotalActiveRevenue FROM dbo.vw_DashboardKPI)
         AND (SELECT COALESCE(SUM(TicketCount),0) FROM dbo.vw_ServiceTypeStats)=(SELECT TotalTicketsSold FROM dbo.vw_DashboardKPI)
         AND (SELECT COALESCE(SUM(Revenue),0) FROM dbo.vw_ServiceTypeStats)=(SELECT TotalActiveRevenue FROM dbo.vw_DashboardKPI)
         THEN ''PASS'' ELSE ''FAIL'' END
UNION ALL SELECT 12,N''HAVING 常客榜包含至少兩位消費超過 500 元會員'',
    CASE WHEN (SELECT COUNT(*) FROM dbo.vw_TopMembers)>=2
         AND NOT EXISTS(SELECT 1 FROM dbo.vw_TopMembers WHERE TotalSpent<=500)
         THEN ''PASS'' ELSE ''FAIL'' END
ORDER BY TestNo;
';
GO
