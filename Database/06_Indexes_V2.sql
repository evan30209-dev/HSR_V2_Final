-- HSR V2 第六階段 B：新增 4 個非叢集索引，前後查詢比較
-- 先完成 06_Views_V2.sql；不刪除原有索引或修改正式訂單。
-- 首次執行才是正式資料新增索引前/後對照；重跑時會跳過已存在索引。
-- 100,000 筆實驗獨立於 06_IndexBenchmark_V2.sql。
USE [HSR_Booking_V2];
GO
SET NOCOUNT ON;
IF DB_NAME()<>N'HSR_Booking_V2' OR OBJECT_ID(N'dbo.vw_TripRoutes',N'V') IS NULL
 OR OBJECT_ID(N'dbo.vw_DashboardKPI',N'V') IS NULL
BEGIN
    RAISERROR(N'請先完成第六階段 A 的 View。',16,1);
    RETURN;
END;
IF @@TRANCOUNT<>0
BEGIN
    RAISERROR(N'請先結束外部交易。',16,1);
    RETURN;
END;
SET IMPLICIT_TRANSACTIONS OFF;
SET XACT_ABORT ON;

DECLARE @Targets TABLE(TableName SYSNAME,IndexName SYSNAME PRIMARY KEY);
INSERT INTO @Targets VALUES
 (N'Trips',N'IX_Trips_ServiceDate_Status_Number'),
 (N'TripStops',N'IX_TripStops_Station_Trip'),
 (N'Bookings',N'IX_Bookings_User_Date'),
 (N'Tickets',N'IX_Tickets_Status_Trip');

DECLARE @Existing INT;
SELECT @Existing=COUNT(*) FROM @Targets T JOIN sys.indexes I
ON I.object_id=OBJECT_ID(N'dbo.'+T.TableName) AND I.name=T.IndexName;
IF @Existing>0
    PRINT N'注意：部分或全部索引已存在，此次 A/C 並非完全首次安裝前後對照。';

-- 相同查詢前後測，不強制 Index、也不清除 SQL Server 全域快取。
-- 248 班、50 車票資料量很小，最佳化器選掃描是合理的，不保證每次都加速。
DECLARE @Date DATE='20261205',@UserID INT;
SELECT @UserID=UserID FROM dbo.Users WHERE Email='test@example.com';
IF @UserID IS NULL
BEGIN
    RAISERROR(N'缺少第二階段示範會員。',16,1);
    RETURN;
END;
DECLARE @Query NVARCHAR(MAX)=N'
    -- Q1：指定日期、車站、方向的班次搜尋
    SELECT TripID,TrainNumber,ServiceType,DepartureTime,ArrivalTime
    FROM dbo.vw_TripRoutes
    WHERE ServiceDate=@Date AND OriginStationID=2 AND DestinationStationID=7
    ORDER BY DepartureTime OPTION (RECOMPILE);
    -- Q2：指定會員訂單歷史
    SELECT BookingID,UserID,BookingDate,[Status]
    FROM dbo.Bookings WHERE UserID=@UserID
    ORDER BY BookingDate DESC,BookingID DESC OPTION (RECOMPILE);
    -- Q3：管理員有效票款與售票數
    SELECT TripID,COUNT(*) TicketCount,SUM(Price) Revenue
    FROM dbo.Tickets WHERE [Status] IN (''Confirmed'',''Completed'')
    GROUP BY TripID OPTION (RECOMPILE);';

BEGIN TRY
    PRINT N'========== A 正式資料：索引新增前 ==========';
    SET STATISTICS IO ON;
    SET STATISTICS TIME ON;
    EXEC sys.sp_executesql @Query,N'@Date DATE,@UserID INT',@Date,@UserID;
    SET STATISTICS IO OFF;
    SET STATISTICS TIME OFF;

    BEGIN TRANSACTION;
    -- 1. 日期/狀態先篩選，車次在後；補足舊 (TrainNumber,ServiceDate) UNIQUE 的反向使用場景。
    IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.Trips')
        AND name=N'IX_Trips_ServiceDate_Status_Number')
        CREATE NONCLUSTERED INDEX IX_Trips_ServiceDate_Status_Number
        ON dbo.Trips(ServiceDate,TripStatus,TrainNumber) INCLUDE(TrainID,ServiceType);

    -- 2. 由車站反查班次；原始 PK 是 (TripID,StationID)，此索引將順序反轉。
    IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.TripStops')
        AND name=N'IX_TripStops_Station_Trip')
        CREATE NONCLUSTERED INDEX IX_TripStops_Station_Trip
        ON dbo.TripStops(StationID,TripID) INCLUDE(StopOrder,ArrivalTime,DepartureTime);

    -- 3. 會員訂單的倒序查詢；保留 01 的原本 UserID 索引。
    IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.Bookings')
        AND name=N'IX_Bookings_User_Date')
        CREATE NONCLUSTERED INDEX IX_Bookings_User_Date
        ON dbo.Bookings(UserID,BookingDate DESC,BookingID DESC) INCLUDE([Status]);

    -- 4. Dashboard 票券狀態/班次/營收統計。
    -- 01 已有 (TripID,SeatID,Status) + INCLUDE 起迄站，服務訂票區間衝突。
    -- 新索引由狀態切入，服務 Dashboard；INCLUDE 減少查基礎資料表的需求。
    IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.Tickets')
        AND name=N'IX_Tickets_Status_Trip')
        CREATE NONCLUSTERED INDEX IX_Tickets_Status_Trip
        ON dbo.Tickets([Status],TripID) INCLUDE(BookingID,Price,OriginStationID,DestinationStationID);
    COMMIT TRANSACTION;

    PRINT N'========== C 正式資料：索引新增後（同樣查詢） ==========';
    SET STATISTICS IO ON;
    SET STATISTICS TIME ON;
    EXEC sys.sp_executesql @Query,N'@Date DATE,@UserID INT',@Date,@UserID;
    SET STATISTICS IO OFF;
    SET STATISTICS TIME OFF;
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    SET STATISTICS IO OFF;
    SET STATISTICS TIME OFF;
    THROW;
