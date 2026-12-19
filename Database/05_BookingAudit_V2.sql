-- HSR V2 第五階段：訂單四態狀態機、Trigger 自動稽核、管理員狀態更新
-- 請先完成 V2 01~04。本檔只部署 SQL 物件，不刪除資料、不修改 V1。
-- BookingAuditLog 已由 01 建立，02 初始化 30 筆模擬日誌；不重複建表或回填歷史。
-- 處理終態權限：先在程序層拒絕；Trigger 再防止直接 SQL 繞過狀態機。
-- 本課堂模擬允許手動標記已完成/未報到，不限制乘車時間已過。
-- 後端用 51009 -> HTTP 400 INVALID_STATUS_TRANSITION，51010 -> 403。
USE [HSR_Booking_V2];
GO
SET NOCOUNT ON;
IF DB_NAME()<>N'HSR_Booking_V2'
 OR OBJECT_ID(N'dbo.BookingAuditLog',N'U') IS NULL
 OR COL_LENGTH(N'dbo.Users',N'Role') IS NULL
 OR COL_LENGTH(N'dbo.Bookings',N'Status') IS NULL
 OR COL_LENGTH(N'dbo.Tickets',N'Status') IS NULL
 OR OBJECT_ID(N'dbo.usp_LockTripSeat',N'P') IS NULL
 OR OBJECT_ID(N'dbo.usp_CreateBooking',N'P') IS NULL
 OR OBJECT_ID(N'dbo.usp_CancelBooking',N'P') IS NULL
 OR OBJECT_ID(N'dbo.usp_CancelTicket',N'P') IS NULL
BEGIN
    RAISERROR(N'請先完成 V2 第一至第四階段。',16,1);
    RETURN;
END;
IF @@TRANCOUNT<>0
BEGIN
    RAISERROR(N'請先結束外部交易。',16,1);
    RETURN;
END;
SET IMPLICIT_TRANSACTIONS OFF;
SET XACT_ABORT ON;

BEGIN TRY
    BEGIN TRANSACTION;
    EXEC sys.sp_executesql N'CREATE OR ALTER TRIGGER dbo.trg_Bookings_Audit
ON dbo.Bookings
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    -- 新訂單必須從 Confirmed 開始；終態種子資料已在 02 先建立。
    IF EXISTS (
        SELECT 1 FROM inserted I LEFT JOIN deleted D ON D.BookingID=I.BookingID
        WHERE D.BookingID IS NULL AND I.[Status] COLLATE Latin1_General_100_BIN2<>''Confirmed''
    )
        THROW 51009,N''新訂單必須從 Confirmed 開始。'',1;

    -- 只容許 Confirmed -> Completed / Cancelled / NoShow。
    -- 同狀態更新視為無變化，不會重複記錄；任何一列非法，整個語句失敗。
    IF EXISTS (
        SELECT 1 FROM inserted I JOIN deleted D ON D.BookingID=I.BookingID
        WHERE I.[Status] COLLATE Latin1_General_100_BIN2<>D.[Status] COLLATE Latin1_General_100_BIN2
          AND (D.[Status] COLLATE Latin1_General_100_BIN2<>''Confirmed''
               OR I.[Status] COLLATE Latin1_General_100_BIN2 NOT IN (''Completed'',''Cancelled'',''NoShow''))
    )
        THROW 51009,N''訂單已為最終狀態，無法再次變更。'',1;

    -- 額外保護主從一致性：終態主檔不得留下 Confirmed 車票。
    -- Completed/NoShow 允許先前已取消的部分車票；其餘必須與主檔同態。
    -- 所有終態需至少有一張同態車票；實際業務程序先改車票、再改主檔。
    IF EXISTS (
        SELECT 1 FROM inserted I JOIN deleted D ON D.BookingID=I.BookingID
        WHERE D.[Status]=''Confirmed'' AND I.[Status] IN (''Completed'',''Cancelled'',''NoShow'')
          AND (NOT EXISTS(SELECT 1 FROM dbo.Tickets K WHERE K.BookingID=I.BookingID AND K.[Status]=I.[Status])
               OR EXISTS(SELECT 1 FROM dbo.Tickets K WHERE K.BookingID=I.BookingID
                         AND K.[Status]<>I.[Status] AND K.[Status]<>''Cancelled''))
    )
        THROW 51009,N''請先同步有效車票狀態，再變更訂單主檔。'',1;

    -- INSERT ... SELECT 是寫入資料，不是對 pyodbc 回傳 SELECT 結果集。
    -- inserted = 新值；deleted = 舊值。集合式處理多列，不假設只有一筆。
    INSERT INTO dbo.BookingAuditLog(BookingID,EventType,OldStatus,NewStatus)
    SELECT I.BookingID,
           CASE WHEN D.BookingID IS NULL THEN ''Created'' ELSE ''StatusChanged'' END,
           D.[Status],I.[Status]
    FROM inserted I LEFT JOIN deleted D ON D.BookingID=I.BookingID
    WHERE D.BookingID IS NULL OR I.[Status]<>D.[Status];
    -- 日誌與原交易一起提交或回滾；Trigger 不輸出 SELECT/PRINT，不自行 COMMIT。
    -- THROW + XACT_ABORT ON 使非法變更不可提交，由外層 CATCH 完成 ROLLBACK。
END;';

    EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE dbo.usp_UpdateBookingStatus
    @UserID INT,
    @BookingID INT,
    @NewStatus VARCHAR(20),
    @ShowResult BIT=1
