-- HSR V2 第五階段測試：13 項驗收
-- 先完成 05_BookingAudit_V2.sql。本檔只能在本機測試資料庫、無其他使用者時執行。
-- 所有新增資料皆有唯一測試標記；正常完成或中途失敗都嘗試清除本次測試資料。
-- 不回填或刪除種子日誌；IDENTITY 跳號屬正常。
USE [HSR_Booking_V2];
GO
SET NOCOUNT ON;
IF DB_NAME()<>N'HSR_Booking_V2'
 OR OBJECT_ID(N'dbo.usp_UpdateBookingStatus',N'P') IS NULL
 OR NOT EXISTS(SELECT 1 FROM sys.triggers WHERE object_id=OBJECT_ID(N'dbo.trg_Bookings_Audit')
       AND parent_id=OBJECT_ID(N'dbo.Bookings') AND is_disabled=0)
BEGIN
    RAISERROR(N'請先完成第五階段 Trigger 與預存程序安裝。',16,1);
    RETURN;
END;
IF @@TRANCOUNT<>0
BEGIN
    RAISERROR(N'請先結束外部交易。',16,1);
    RETURN;
END;
SET IMPLICIT_TRANSACTIONS OFF;
SET XACT_ABORT ON;
SET TRANSACTION ISOLATION LEVEL READ COMMITTED;

DECLARE @Results TABLE(TestNo INT PRIMARY KEY,TestName NVARCHAR(120),Result NVARCHAR(300));
DECLARE @Created TABLE(BookingID INT PRIMARY KEY);
DECLARE @BatchIDs TABLE(BookingID INT PRIMARY KEY);
DECLARE @UserID INT,@AdminID INT,@TripID INT,@TrainID INT,@SeatA INT,@SeatB INT,
        @A INT,@B INT,@C INT,@D INT,@E INT,@TicketA INT,@TicketB INT,@TicketD1 INT,@TicketD2 INT,
        @BeforeBookings INT,@BeforeTickets INT,@BeforeAudit INT,
        @TestNo INT=1,@TestName NVARCHAR(120),@Tag NVARCHAR(45)=CONCAT(N'V2A-',CONVERT(NVARCHAR(36),NEWID())),
        @Json1 NVARCHAR(MAX),@Json2 NVARCHAR(MAX),@OldDate DATETIME2,@Conflict BIT,
        @CaughtError INT,@CaughtXact INT,@BatchOne INT,@BatchTwo INT;
SELECT @UserID=UserID FROM dbo.Users WHERE Email='test@example.com' AND [Role]='User';
SELECT @AdminID=UserID FROM dbo.Users WHERE Email='admin@example.com' AND [Role]='Admin';
SELECT @TripID=TripID,@TrainID=TrainID FROM dbo.Trips
WHERE ServiceDate='20261230' AND TrainNumber='0105' AND TripStatus='Scheduled';
DECLARE @Free TABLE(N INT PRIMARY KEY,SeatID INT UNIQUE);
INSERT INTO @Free
SELECT ROW_NUMBER() OVER(ORDER BY Q.SeatID),Q.SeatID
FROM (
    SELECT TOP(2) S.SeatID FROM dbo.Seats S
    WHERE S.TrainID=@TrainID AND S.SeatClass=N'標準車廂'
      AND NOT EXISTS(SELECT 1 FROM dbo.Tickets K WHERE K.TripID=@TripID AND K.SeatID=S.SeatID AND K.[Status]='Confirmed')
    ORDER BY S.SeatID
) Q;
SELECT @SeatA=SeatID FROM @Free WHERE N=1;
SELECT @SeatB=SeatID FROM @Free WHERE N=2;
IF @UserID IS NULL OR @AdminID IS NULL OR @TripID IS NULL OR @SeatA IS NULL OR @SeatB IS NULL
BEGIN
    RAISERROR(N'缺少示範會員、班次或可用座位。',16,1);
    RETURN;
END;
SET @Json1=CONCAT(N'[{"seat_id":',@SeatA,N',"passenger_name":"',@Tag,N'A"}]');
SET @Json2=CONCAT(N'[{"seat_id":',@SeatA,N',"passenger_name":"',@Tag,N'A"},',
                  N'{"seat_id":',@SeatB,N',"passenger_name":"',@Tag,N'B"}]');
