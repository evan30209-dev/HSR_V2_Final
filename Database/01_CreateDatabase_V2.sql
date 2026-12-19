-- HSR V2 第一階段：建立獨立資料庫與九張資料表
-- 基於原 V1 schema 與 HSR_Backend_V2_Handoff v2.0 (2026-12-15)。
-- V1 HSR_Booking_Final 保持原狀。此檔只建立 HSR_Booking_V2。
-- 本檔不刪除任何資料庫或資料，也不新增種子資料。
-- 只適用於 SQL Server，請從 SSMS 全檔執行。
-- 已存在完整 V2 結構時不重建；部分資料表存在時停止。

USE master;
GO
IF DB_ID(N'HSR_Booking_V2') IS NULL
BEGIN
    EXEC(N'CREATE DATABASE [HSR_Booking_V2]');
END;
GO
USE [HSR_Booking_V2];
GO
IF DB_NAME() <> N'HSR_Booking_V2'
BEGIN
    RAISERROR(N'安全檢查失敗：未切換到 HSR_Booking_V2。', 16, 1);
    RETURN;
END;

SET NOCOUNT ON;
SET XACT_ABORT ON;

-- 使用資料表名稱與關鍵欄位辨識版本，不依賴「恰好八張表」。
DECLARE @Expected TABLE (TableName SYSNAME PRIMARY KEY);
INSERT INTO @Expected VALUES
    (N'Users'), (N'Stations'), (N'Trains'), (N'Trips'), (N'Seats'),
    (N'TripStops'), (N'Bookings'), (N'Tickets'), (N'BookingAuditLog');

IF EXISTS (SELECT 1 FROM sys.tables WHERE is_ms_shipped = 0)
BEGIN
    IF EXISTS (
        SELECT 1 FROM @Expected
        WHERE OBJECT_ID(N'dbo.' + QUOTENAME(TableName), N'U') IS NULL
    )
    OR COL_LENGTH(N'dbo.Users', N'Role') IS NULL
    OR COL_LENGTH(N'dbo.Trips', N'ServiceType') IS NULL
    OR COL_LENGTH(N'dbo.Bookings', N'Status') IS NULL
    OR COL_LENGTH(N'dbo.Tickets', N'Status') IS NULL
    BEGIN
        RAISERROR(N'資料庫已有部分或不相容資料表；已停止，未修改既有資料。', 16, 1);
        RETURN;
    END;
    PRINT N'已存在 V2 核心資料表及關鍵欄位：跳過建表，不修改資料。';