AS
BEGIN
    SET NOCOUNT ON;
    IF @@TRANCOUNT<>0
    BEGIN
        RAISERROR(N''請先結束外部交易，再呼叫管理員狀態更新。'',16,1);
        RETURN;
    END;
    SET IMPLICIT_TRANSACTIONS OFF;
    SET XACT_ABORT ON;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    DECLARE @OldStatus VARCHAR(20),@Target VARCHAR(20),@LockResult INT,
            @Resource NVARCHAR(255),@LockTripID INT,@LockSeatID INT;
    -- 絕不能信任前端傳來的角色；此 UserID 來自後端驗證過的 JWT。
    IF NOT EXISTS(SELECT 1 FROM dbo.Users WHERE UserID=@UserID AND [Role]=''Admin'')
        THROW 51010,N''權限不足，僅限管理員存取。'',1;
    SET @Target=CASE @NewStatus COLLATE Latin1_General_100_BIN2
                    WHEN ''Completed'' THEN ''Completed''
                    WHEN ''Cancelled'' THEN ''Cancelled''
                    WHEN ''NoShow'' THEN ''NoShow'' END;
    IF @Target IS NULL
        THROW 51009,N''狀態只允許 Completed、Cancelled、NoShow。'',1;

    -- Cancelled 沿用第四階段整單取消，不重複實作鎖定/授權。
    -- usp_CancelBooking 自行管理交易，因此不可在此先 BEGIN TRAN。
    IF @Target=''Cancelled''
    BEGIN
        EXEC dbo.usp_CancelBooking @UserID=@UserID,@BookingID=@BookingID,@IsAdmin=1,@ShowResult=0;
        IF @ShowResult=1
            SELECT @BookingID BookingID,''Confirmed'' OldStatus,''Cancelled'' NewStatus,
                   N''訂單狀態已更新為 Cancelled'' Message;
        RETURN;
    END;

    -- Completed / NoShow: 與部分退票共用訂單鎖，再依固定順序取得座位鎖。
    BEGIN TRY
        BEGIN TRANSACTION;
        SET @Resource=CONCAT(N''HSR_V2_Booking:'',@BookingID);
        EXEC @LockResult=sys.sp_getapplock @Resource=@Resource,@LockMode=''Exclusive'',
            @LockOwner=''Transaction'',@LockTimeout=10000,@DbPrincipal=''public'';
        IF @LockResult<0 THROW 51003,N''訂單鎖定逾時或失敗。'',1;
        IF NOT EXISTS(SELECT 1 FROM dbo.Users WHERE UserID=@UserID AND [Role]=''Admin'')
            THROW 51010,N''權限不足，僅限管理員存取。'',1;
        SELECT @OldStatus=[Status] FROM dbo.Bookings WHERE BookingID=@BookingID;
        IF @OldStatus IS NULL THROW 51008,N''訂單不存在。'',1;
        IF @OldStatus<>''Confirmed''
            THROW 51009,N''訂單已為最終狀態，無法再次變更。'',1;

        DECLARE @Locks TABLE(TripID INT,SeatID INT,PRIMARY KEY(TripID,SeatID));
        INSERT INTO @Locks SELECT DISTINCT TripID,SeatID FROM dbo.Tickets
        WHERE BookingID=@BookingID AND [Status]=''Confirmed'';
        IF NOT EXISTS(SELECT 1 FROM @Locks)
            THROW 51009,N''訂單沒有有效車票，無法變更狀態。'',1;
        WHILE EXISTS(SELECT 1 FROM @Locks)
        BEGIN
            SELECT TOP(1) @LockTripID=TripID,@LockSeatID=SeatID FROM @Locks ORDER BY TripID,SeatID;
            EXEC dbo.usp_LockTripSeat @LockTripID,@LockSeatID;
            DELETE FROM @Locks WHERE TripID=@LockTripID AND SeatID=@LockSeatID;
        END;

        -- 保留已部分退票的 Cancelled 車票，其餘 Confirmed 車票一併變更。
        UPDATE dbo.Tickets SET [Status]=@Target WHERE BookingID=@BookingID AND [Status]=''Confirmed'';
        IF @@ROWCOUNT=0 THROW 51009,N''有效車票狀態已改變。'',1;
        -- Trigger 會驗證這次轉換，並在同一交易寫入 StatusChanged 稽核。
        UPDATE dbo.Bookings SET [Status]=@Target WHERE BookingID=@BookingID AND [Status]=''Confirmed'';
        IF @@ROWCOUNT<>1 THROW 51009,N''訂單狀態已改變。'',1;
        COMMIT TRANSACTION;
        IF @ShowResult=1
            SELECT @BookingID BookingID,@OldStatus OldStatus,@Target NewStatus,
                   CONCAT(N''訂單狀態已更新為 '',@Target) Message;
    END TRY
    BEGIN CATCH
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH;
END;';
    ENABLE TRIGGER dbo.trg_Bookings_Audit ON dbo.Bookings;
    COMMIT TRANSACTION;
    PRINT N'第五階段：四態自動稽核與管理員程序安裝完成。';
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;

SELECT N'trg_Bookings_Audit' AS ObjectName,
       CASE WHEN EXISTS(SELECT 1 FROM sys.triggers WHERE object_id=OBJECT_ID(N'dbo.trg_Bookings_Audit')
             AND parent_id=OBJECT_ID(N'dbo.Bookings') AND is_disabled=0) THEN 'PASS' ELSE 'FAIL' END Result
UNION ALL
SELECT N'usp_UpdateBookingStatus',
       CASE WHEN OBJECT_ID(N'dbo.usp_UpdateBookingStatus',N'P') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END;
SELECT COUNT(*) AS ExistingAuditRows FROM dbo.BookingAuditLog;
GO
