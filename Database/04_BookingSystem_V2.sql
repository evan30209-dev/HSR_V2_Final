-- HSR V2 第四階段：1~4 席原子訂票、單張退票與整單取消
-- 先完成 01、02、03。安裝 4 個業務預存程序 + 1 個座位鎖輔助程序。
-- 可重跑，不新增/刪除正式訂單，也不影響 V1。
-- 需求：SQL Server 2016 SP1 以上；相容性層級至少 130 (OPENJSON)。
-- 後端 pyodbc 呼叫寫入程序時應 autocommit=True，由程序自行控制交易。
-- 使用者身分必須由後端已驗證 JWT 取得，不可使用前端自行指定的 UserID。
-- 座位鎖：HSR_V2_Seat:{TripID}:{SeatID}，多座位依固定順序取得。
-- 訂單鎖：HSR_V2_Booking:{BookingID}，取消/管理員更新先取訂單鎖再取座位鎖。
-- 只有透過這套寫入程序才受應用程式鎖保護，不能直接修改正式車票。
-- 本階段只做核心程序；稽核 Trigger 尚未建立，測試完不要正式營運，下一階段安裝。
USE [HSR_Booking_V2];
GO
SET NOCOUNT ON;
IF DB_NAME()<>N'HSR_Booking_V2'
    OR COL_LENGTH(N'dbo.Tickets',N'Status') IS NULL
    OR COL_LENGTH(N'dbo.Trips',N'ServiceType') IS NULL
    OR COL_LENGTH(N'dbo.Users',N'Role') IS NULL
BEGIN
    RAISERROR(N'V2 結構不存在；停止安裝。',16,1);
    RETURN;
END;
IF (SELECT compatibility_level FROM sys.databases WHERE name=DB_NAME())<130
BEGIN
    RAISERROR(N'OPENJSON 需要資料庫相容性層級至少 130。',16,1);
    RETURN;
END;
IF @@TRANCOUNT<>0
BEGIN
    RAISERROR(N'請先結束外部交易。',16,1);
    RETURN;
END;
SET IMPLICIT_TRANSACTIONS OFF;
SET XACT_ABORT ON;

-- 透過動態批次讓 CREATE OR ALTER 成為第一句，同時保留 V2 防呆與部署回滾。
BEGIN TRY
    BEGIN TRANSACTION;
    EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE dbo.usp_LockTripSeat
    @TripID INT,
    @SeatID INT
AS
BEGIN
    SET NOCOUNT ON;
    IF @@TRANCOUNT=0
        THROW 51003,N''座位鎖必須在交易內取得。'',1;
    DECLARE @Resource NVARCHAR(255)=CONCAT(N''HSR_V2_Seat:'',@TripID,N'':'',@SeatID),
            @LockResult INT;
    EXEC @LockResult=sys.sp_getapplock @Resource=@Resource,@LockMode=''Exclusive'',
        @LockOwner=''Transaction'',@LockTimeout=10000,@DbPrincipal=''public'';
    IF @LockResult<0
        THROW 51003,N''座位鎖定逾時或失敗，請稍後重試。'',1;
END;';

    EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE dbo.usp_CheckSeatConflict
    @TripID INT,
    @SeatID INT,
    @OriginStationID INT,
    @DestinationStationID INT,
    @HasConflict BIT OUTPUT,
    @ShowResult BIT=1
AS
BEGIN
    SET NOCOUNT ON;
    SET @HasConflict=NULL;
    IF NOT EXISTS(SELECT 1 FROM dbo.Trips T JOIN dbo.Seats S ON S.TrainID=T.TrainID
        WHERE T.TripID=@TripID AND S.SeatID=@SeatID)
        THROW 51001,N''班次不存在或座位不屬於該班次。'',1;
    DECLARE @StartOrder INT,@EndOrder INT;
    SELECT @StartOrder=StopOrder FROM dbo.TripStops WHERE TripID=@TripID AND StationID=@OriginStationID;
    SELECT @EndOrder=StopOrder FROM dbo.TripStops WHERE TripID=@TripID AND StationID=@DestinationStationID;
    IF @StartOrder IS NULL OR @EndOrder IS NULL OR @StartOrder>=@EndOrder
        THROW 51002,N''起迄站未停靠或方向錯誤。'',1;

    -- 半開區間：舊起站 < 新迄站 且 舊迄站 > 新起站。
    -- 部分退票後即使訂單仍 Confirmed，已取消的 Tickets 不再占位。
    SET @HasConflict=CASE WHEN EXISTS(
        SELECT 1 FROM dbo.Tickets K
        JOIN dbo.TripStops O ON O.TripID=K.TripID AND O.StationID=K.OriginStationID
        JOIN dbo.TripStops D ON D.TripID=K.TripID AND D.StationID=K.DestinationStationID
        WHERE K.TripID=@TripID AND K.SeatID=@SeatID AND K.[Status]=''Confirmed''
          AND O.StopOrder<@EndOrder AND D.StopOrder>@StartOrder
    ) THEN 1 ELSE 0 END;
    IF @ShowResult=1
        SELECT @TripID TripID,@SeatID SeatID,@HasConflict HasConflict,
               CASE WHEN @HasConflict=1 THEN N''區間衝突'' ELSE N''區間無衝突'' END Result;