END
ELSE
BEGIN
BEGIN TRY
    BEGIN TRANSACTION;

    -- 1. Users：會員
    CREATE TABLE dbo.Users (
        UserID INT IDENTITY(1,1) NOT NULL,
        UserName NVARCHAR(50) NOT NULL,
        Email VARCHAR(100) NOT NULL,
        PasswordHash VARCHAR(255) NOT NULL,
        Phone VARCHAR(20) NULL,
        [Role] VARCHAR(20) NOT NULL CONSTRAINT DF_Users_Role DEFAULT ('User'),
        CONSTRAINT CK_Users_Role CHECK ([Role] IN ('User', 'Admin')),
        CONSTRAINT CK_Users_UserName_NotBlank CHECK (LEN(LTRIM(RTRIM(UserName))) > 0),
        CONSTRAINT PK_Users PRIMARY KEY (UserID),
        CONSTRAINT UQ_Users_Email UNIQUE (Email)
    );

    -- 2. Stations：車站
    CREATE TABLE dbo.Stations (
        StationID INT IDENTITY(1,1) NOT NULL,
        StationName NVARCHAR(50) NOT NULL,
        CONSTRAINT PK_Stations PRIMARY KEY (StationID),
        CONSTRAINT UQ_Stations_Name UNIQUE (StationName)
    );

    -- 3. Trains：實體列車
    CREATE TABLE dbo.Trains (
        TrainID INT IDENTITY(1,1) NOT NULL,
        TrainModel NVARCHAR(50) NOT NULL,
        CONSTRAINT PK_Trains PRIMARY KEY (TrainID)
    );

    -- 4. Trips：每日行駛班次
    CREATE TABLE dbo.Trips (
        TripID INT IDENTITY(1,1) NOT NULL,
        TrainID INT NOT NULL,
        TrainNumber VARCHAR(10) NOT NULL,
        ServiceDate DATE NOT NULL,
        ServiceType NVARCHAR(20) NOT NULL,
        CONSTRAINT CK_Trips_ServiceType CHECK
            (ServiceType IN (N'直達', N'半直達', N'站站停')),
        TripStatus VARCHAR(20) NOT NULL
            CONSTRAINT DF_Trips_Status DEFAULT ('Scheduled'),
        CONSTRAINT PK_Trips PRIMARY KEY (TripID),
        CONSTRAINT FK_Trips_Trains FOREIGN KEY (TrainID)
            REFERENCES dbo.Trains(TrainID),
        CONSTRAINT UQ_Trips_Number_Date UNIQUE (TrainNumber, ServiceDate),
        CONSTRAINT CK_Trips_Status CHECK
            (TripStatus IN ('Scheduled', 'Cancelled', 'Completed'))
    );

    -- 5. Seats：實體列車的座位
    CREATE TABLE dbo.Seats (
        SeatID INT IDENTITY(1,1) NOT NULL,
        TrainID INT NOT NULL,
        CarNumber INT NOT NULL,
        SeatNumber VARCHAR(10) NOT NULL,
        SeatClass NVARCHAR(20) NOT NULL,
        CONSTRAINT PK_Seats PRIMARY KEY (SeatID),
        CONSTRAINT FK_Seats_Trains FOREIGN KEY (TrainID)
            REFERENCES dbo.Trains(TrainID),
        CONSTRAINT UQ_Seats_Train_Car_Number UNIQUE
            (TrainID, CarNumber, SeatNumber),
        CONSTRAINT CK_Seats_Car CHECK (CarNumber BETWEEN 1 AND 12),
        CONSTRAINT CK_Seats_Class CHECK
            (SeatClass IN (N'標準車廂', N'商務車廂'))
    );

    -- 6. TripStops：班次的停靠站與時間
    CREATE TABLE dbo.TripStops (
        TripID INT NOT NULL,
        StationID INT NOT NULL,
        StopOrder INT NOT NULL,
        ArrivalTime DATETIME2 NULL,
        DepartureTime DATETIME2 NULL,
        CONSTRAINT PK_TripStops PRIMARY KEY (TripID, StationID),
        CONSTRAINT FK_TripStops_Trips FOREIGN KEY (TripID)
            REFERENCES dbo.Trips(TripID),
        CONSTRAINT FK_TripStops_Stations FOREIGN KEY (StationID)
            REFERENCES dbo.Stations(StationID),
        CONSTRAINT UQ_TripStops_Order UNIQUE (TripID, StopOrder),
        CONSTRAINT CK_TripStops_Order CHECK (StopOrder > 0),
        CONSTRAINT CK_TripStops_Times CHECK (
            (ArrivalTime IS NOT NULL OR DepartureTime IS NOT NULL)
            AND (ArrivalTime IS NULL OR DepartureTime IS NULL
                 OR ArrivalTime <= DepartureTime)
        )
    );

    -- 7. Bookings：訂單
    CREATE TABLE dbo.Bookings (
        BookingID INT IDENTITY(1,1) NOT NULL,
        UserID INT NOT NULL,
        BookingDate DATETIME2 NOT NULL
            CONSTRAINT DF_Bookings_Date DEFAULT (SYSDATETIME()),
        [Status] VARCHAR(20) NOT NULL
            CONSTRAINT DF_Bookings_Status DEFAULT ('Confirmed'),
        CONSTRAINT PK_Bookings PRIMARY KEY (BookingID),
        CONSTRAINT FK_Bookings_Users FOREIGN KEY (UserID)
            REFERENCES dbo.Users(UserID),
        CONSTRAINT CK_Bookings_Status CHECK
            ([Status] IN ('Confirmed', 'Completed', 'Cancelled', 'NoShow'))
    );

    -- 8. Tickets：每位乘客的車票
    CREATE TABLE dbo.Tickets (
        TicketID INT IDENTITY(1,1) NOT NULL,
        BookingID INT NOT NULL,
        TripID INT NOT NULL,
        SeatID INT NOT NULL,
        OriginStationID INT NOT NULL,
        DestinationStationID INT NOT NULL,
        PassengerName NVARCHAR(50) NOT NULL,
        Price DECIMAL(10,2) NOT NULL,
        [Status] VARCHAR(20) NOT NULL
            CONSTRAINT DF_Tickets_Status DEFAULT ('Confirmed'),
        CONSTRAINT PK_Tickets PRIMARY KEY (TicketID),
        CONSTRAINT FK_Tickets_Bookings FOREIGN KEY (BookingID)
            REFERENCES dbo.Bookings(BookingID),
        CONSTRAINT FK_Tickets_Trips FOREIGN KEY (TripID)
            REFERENCES dbo.Trips(TripID),
        CONSTRAINT FK_Tickets_Seats FOREIGN KEY (SeatID)
            REFERENCES dbo.Seats(SeatID),
        CONSTRAINT FK_Tickets_OriginStop FOREIGN KEY (TripID, OriginStationID)
            REFERENCES dbo.TripStops(TripID, StationID),
        CONSTRAINT FK_Tickets_DestinationStop FOREIGN KEY
            (TripID, DestinationStationID)
            REFERENCES dbo.TripStops(TripID, StationID),
        CONSTRAINT CK_Tickets_DifferentStations CHECK
            (OriginStationID <> DestinationStationID),
        CONSTRAINT CK_Tickets_Price CHECK (Price >= 0),
        CONSTRAINT CK_Tickets_Status CHECK
            ([Status] IN ('Confirmed', 'Completed', 'Cancelled', 'NoShow'))
    );

    -- 9. BookingAuditLog：訂單異動紀錄。Trigger 於後續階段安裝。
    CREATE TABLE dbo.BookingAuditLog (
        AuditID BIGINT IDENTITY(1,1) NOT NULL,
        BookingID INT NOT NULL,
        EventType VARCHAR(20) NOT NULL,
        OldStatus VARCHAR(20) NULL,
        NewStatus VARCHAR(20) NOT NULL,
        ChangedAt DATETIME2 NOT NULL
            CONSTRAINT DF_BookingAuditLog_ChangedAt DEFAULT (SYSDATETIME()),
        CONSTRAINT PK_BookingAuditLog PRIMARY KEY (AuditID),
        CONSTRAINT FK_BookingAuditLog_Bookings FOREIGN KEY (BookingID)
            REFERENCES dbo.Bookings(BookingID),
        CONSTRAINT CK_BookingAuditLog_Status CHECK (
            NewStatus IN ('Confirmed', 'Completed', 'Cancelled', 'NoShow')
            AND (
                (EventType = 'Created' AND OldStatus IS NULL)
                OR
                (EventType = 'StatusChanged' AND OldStatus = 'Confirmed'
                    AND OldStatus IS NOT NULL
                    AND NewStatus IN ('Completed', 'Cancelled', 'NoShow'))
            )
        )
    );

    -- 基礎索引：後續 06 階段再加入覆蓋索引與十萬筆實驗。
    CREATE INDEX IX_Bookings_UserID ON dbo.Bookings(UserID);
    CREATE INDEX IX_Tickets_BookingID ON dbo.Tickets(BookingID);
    CREATE INDEX IX_Tickets_Trip_Seat_Status
        ON dbo.Tickets(TripID, SeatID, [Status])
        INCLUDE (OriginStationID, DestinationStationID);

    COMMIT TRANSACTION;
    PRINT N'V2 九張資料表建立成功！';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