SELECT @BeforeBookings=COUNT(*) FROM dbo.Bookings;
SELECT @BeforeTickets=COUNT(*) FROM dbo.Tickets;
SELECT @BeforeAudit=COUNT(*) FROM dbo.BookingAuditLog;

BEGIN TRY
    -- T01：建立訂單時 Trigger 自動記錄 Created，與車票筆數無關。
    SET @TestNo=1; SET @TestName=N'兩席新訂單自動產生一筆 Created 日誌';
    EXEC dbo.usp_CreateBooking @UserID=@UserID,@TripID=@TripID,@OriginStationID=2,@DestinationStationID=7,
        @SeatsJson=@Json2,@BookingID=@A OUTPUT,@ShowResult=0;
    IF @A IS NULL THROW 51901,N'訂票未回傳 ID。',1;
    INSERT INTO @Created VALUES(@A);
    SELECT @TicketA=TicketID FROM dbo.Tickets WHERE BookingID=@A AND SeatID=@SeatA;
    SELECT @TicketB=TicketID FROM dbo.Tickets WHERE BookingID=@A AND SeatID=@SeatB;
    IF @TicketA IS NULL OR @TicketB IS NULL
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@A)<>1
       OR NOT EXISTS(SELECT 1 FROM dbo.BookingAuditLog WHERE BookingID=@A AND EventType='Created'
                     AND OldStatus IS NULL AND NewStatus='Confirmed')
        THROW 51901,N'Created 日誌不正確。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T02：單張取消，訂單主檔仍 Confirmed，所以不應增加訂單狀態日誌。
    SET @TestNo=2; SET @TestName=N'部分退票維持 Confirmed、不重複產生主檔稽核';
    EXEC dbo.usp_CancelTicket @TicketID=@TicketA,@UserID=@UserID,@ShowResult=0;
    IF NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@A AND [Status]='Confirmed')
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE TicketID=@TicketA AND [Status]='Cancelled')
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE TicketID=@TicketB AND [Status]='Confirmed')
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@A)<>1
        THROW 51902,N'單張退票與稽核不正確。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T03：Admin 標記 Completed，只轉換尚有效的車票，已取消車票保留。
    SET @TestNo=3; SET @TestName=N'Confirmed → Completed、車票同步且保留已取消車票';
    EXEC dbo.usp_UpdateBookingStatus @UserID=@AdminID,@BookingID=@A,@NewStatus='Completed',@ShowResult=0;
    IF NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@A AND [Status]='Completed')
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE TicketID=@TicketA AND [Status]='Cancelled')
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE TicketID=@TicketB AND [Status]='Completed')
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@A)<>2
       OR NOT EXISTS(SELECT 1 FROM dbo.BookingAuditLog WHERE BookingID=@A AND EventType='StatusChanged'
                    AND OldStatus='Confirmed' AND NewStatus='Completed')
        THROW 51903,N'Completed 狀態或日誌不正確。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T04：直接 UPDATE 嘗試 Completed -> Cancelled，真正讓 Trigger 攔截。
    -- 額外先改 BookingDate，證明前一個語句也不能因非法轉換而提交。
    SET @TestNo=4; SET @TestName=N'Trigger 直接攔截終態變更且交易回滾';
    SELECT @OldDate=BookingDate FROM dbo.Bookings WHERE BookingID=@A;
    BEGIN TRY
        BEGIN TRANSACTION;
        UPDATE dbo.Bookings SET BookingDate=DATEADD(MINUTE,1,BookingDate) WHERE BookingID=@A;
        UPDATE dbo.Bookings SET [Status]='Cancelled' WHERE BookingID=@A;
        ROLLBACK TRANSACTION;
        THROW 51904,N'直接 SQL 修改終態竟然成功。',1;
    END TRY
    BEGIN CATCH
        SELECT @CaughtError=ERROR_NUMBER(),@CaughtXact=XACT_STATE();
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
        IF @CaughtError<>51009 OR @CaughtXact=1 THROW;
    END CATCH;
    IF @@TRANCOUNT<>0
       OR NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@A AND [Status]='Completed' AND BookingDate=@OldDate)
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE TicketID=@TicketB AND [Status]='Completed')
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@A)<>2
        THROW 51904,N'終態變更被拒後資料或日誌仍有異動。',1;
    -- API 對應的程序層也應攔截（HTTP 400 / INVALID_STATUS_TRANSITION）。
    BEGIN TRY
        EXEC dbo.usp_UpdateBookingStatus @UserID=@AdminID,@BookingID=@A,@NewStatus='Cancelled',@ShowResult=0;
        THROW 51904,N'管理員程序不應允許終態再次轉換。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51009 THROW;
    END CATCH;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS：51009');

    -- T05：同狀態/非狀態變更不是狀態轉換。
    SET @TestNo=5; SET @TestName=N'同狀態更新不產生多餘日誌';
    UPDATE dbo.Bookings SET [Status]=[Status],BookingDate=BookingDate WHERE BookingID=@A;
    IF (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@A)<>2
        THROW 51905,N'相同狀態出現多餘稽核日誌。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T06：一般使用者不可用 Admin API；非法目標 Confirmed 被拒。
    SET @TestNo=6; SET @TestName=N'管理員身份與目標狀態驗證';
    EXEC dbo.usp_CreateBooking @UserID=@UserID,@TripID=@TripID,@OriginStationID=2,@DestinationStationID=7,
        @SeatsJson=@Json1,@BookingID=@B OUTPUT,@ShowResult=0;
    IF @B IS NULL THROW 51906,N'測試訂票失敗。',1;
    INSERT INTO @Created VALUES(@B);
    BEGIN TRY
        EXEC dbo.usp_UpdateBookingStatus @UserID=@UserID,@BookingID=@B,@NewStatus='NoShow',@ShowResult=0;
        THROW 51906,N'一般會員不應可更新站務狀態。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51010 THROW;
    END CATCH;
    BEGIN TRY
        EXEC dbo.usp_UpdateBookingStatus @UserID=@AdminID,@BookingID=@B,@NewStatus='Confirmed',@ShowResult=0;
        THROW 51906,N'不允許指定 Confirmed 為更新目標。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51009 THROW;
    END CATCH;
    IF NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@B AND [Status]='Confirmed')
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@B)<>1
        THROW 51906,N'非法管理操作造成狀態改變。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS：51010 / 51009');

    -- T07：Confirmed -> NoShow。
    SET @TestNo=7; SET @TestName=N'Confirmed → NoShow，主檔車票及稽核同步';
    EXEC dbo.usp_UpdateBookingStatus @UserID=@AdminID,@BookingID=@B,@NewStatus='NoShow',@ShowResult=0;
    IF NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@B AND [Status]='NoShow')
       OR (SELECT COUNT(*) FROM dbo.Tickets WHERE BookingID=@B AND [Status]='NoShow')<>1
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@B)<>2
       OR NOT EXISTS(SELECT 1 FROM dbo.BookingAuditLog WHERE BookingID=@B AND EventType='StatusChanged'
                    AND OldStatus='Confirmed' AND NewStatus='NoShow')
        THROW 51907,N'NoShow 狀態或稽核不正確。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T08：Admin 取消整單走 usp_CancelBooking。
    SET @TestNo=8; SET @TestName=N'Confirmed → Cancelled，整單釋位與稽核';
    EXEC dbo.usp_CreateBooking @UserID=@UserID,@TripID=@TripID,@OriginStationID=2,@DestinationStationID=7,
        @SeatsJson=@Json2,@BookingID=@C OUTPUT,@ShowResult=0;
    IF @C IS NULL THROW 51908,N'測試訂票失敗。',1;
    INSERT INTO @Created VALUES(@C);
    EXEC dbo.usp_UpdateBookingStatus @UserID=@AdminID,@BookingID=@C,@NewStatus='Cancelled',@ShowResult=0;
    IF NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@C AND [Status]='Cancelled')
       OR (SELECT COUNT(*) FROM dbo.Tickets WHERE BookingID=@C AND [Status]='Cancelled')<>2
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@C)<>2
       OR NOT EXISTS(SELECT 1 FROM dbo.BookingAuditLog WHERE BookingID=@C AND EventType='StatusChanged'
                     AND OldStatus='Confirmed' AND NewStatus='Cancelled')
        THROW 51908,N'整單取消狀態或稽核異常。',1;
    EXEC dbo.usp_CheckSeatConflict @TripID,@SeatA,2,7,@Conflict OUTPUT,0;
    IF @Conflict IS NULL OR @Conflict<>0 THROW 51908,N'取消後座位仍被占用。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T09：最後一張車票退票後，主檔改 Cancelled，並自動記錄一次。
    SET @TestNo=9; SET @TestName=N'退最後一張有效車票，自動記錄訂單取消';
    EXEC dbo.usp_CreateBooking @UserID=@UserID,@TripID=@TripID,@OriginStationID=2,@DestinationStationID=7,
        @SeatsJson=@Json2,@BookingID=@D OUTPUT,@ShowResult=0;
    IF @D IS NULL THROW 51909,N'測試訂票失敗。',1;
    INSERT INTO @Created VALUES(@D);
    SELECT @TicketD1=TicketID FROM dbo.Tickets WHERE BookingID=@D AND SeatID=@SeatA;
    SELECT @TicketD2=TicketID FROM dbo.Tickets WHERE BookingID=@D AND SeatID=@SeatB;
    EXEC dbo.usp_CancelTicket @TicketID=@TicketD1,@UserID=@UserID,@ShowResult=0;
    IF (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@D)<>1
        THROW 51909,N'非最後一張票不應產生取消主檔稽核。',1;
    EXEC dbo.usp_CancelTicket @TicketID=@TicketD2,@UserID=@UserID,@ShowResult=0;
    IF NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@D AND [Status]='Cancelled')
       OR (SELECT COUNT(*) FROM dbo.Tickets WHERE BookingID=@D AND [Status]='Cancelled')<>2
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@D)<>2
       OR NOT EXISTS(SELECT 1 FROM dbo.BookingAuditLog WHERE BookingID=@D AND EventType='StatusChanged'
                     AND OldStatus='Confirmed' AND NewStatus='Cancelled')
        THROW 51909,N'單張退票最後一張稽核不正確。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T10：一個 SQL INSERT/UPDATE 同時處理兩筆訂單，必須記錄兩列。
    -- 僅限隔離測試直接 DML，所有資料保留在同一交易，最後 ROLLBACK。
    SET @TestNo=10; SET @TestName=N'多列 INSERT/UPDATE 稽核與交易回滾';
    BEGIN TRANSACTION;
    INSERT INTO dbo.Bookings(UserID,[Status]) OUTPUT inserted.BookingID INTO @BatchIDs
    VALUES(@UserID,'Confirmed'),(@UserID,'Confirmed');
    SELECT @BatchOne=MIN(BookingID),@BatchTwo=MAX(BookingID) FROM @BatchIDs;
    INSERT INTO dbo.Tickets(BookingID,TripID,SeatID,OriginStationID,DestinationStationID,PassengerName,Price,[Status])
    VALUES(@BatchOne,@TripID,@SeatA,2,7,@Tag,700,'Confirmed'),
          (@BatchTwo,@TripID,@SeatB,2,7,@Tag,700,'Confirmed');
    IF (SELECT COUNT(*) FROM dbo.BookingAuditLog L JOIN @BatchIDs I ON I.BookingID=L.BookingID
        WHERE EventType='Created' AND OldStatus IS NULL AND NewStatus='Confirmed')<>2
        THROW 51910,N'多筆新增沒有完整記錄。',1;
    UPDATE K SET [Status]='Completed' FROM dbo.Tickets K JOIN @BatchIDs I ON I.BookingID=K.BookingID;
    UPDATE B SET [Status]='Completed' FROM dbo.Bookings B JOIN @BatchIDs I ON I.BookingID=B.BookingID;
    IF (SELECT COUNT(*) FROM dbo.BookingAuditLog L JOIN @BatchIDs I ON I.BookingID=L.BookingID
        WHERE EventType='StatusChanged' AND OldStatus='Confirmed' AND NewStatus='Completed')<>2
        THROW 51910,N'多筆更新沒有完整記錄。',1;
    ROLLBACK TRANSACTION;
    IF EXISTS(SELECT 1 FROM dbo.Bookings B WHERE B.BookingID IN (@BatchOne,@BatchTwo))
       OR EXISTS(SELECT 1 FROM dbo.Tickets K WHERE K.BookingID IN (@BatchOne,@BatchTwo))
       OR EXISTS(SELECT 1 FROM dbo.BookingAuditLog L WHERE L.BookingID IN (@BatchOne,@BatchTwo))
        THROW 51910,N'回滾後仍殘留多列測試資料或稽核日誌。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T11：直接修改主檔為 Completed 但車票仍 Confirmed，應由 Trigger 拒絕。
    SET @TestNo=11; SET @TestName=N'Trigger 防止終態主檔與有效車票不一致';
    EXEC dbo.usp_CreateBooking @UserID=@UserID,@TripID=@TripID,@OriginStationID=2,@DestinationStationID=7,
        @SeatsJson=@Json1,@BookingID=@E OUTPUT,@ShowResult=0;
    IF @E IS NULL THROW 51911,N'測試訂票失敗。',1;
    INSERT INTO @Created VALUES(@E);
    BEGIN TRY
        BEGIN TRANSACTION;
        UPDATE dbo.Bookings SET [Status]='Completed' WHERE BookingID=@E;
        ROLLBACK TRANSACTION;
        THROW 51911,N'未同步車票的主檔狀態更新應被拒。',1;
    END TRY
    BEGIN CATCH
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
        IF ERROR_NUMBER()<>51009 THROW;
    END CATCH;
    IF NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@E AND [Status]='Confirmed')
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE BookingID=@E AND [Status]='Confirmed')
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog WHERE BookingID=@E)<>1
        THROW 51911,N'不一致的狀態更新造成資料殘留。',1;
    EXEC dbo.usp_CancelBooking @UserID=@UserID,@BookingID=@E,@ShowResult=0;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS：51009');

    -- T12：新的訂單不得直接以終態新增（種子於 Trigger 之前載入）。
    SET @TestNo=12; SET @TestName=N'Trigger 拒絕直接建立終態新訂單';
    BEGIN TRY
        BEGIN TRANSACTION;
        INSERT INTO dbo.Bookings(UserID,[Status]) VALUES(@UserID,'Completed');
        ROLLBACK TRANSACTION;
        THROW 51912,N'新增訂單必須從 Confirmed 開始。',1;
    END TRY
    BEGIN CATCH
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
        IF ERROR_NUMBER()<>51009 THROW;
    END CATCH;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS：51009');
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    INSERT INTO @Results VALUES(@TestNo,COALESCE(@TestName,N'測試準備'),
        LEFT(CONCAT(N'FAIL ',ERROR_NUMBER(),N'：',ERROR_MESSAGE()),300));