END CATCH;

-- 逐欄展示索引的 Key 順序、ASC/DESC 與 INCLUDE。
SELECT T.TableName,I.name IndexName,C.name ColumnName,IC.key_ordinal KeyOrder,
       CASE WHEN IC.is_included_column=1 THEN 'INCLUDE'
            WHEN IC.is_descending_key=1 THEN 'DESC' ELSE 'ASC' END ColumnRole
FROM @Targets T JOIN sys.indexes I ON I.object_id=OBJECT_ID(N'dbo.'+T.TableName) AND I.name=T.IndexName
JOIN sys.index_columns IC ON IC.object_id=I.object_id AND IC.index_id=I.index_id
JOIN sys.columns C ON C.object_id=IC.object_id AND C.column_id=IC.column_id
ORDER BY T.TableName,IC.is_included_column,IC.key_ordinal,IC.index_column_id;

-- 不只檢查同名索引，也比對必要 Key/INCLUDE、順序及方向。
DECLARE @Expected TABLE(IndexName SYSNAME,ColumnName SYSNAME,KeyOrder TINYINT,ColumnRole VARCHAR(10),
    PRIMARY KEY(IndexName,ColumnName));
INSERT INTO @Expected VALUES
 (N'IX_Trips_ServiceDate_Status_Number',N'ServiceDate',1,'ASC'),
 (N'IX_Trips_ServiceDate_Status_Number',N'TripStatus',2,'ASC'),
 (N'IX_Trips_ServiceDate_Status_Number',N'TrainNumber',3,'ASC'),
 (N'IX_Trips_ServiceDate_Status_Number',N'TrainID',0,'INCLUDE'),
 (N'IX_Trips_ServiceDate_Status_Number',N'ServiceType',0,'INCLUDE'),
 (N'IX_TripStops_Station_Trip',N'StationID',1,'ASC'),
 (N'IX_TripStops_Station_Trip',N'TripID',2,'ASC'),
 (N'IX_TripStops_Station_Trip',N'StopOrder',0,'INCLUDE'),
 (N'IX_TripStops_Station_Trip',N'ArrivalTime',0,'INCLUDE'),
 (N'IX_TripStops_Station_Trip',N'DepartureTime',0,'INCLUDE'),
 (N'IX_Bookings_User_Date',N'UserID',1,'ASC'),
 (N'IX_Bookings_User_Date',N'BookingDate',2,'DESC'),
 (N'IX_Bookings_User_Date',N'BookingID',3,'DESC'),
 (N'IX_Bookings_User_Date',N'Status',0,'INCLUDE'),
 (N'IX_Tickets_Status_Trip',N'Status',1,'ASC'),
 (N'IX_Tickets_Status_Trip',N'TripID',2,'ASC'),
 (N'IX_Tickets_Status_Trip',N'BookingID',0,'INCLUDE'),
 (N'IX_Tickets_Status_Trip',N'Price',0,'INCLUDE'),
 (N'IX_Tickets_Status_Trip',N'OriginStationID',0,'INCLUDE'),
 (N'IX_Tickets_Status_Trip',N'DestinationStationID',0,'INCLUDE');

DECLARE @Actual TABLE(IndexName SYSNAME,ColumnName SYSNAME,KeyOrder TINYINT,ColumnRole VARCHAR(10));
INSERT INTO @Actual
SELECT I.name,C.name,IC.key_ordinal,
       CASE WHEN IC.is_included_column=1 THEN 'INCLUDE'
            WHEN IC.is_descending_key=1 THEN 'DESC' ELSE 'ASC' END
FROM @Targets T JOIN sys.indexes I ON I.object_id=OBJECT_ID(N'dbo.'+T.TableName) AND I.name=T.IndexName
JOIN sys.index_columns IC ON IC.object_id=I.object_id AND IC.index_id=I.index_id
JOIN sys.columns C ON C.object_id=IC.object_id AND C.column_id=IC.column_id
WHERE I.type=2 AND I.is_disabled=0 AND I.is_hypothetical=0;
SELECT T.TableName,T.IndexName,
    CASE WHEN NOT EXISTS(
        SELECT E.IndexName,E.ColumnName,E.KeyOrder,E.ColumnRole FROM @Expected E WHERE E.IndexName=T.IndexName
        EXCEPT SELECT A.IndexName,A.ColumnName,A.KeyOrder,A.ColumnRole FROM @Actual A WHERE A.IndexName=T.IndexName
    ) AND (SELECT COUNT(*) FROM @Actual A WHERE A.IndexName=T.IndexName AND A.KeyOrder>0)=
          (SELECT COUNT(*) FROM @Expected E WHERE E.IndexName=T.IndexName AND E.KeyOrder>0)
    THEN 'PASS' ELSE 'FAIL' END Result
FROM @Targets T ORDER BY T.TableName;
GO