END;

-- 驗收：新建時核心資料表為九張；現有完整版本也可安全檢查。
SELECT DB_NAME() AS DatabaseName,
    (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0) AS TotalTables,
    (SELECT COUNT(*) FROM @Expected
      WHERE OBJECT_ID(N'dbo.' + QUOTENAME(TableName), N'U') IS NOT NULL) AS CoreTables;

SELECT E.TableName,
       CASE WHEN OBJECT_ID(N'dbo.' + QUOTENAME(E.TableName), N'U') IS NOT NULL
            THEN 'PASS' ELSE 'FAIL' END AS Result
FROM @Expected E ORDER BY E.TableName;

SELECT TestName, Result
FROM (VALUES
    (N'Users.Role', CASE WHEN COL_LENGTH(N'dbo.Users', N'Role') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END),
    (N'Trips.ServiceType', CASE WHEN COL_LENGTH(N'dbo.Trips', N'ServiceType') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END),
    (N'Bookings.Status', CASE WHEN COL_LENGTH(N'dbo.Bookings', N'Status') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END),
    (N'Tickets.Status', CASE WHEN COL_LENGTH(N'dbo.Tickets', N'Status') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END),
    (N'Tickets 起點複合外鍵', CASE WHEN OBJECT_ID(N'dbo.FK_Tickets_OriginStop', N'F') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END),
    (N'Tickets 終點複合外鍵', CASE WHEN OBJECT_ID(N'dbo.FK_Tickets_DestinationStop', N'F') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END)
) AS V(TestName, Result);
GO