END;';

    EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE dbo.usp_CreateBooking
    @UserID INT,
    @TripID INT,
    @OriginStationID INT,
    @DestinationStationID INT,
    @SeatsJson NVARCHAR(MAX),
    @BookingID INT=NULL OUTPUT,
    @ShowResult BIT=1
AS
BEGIN
    SET NOCOUNT ON;
    SET @BookingID=NULL;
    IF @@TRANCOUNT<>0
    BEGIN
        RAISERROR(N''請先結束外部交易，再呼叫訂票程序。'',16,1);
        RETURN;
    END;
    SET IMPLICIT_TRANSACTIONS OFF;
    SET XACT_ABORT ON;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;

    -- JSON 僅採信座位 ID 和乘客姓名，price 即使有傳也忽略。
    IF COALESCE(ISJSON(@SeatsJson),0)<>1
       OR LEFT(LTRIM(REPLACE(REPLACE(REPLACE(@SeatsJson,CHAR(9),'' ''),CHAR(10),'' ''),CHAR(13),'' '')),1)<>''[''
        THROW 51005,N''座位資料必須為 JSON 陣列。'',1;
    IF (SELECT COUNT(*) FROM OPENJSON(@SeatsJson)) NOT BETWEEN 1 AND 4
        THROW 51005,N''每筆訂單限 1 至 4 張車票。'',1;
    IF EXISTS(SELECT 1 FROM OPENJSON(@SeatsJson) WHERE [type]<>5)
        THROW 51005,N''每筆座位資料必須為 JSON 物件。'',1;

    DECLARE @Requested TABLE (
        Ordinal INT PRIMARY KEY,SeatID INT NULL,PassengerName NVARCHAR(MAX) NULL,
        SeatKeys INT,NameKeys INT
    );
    INSERT INTO @Requested
    SELECT CONVERT(INT,J.[key]),
           TRY_CONVERT(INT,MAX(CASE WHEN P.[key]=''seat_id'' AND P.[type]=2 THEN P.[value] END)),
           LTRIM(RTRIM(MAX(CASE WHEN P.[key]=''passenger_name'' AND P.[type]=1 THEN P.[value] END))),
           COUNT(CASE WHEN P.[key]=''seat_id'' THEN 1 END),
           COUNT(CASE WHEN P.[key]=''passenger_name'' THEN 1 END)
    FROM OPENJSON(@SeatsJson) J OUTER APPLY OPENJSON(J.[value]) P
    GROUP BY J.[key];

    IF EXISTS(SELECT 1 FROM @Requested WHERE SeatKeys<>1 OR NameKeys<>1 OR SeatID IS NULL
        OR SeatID<=0 OR PassengerName IS NULL OR LEN(PassengerName)=0
        OR DATALENGTH(PassengerName)>100 OR CHARINDEX(NCHAR(9),PassengerName)>0
        OR CHARINDEX(NCHAR(10),PassengerName)>0 OR CHARINDEX(NCHAR(13),PassengerName)>0)
        THROW 51005,N''座位 ID 或乘客姓名格式不正確（姓名限 50 個 UTF-16 字元單位）。'',1;
    IF EXISTS(SELECT SeatID FROM @Requested GROUP BY SeatID HAVING COUNT(*)>1)
        THROW 51005,N''同一訂單不得重複選擇相同座位。'',1;

    DECLARE @Created TABLE (
        TicketID INT PRIMARY KEY,SeatID INT,PassengerName NVARCHAR(50),
        Price DECIMAL(10,2),[Status] VARCHAR(20)
    );
    BEGIN TRY
        BEGIN TRANSACTION;

        IF NOT EXISTS(SELECT 1 FROM dbo.Users WHERE UserID=@UserID)
            THROW 51004,N''會員不存在。'',1;
        DECLARE @TrainID INT,@ServiceType NVARCHAR(20),@StartOrder INT,@EndOrder INT;
        SELECT @TrainID=TrainID,@ServiceType=ServiceType FROM dbo.Trips
        WHERE TripID=@TripID AND TripStatus=''Scheduled'';
        IF @TrainID IS NULL
            THROW 51006,N''班次不存在或未開放售票。'',1;
        SELECT @StartOrder=StopOrder FROM dbo.TripStops WHERE TripID=@TripID AND StationID=@OriginStationID;
        SELECT @EndOrder=StopOrder FROM dbo.TripStops WHERE TripID=@TripID AND StationID=@DestinationStationID;
        IF @StartOrder IS NULL OR @EndOrder IS NULL OR @StartOrder>=@EndOrder
            THROW 51002,N''起迄站未停靠或方向錯誤。'',1;
        IF EXISTS(SELECT 1 FROM @Requested R LEFT JOIN dbo.Seats S
            ON S.SeatID=R.SeatID AND S.TrainID=@TrainID WHERE S.SeatID IS NULL)
            THROW 51001,N''所選座位不存在或不屬於該班次。'',1;

        -- 個別班次+座位排他鎖，以 SeatID 遞增順序取得所有鎖。
        -- 不同座位/班次可並行；固定順序避免相反的取鎖順序。
        DECLARE @LockSeat INT=0;
        WHILE 1=1
        BEGIN
            SELECT @LockSeat=MIN(SeatID) FROM @Requested WHERE SeatID>@LockSeat;
            IF @LockSeat IS NULL BREAK;
            EXEC dbo.usp_LockTripSeat @TripID,@LockSeat;
        END;

        -- 在所有座位鎖取得後重新檢查，不能使用先前網頁的空位結果。
        DECLARE @ConflictSeatID INT,@ConflictCar INT,@ConflictNumber VARCHAR(10),@ErrorMessage NVARCHAR(2048);
        SELECT TOP(1) @ConflictSeatID=R.SeatID,@ConflictCar=S.CarNumber,@ConflictNumber=S.SeatNumber
        FROM @Requested R JOIN dbo.Seats S ON S.SeatID=R.SeatID
        WHERE EXISTS(
            SELECT 1 FROM dbo.Tickets K
            JOIN dbo.TripStops O ON O.TripID=K.TripID AND O.StationID=K.OriginStationID
            JOIN dbo.TripStops D ON D.TripID=K.TripID AND D.StationID=K.DestinationStationID
            WHERE K.TripID=@TripID AND K.SeatID=R.SeatID AND K.[Status]=''Confirmed''
              AND O.StopOrder<@EndOrder AND D.StopOrder>@StartOrder
        ) ORDER BY R.Ordinal;
        IF @ConflictSeatID IS NOT NULL
        BEGIN
            SET @ErrorMessage=CONCAT(N''座位 '',@ConflictCar,N'' 車 '',@ConflictNumber,
                N'' 已被其他旅客預訂，整筆訂單已取消，請重新選位 [SeatID='',@ConflictSeatID,N'']'');
            THROW 51007,@ErrorMessage,1;
        END;

        -- 全部通過才寫入 1 筆訂單與 N 筆明細。任何 SQL 失敗均回滾。
        INSERT INTO dbo.Bookings(UserID,[Status]) VALUES(@UserID,''Confirmed'');
        SET @BookingID=CONVERT(INT,SCOPE_IDENTITY());
        INSERT INTO dbo.Tickets(BookingID,TripID,SeatID,OriginStationID,DestinationStationID,
                                PassengerName,Price,[Status])
        OUTPUT inserted.TicketID,inserted.SeatID,inserted.PassengerName,inserted.Price,inserted.[Status]
        INTO @Created(TicketID,SeatID,PassengerName,Price,[Status])
        SELECT @BookingID,@TripID,R.SeatID,@OriginStationID,@DestinationStationID,R.PassengerName,
            ABS(@DestinationStationID-@OriginStationID)*
            CASE WHEN S.SeatClass=N''商務車廂'' THEN
                     CASE @ServiceType WHEN N''直達'' THEN 250 WHEN N''半直達'' THEN 200 ELSE 150 END
                 ELSE CASE @ServiceType WHEN N''直達'' THEN 140 WHEN N''半直達'' THEN 120 ELSE 100 END END,
            ''Confirmed''
        FROM @Requested R JOIN dbo.Seats S ON S.SeatID=R.SeatID;
        IF (SELECT COUNT(*) FROM @Created)<>(SELECT COUNT(*) FROM @Requested)
            THROW 51005,N''建立車票筆數不正確。'',1;
        COMMIT TRANSACTION;

        -- Header + Tickets 為兩個結果集，Flask 使用 cursor.nextset() 讀取明細。
        IF @ShowResult=1
        BEGIN
            SELECT @BookingID BookingID,''Confirmed'' AS [Status],SUM(Price) TotalAmount,COUNT(*) TicketCount
            FROM @Created;
            SELECT C.TicketID,C.SeatID,S.CarNumber,S.SeatNumber AS SeatLabel,
                   C.PassengerName,C.Price,C.[Status]
            FROM @Created C JOIN dbo.Seats S ON S.SeatID=C.SeatID
            JOIN @Requested R ON R.SeatID=C.SeatID ORDER BY R.Ordinal;
        END;
    END TRY
    BEGIN CATCH
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
        SET @BookingID=NULL;
        THROW;
    END CATCH;
END;';

    EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE dbo.usp_CancelTicket
    @TicketID INT,
    @UserID INT,
    @IsAdmin BIT=0,
    @ShowResult BIT=1
AS
BEGIN
    SET NOCOUNT ON;
    IF @@TRANCOUNT<>0
    BEGIN
        RAISERROR(N''請先結束外部交易，再呼叫單張退票程序。'',16,1);
        RETURN;
    END;
    SET IMPLICIT_TRANSACTIONS OFF;
    SET XACT_ABORT ON;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    BEGIN TRY
        BEGIN TRANSACTION;
        DECLARE @BookingID INT,@TripID INT,@SeatID INT,@OwnerID INT,
                @ActorRole VARCHAR(20),@BookingStatus VARCHAR(20),@TicketStatus VARCHAR(20),
                @Remaining INT,@Amount DECIMAL(38,2),@Resource NVARCHAR(255),@LockResult INT;
        SELECT @ActorRole=[Role] FROM dbo.Users WHERE UserID=@UserID;
        IF @ActorRole IS NULL THROW 51004,N''會員不存在。'',1;
        IF @IsAdmin=1 AND @ActorRole<>''Admin'' THROW 51010,N''權限不足，僅限管理員。'',1;
        SELECT @BookingID=BookingID FROM dbo.Tickets WHERE TicketID=@TicketID;
        IF @BookingID IS NULL THROW 51008,N''車票不存在或不屬於此會員。'',1;

        -- 同一筆訂單的部分退票/整單取消/未來管理員狀態更新必共用訂單鎖。
        SET @Resource=CONCAT(N''HSR_V2_Booking:'',@BookingID);
        EXEC @LockResult=sys.sp_getapplock @Resource=@Resource,@LockMode=''Exclusive'',
            @LockOwner=''Transaction'',@LockTimeout=10000,@DbPrincipal=''public'';
        IF @LockResult<0 THROW 51003,N''訂單鎖定逾時或失敗。'',1;

        SELECT @OwnerID=B.UserID,@BookingStatus=B.[Status],@TicketStatus=K.[Status],
               @TripID=K.TripID,@SeatID=K.SeatID
        FROM dbo.Tickets K JOIN dbo.Bookings B ON B.BookingID=K.BookingID
        WHERE K.TicketID=@TicketID AND B.BookingID=@BookingID;
        IF @OwnerID IS NULL OR (ISNULL(@IsAdmin,0)=0 AND @OwnerID<>@UserID)
            THROW 51008,N''車票不存在或不屬於此會員。'',1;
        IF @BookingStatus<>''Confirmed'' OR @TicketStatus<>''Confirmed''
            THROW 51009,N''訂單或車票已為最終狀態，無法退票。'',1;

        -- 與建立訂單使用相同的座位鎖；先鎖定，才修改票券狀態。
        EXEC dbo.usp_LockTripSeat @TripID,@SeatID;
        UPDATE dbo.Tickets SET [Status]=''Cancelled'' WHERE TicketID=@TicketID AND [Status]=''Confirmed'';
        IF @@ROWCOUNT<>1 THROW 51009,N''車票狀態已改變。'',1;

        SELECT @Remaining=COUNT(*),@Amount=COALESCE(SUM(Price),0)
        FROM dbo.Tickets WHERE BookingID=@BookingID AND [Status]=''Confirmed'';
        -- 不刪資料；只有最後一張有效車票取消，主檔才改為 Cancelled。
        IF @Remaining=0
        BEGIN
            UPDATE dbo.Bookings SET [Status]=''Cancelled'' WHERE BookingID=@BookingID AND [Status]=''Confirmed'';
            IF @@ROWCOUNT<>1 THROW 51009,N''訂單狀態已改變。'',1;
            SET @BookingStatus=''Cancelled'';
        END;
        COMMIT TRANSACTION;

        IF @ShowResult=1
            SELECT @TicketID TicketID,''Cancelled'' TicketStatus,@BookingID BookingID,
                   @BookingStatus BookingStatus,@Remaining RemainingActiveTickets,@Amount ConfirmedTicketAmount;
    END TRY
    BEGIN CATCH
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH;
END;';

    EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE dbo.usp_CancelBooking
    @UserID INT,
    @BookingID INT,
    @IsAdmin BIT=0,
    @ShowResult BIT=1
AS
BEGIN
    SET NOCOUNT ON;
    IF @@TRANCOUNT<>0
    BEGIN
        RAISERROR(N''請先結束外部交易，再呼叫整單取消程序。'',16,1);
        RETURN;
    END;
    SET IMPLICIT_TRANSACTIONS OFF;
    SET XACT_ABORT ON;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    BEGIN TRY
        BEGIN TRANSACTION;
        DECLARE @OwnerID INT,@Status VARCHAR(20),@ActorRole VARCHAR(20),
                @Resource NVARCHAR(255)=CONCAT(N''HSR_V2_Booking:'',@BookingID),@LockResult INT,
                @CancelledTickets INT,@LockTripID INT,@LockSeatID INT;
        SELECT @ActorRole=[Role] FROM dbo.Users WHERE UserID=@UserID;
        IF @ActorRole IS NULL THROW 51004,N''會員不存在。'',1;
        IF @IsAdmin=1 AND @ActorRole<>''Admin'' THROW 51010,N''權限不足，僅限管理員。'',1;
        EXEC @LockResult=sys.sp_getapplock @Resource=@Resource,@LockMode=''Exclusive'',
            @LockOwner=''Transaction'',@LockTimeout=10000,@DbPrincipal=''public'';
        IF @LockResult<0 THROW 51003,N''訂單鎖定逾時或失敗。'',1;

        SELECT @OwnerID=UserID,@Status=[Status] FROM dbo.Bookings WHERE BookingID=@BookingID;
        IF @OwnerID IS NULL OR (ISNULL(@IsAdmin,0)=0 AND @OwnerID<>@UserID)
            THROW 51008,N''訂單不存在或不屬於此會員。'',1;
        IF @Status<>''Confirmed''
            THROW 51009,N''訂單已為最終狀態，無法再次變更。'',1;

        -- 鎖定所有仍有效的座位；順序固定 (TripID,SeatID)，不鎖全系統。
        DECLARE @Locks TABLE(TripID INT,SeatID INT,PRIMARY KEY(TripID,SeatID));
        INSERT INTO @Locks SELECT DISTINCT TripID,SeatID FROM dbo.Tickets
        WHERE BookingID=@BookingID AND [Status]=''Confirmed'';
        WHILE EXISTS(SELECT 1 FROM @Locks)
        BEGIN
            SELECT TOP(1) @LockTripID=TripID,@LockSeatID=SeatID FROM @Locks ORDER BY TripID,SeatID;
            EXEC dbo.usp_LockTripSeat @LockTripID,@LockSeatID;
            DELETE FROM @Locks WHERE TripID=@LockTripID AND SeatID=@LockSeatID;
        END;

        -- 先取消車票，已部分退票的車票不重複更新；然後更新訂單。
        UPDATE dbo.Tickets SET [Status]=''Cancelled'' WHERE BookingID=@BookingID AND [Status]=''Confirmed'';
        SET @CancelledTickets=@@ROWCOUNT;
        UPDATE dbo.Bookings SET [Status]=''Cancelled'' WHERE BookingID=@BookingID AND [Status]=''Confirmed'';
        IF @@ROWCOUNT<>1 THROW 51009,N''訂單狀態已改變。'',1;
        COMMIT TRANSACTION;
        IF @ShowResult=1
            SELECT @BookingID BookingID,''Cancelled'' BookingStatus,@CancelledTickets CancelledTickets,
                   N''訂單已取消'' Result;
    END TRY
    BEGIN CATCH
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH;
END;';
    COMMIT TRANSACTION;
    PRINT N'第四階段：5 個預存程序已安裝。';
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
SELECT name AS ProcedureName,'PASS' AS Result
FROM sys.procedures
WHERE schema_id=SCHEMA_ID(N'dbo') AND name IN (
    N'usp_LockTripSeat',N'usp_CheckSeatConflict',N'usp_CreateBooking',N'usp_CancelTicket',N'usp_CancelBooking')
ORDER BY name;
GO