END CATCH;

-- 先顯示自動產生的稽核證據，再清理本次測試資料。
SELECT L.AuditID,L.BookingID,L.EventType,L.OldStatus,L.NewStatus,L.ChangedAt
FROM dbo.BookingAuditLog L JOIN @Created R ON R.BookingID=L.BookingID
ORDER BY L.BookingID,L.AuditID;
BEGIN TRY
    BEGIN TRANSACTION;
    INSERT INTO @Created
    SELECT DISTINCT K.BookingID FROM dbo.Tickets K JOIN dbo.Bookings B ON B.BookingID=K.BookingID
    WHERE K.TripID=@TripID AND K.PassengerName LIKE @Tag+N'%' AND B.UserID=@UserID
      AND NOT EXISTS(SELECT 1 FROM @Created R WHERE R.BookingID=K.BookingID);
    DELETE L FROM dbo.BookingAuditLog L JOIN @Created R ON R.BookingID=L.BookingID;
    DELETE K FROM dbo.Tickets K JOIN @Created R ON R.BookingID=K.BookingID;
    DELETE B FROM dbo.Bookings B JOIN @Created R ON R.BookingID=B.BookingID;
    COMMIT TRANSACTION;
    IF (SELECT COUNT(*) FROM dbo.Bookings)<>@BeforeBookings
       OR (SELECT COUNT(*) FROM dbo.Tickets)<>@BeforeTickets
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog)<>@BeforeAudit
       OR @@TRANCOUNT<>0
        THROW 51913,N'測試前後筆數不相符。',1;
    INSERT INTO @Results VALUES(13,N'清理本次測試資料，原始訂單與日誌不變',N'PASS');
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    INSERT INTO @Results VALUES(13,N'清除本次測試資料',LEFT(CONCAT(N'FAIL ',ERROR_NUMBER(),N'：',ERROR_MESSAGE()),300));
END CATCH;

-- 預期三個終態、稽核、回滾、清理等 13 項檢查均 PASS。
SELECT TestNo,TestName,Result FROM @Results ORDER BY TestNo;
GO
