-- HSR V2 第四階段驗收：13 項功能測試
-- 先執行 04_BookingSystem_V2.sql。本檔請在無其他使用者的本機 V2 測試資料庫執行。
-- 測試過程會暫時新增並取消 4 筆訂單（8 張車票）；
-- 結束時僅清除本次測試訂單、車票、相關日誌，保留原始種子資料與其他訂單。
-- IDENTITY 編號可能因此有跳號，正常現象。失敗時也會嘗試清除本次資料。
-- 此檔採單連線測試，並非實際多連線搶票壓測；Trigger 下一階段另測。
USE [HSR_Booking_V2];
GO
SET NOCOUNT ON;
IF DB_NAME()<>N'HSR_Booking_V2'
   OR OBJECT_ID(N'dbo.usp_CreateBooking',N'P') IS NULL
   OR OBJECT_ID(N'dbo.usp_CancelTicket',N'P') IS NULL
   OR OBJECT_ID(N'dbo.usp_CancelBooking',N'P') IS NULL
   OR OBJECT_ID(N'dbo.usp_CheckSeatConflict',N'P') IS NULL
BEGIN
    RAISERROR(N'請先安裝 V2 第四階段所有預存程序。',16,1);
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

DECLARE @Results TABLE(TestNo INT PRIMARY KEY,TestName NVARCHAR(100),Result NVARCHAR(300));
DECLARE @Created TABLE(BookingID INT PRIMARY KEY);
DECLARE @User1 INT,@User2 INT,@Admin INT,@Trip INT,@Train INT,
        @ASeat INT,@BSeat INT,@CSeat INT,@DSeat INT,@ESeat INT,
        @A INT,@B INT,@C INT,@D INT,@Rejected INT,@TicketA INT,@TicketB INT,
        @Conflict BIT,@BookingBefore INT,@TicketBefore INT,@AuditBefore INT,
        @BeforeB INT,@BeforeT INT,@TestNo INT=1,@TestName NVARCHAR(100),
        @Tag NVARCHAR(45)=CONCAT(N'V2T-',CONVERT(NVARCHAR(36),NEWID())),
        @Json NVARCHAR(MAX),@ExpectedError NVARCHAR(80);
SELECT @User1=UserID FROM dbo.Users WHERE Email='test@example.com';
SELECT @User2=UserID FROM dbo.Users WHERE Email='demo2@example.com';
SELECT @Admin=UserID FROM dbo.Users WHERE Email='admin@example.com' AND [Role]='Admin';
SELECT @Trip=TripID,@Train=TrainID FROM dbo.Trips WHERE ServiceDate='20261230' AND TrainNumber='0105'
    AND TripStatus='Scheduled';

-- 動態找 4 個全程空標準座與 1 個全程空商務座，不假設 IDENTITY 從 1 開始。
DECLARE @Free TABLE(N INT PRIMARY KEY,SeatID INT NOT NULL UNIQUE);
INSERT INTO @Free
SELECT ROW_NUMBER() OVER(ORDER BY X.SeatID),X.SeatID
FROM (SELECT TOP(4) S.SeatID FROM dbo.Seats S
      WHERE S.TrainID=@Train AND S.SeatClass=N'標準車廂'
        AND NOT EXISTS(SELECT 1 FROM dbo.Tickets K WHERE K.TripID=@Trip AND K.SeatID=S.SeatID AND K.[Status]='Confirmed')
      ORDER BY S.SeatID) X;
SELECT @ASeat=SeatID FROM @Free WHERE N=1;
SELECT @BSeat=SeatID FROM @Free WHERE N=2;
SELECT @CSeat=SeatID FROM @Free WHERE N=3;
SELECT @DSeat=SeatID FROM @Free WHERE N=4;
SELECT TOP(1) @ESeat=S.SeatID FROM dbo.Seats S
WHERE S.TrainID=@Train AND S.SeatClass=N'商務車廂'
  AND NOT EXISTS(SELECT 1 FROM dbo.Tickets K WHERE K.TripID=@Trip AND K.SeatID=S.SeatID AND K.[Status]='Confirmed')
ORDER BY S.SeatID;
IF @User1 IS NULL OR @User2 IS NULL OR @Admin IS NULL OR @Trip IS NULL
 OR @ASeat IS NULL OR @BSeat IS NULL OR @CSeat IS NULL OR @DSeat IS NULL OR @ESeat IS NULL
BEGIN
    RAISERROR(N'缺少種子會員、班次或五個測試空位，停止。',16,1);
    RETURN;
END;
SELECT @BookingBefore=COUNT(*) FROM dbo.Bookings;
SELECT @TicketBefore=COUNT(*) FROM dbo.Tickets;
SELECT @AuditBefore=COUNT(*) FROM dbo.BookingAuditLog;

BEGIN TRY
    -- T01 正常多席：台北(2) -> 台中(7)，直達標準票價 700 元。
    -- 故意傳 price=1，驗證程式不採信輸入金額。
    SET @TestNo=1; SET @TestName=N'兩席訂票成功且由資料庫計價';
    SET @Json=CONCAT(N'[{"seat_id":',@ASeat,N',"passenger_name":"',@Tag,N'A","price":1},',
                     N'{"seat_id":',@BSeat,N',"passenger_name":"',@Tag,N'B","price":1}]');
    EXEC dbo.usp_CreateBooking @UserID=@User1,@TripID=@Trip,@OriginStationID=2,
        @DestinationStationID=7,@SeatsJson=@Json,@BookingID=@A OUTPUT,@ShowResult=0;
    IF @A IS NULL THROW 51901,N'未取得 BookingID。',1;
    INSERT INTO @Created VALUES(@A);
    SELECT @TicketA=TicketID FROM dbo.Tickets WHERE BookingID=@A AND SeatID=@ASeat;
    SELECT @TicketB=TicketID FROM dbo.Tickets WHERE BookingID=@A AND SeatID=@BSeat;
    IF @TicketA IS NULL OR @TicketB IS NULL
       OR (SELECT COUNT(*) FROM dbo.Tickets WHERE BookingID=@A AND [Status]='Confirmed')<>2
       OR (SELECT SUM(Price) FROM dbo.Tickets WHERE BookingID=@A)<>1400
       OR NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@A AND [Status]='Confirmed' AND UserID=@User1)
        THROW 51901,N'兩席訂票或票價不正確。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T02 JSON 格式與 1~4 席限制：拒絕重複座位、5 席、非陣列。
    SET @TestNo=2; SET @TestName=N'拒絕重複選位、超過四席與不合法 JSON';
    DECLARE @InvalidJson TABLE(N INT PRIMARY KEY,Payload NVARCHAR(MAX));
    INSERT INTO @InvalidJson VALUES
      (1,CONCAT(N'[{"seat_id":',@CSeat,N',"passenger_name":"',@Tag,N'D"},{"seat_id":',@CSeat,N',"passenger_name":"',@Tag,N'E"}]')),
      (2,CONCAT(N'[{"seat_id":',@ASeat,N',"passenger_name":"',@Tag,N'1"},{"seat_id":',@BSeat,N',"passenger_name":"',@Tag,
         N'2"},{"seat_id":',@CSeat,N',"passenger_name":"',@Tag,N'3"},{"seat_id":',@DSeat,N',"passenger_name":"',@Tag,
         N'4"},{"seat_id":',@ESeat,N',"passenger_name":"',@Tag,N'5"}]')),
      (3,N'{"seat_id":1,"passenger_name":"bad"}');
    DECLARE @J INT=1;
    WHILE @J<=3
    BEGIN
        SELECT @Json=Payload FROM @InvalidJson WHERE N=@J;
        SET @Rejected=NULL;
        BEGIN TRY
            EXEC dbo.usp_CreateBooking @UserID=@User1,@TripID=@Trip,@OriginStationID=2,
              @DestinationStationID=7,@SeatsJson=@Json,@BookingID=@Rejected OUTPUT,@ShowResult=0;
            IF @Rejected IS NOT NULL INSERT INTO @Created VALUES(@Rejected);
            THROW 51902,N'需求不合法卻被接受。',1;
        END TRY
        BEGIN CATCH
            IF ERROR_NUMBER()<>51005 THROW;
        END CATCH;
        SET @J+=1;
    END;
    IF (SELECT COUNT(*) FROM dbo.Bookings)<>@BookingBefore+1
       OR (SELECT COUNT(*) FROM dbo.Tickets)<>@TicketBefore+2
        THROW 51902,N'不合法請求產生殘留資料。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T03 混合空位+撞位：第一席 C 空，第二席 A 已售。兩席必須一起失敗。
    SET @TestNo=3; SET @TestName=N'任一席撞位整筆回滾（含 ConflictSeatID）';
    SELECT @BeforeB=COUNT(*) FROM dbo.Bookings;
    SELECT @BeforeT=COUNT(*) FROM dbo.Tickets;
    SET @Json=CONCAT(N'[{"seat_id":',@CSeat,N',"passenger_name":"',@Tag,N'F"},',
                     N'{"seat_id":',@ASeat,N',"passenger_name":"',@Tag,N'G"}]');
    SET @ExpectedError=CONCAT(N'[SeatID=',@ASeat,N']');
    SET @Rejected=NULL;
    BEGIN TRY
        EXEC dbo.usp_CreateBooking @UserID=@User2,@TripID=@Trip,@OriginStationID=2,
          @DestinationStationID=7,@SeatsJson=@Json,@BookingID=@Rejected OUTPUT,@ShowResult=0;
        IF @Rejected IS NOT NULL INSERT INTO @Created VALUES(@Rejected);
        THROW 51903,N'撞位應失敗。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51007 OR CHARINDEX(@ExpectedError,ERROR_MESSAGE())=0 THROW;
    END CATCH;
    IF @@TRANCOUNT<>0 OR @Rejected IS NOT NULL
       OR (SELECT COUNT(*) FROM dbo.Bookings)<>@BeforeB OR (SELECT COUNT(*) FROM dbo.Tickets)<>@BeforeT
       OR EXISTS(SELECT 1 FROM dbo.Tickets WHERE TripID=@Trip AND SeatID=@CSeat AND [Status]='Confirmed')
        THROW 51903,N'撞位後仍有殘留訂單或車票。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS：51007');

    -- T04 台北->台中與台中->左營共用同一座位 A。
    SET @TestNo=4; SET @TestName=N'不重疊區間可共用同座';
    SET @Json=CONCAT(N'[{"seat_id":',@ASeat,N',"passenger_name":"',@Tag,N'H"}]');
    EXEC dbo.usp_CreateBooking @UserID=@User2,@TripID=@Trip,@OriginStationID=7,
        @DestinationStationID=12,@SeatsJson=@Json,@BookingID=@B OUTPUT,@ShowResult=0;
    IF @B IS NULL THROW 51904,N'不重疊區間被拒絕。',1;
    INSERT INTO @Created VALUES(@B);
    IF NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE BookingID=@B AND SeatID=@ASeat
        AND OriginStationID=7 AND DestinationStationID=12 AND [Status]='Confirmed')
        THROW 51904,N'相接區間訂票結果不正確。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T05 直達未停苗栗：程序攔截 51002；另用 FK 直接嘗試插入並回滾。
    SET @TestNo=5; SET @TestName=N'直達車未停苗栗：程序與複合外鍵雙重攔截';
    SET @Json=CONCAT(N'[{"seat_id":',@CSeat,N',"passenger_name":"',@Tag,N'I"}]');
    SET @Rejected=NULL;
    BEGIN TRY
        EXEC dbo.usp_CreateBooking @UserID=@User1,@TripID=@Trip,@OriginStationID=2,
          @DestinationStationID=6,@SeatsJson=@Json,@BookingID=@Rejected OUTPUT,@ShowResult=0;
        IF @Rejected IS NOT NULL INSERT INTO @Created VALUES(@Rejected);
        THROW 51905,N'直達車不應可訂苗栗站。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51002 THROW;
    END CATCH;
    BEGIN TRY
        BEGIN TRANSACTION;
        INSERT INTO dbo.Tickets(BookingID,TripID,SeatID,OriginStationID,DestinationStationID,
           PassengerName,Price,[Status]) VALUES(@A,@Trip,@CSeat,2,6,@Tag,700,'Confirmed');
        ROLLBACK TRANSACTION;
        THROW 51905,N'複合外鍵沒有攔截未停靠站。',1;
    END TRY
    BEGIN CATCH
        IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
        IF ERROR_NUMBER()<>547 OR CHARINDEX(N'FK_Tickets_DestinationStop',ERROR_MESSAGE())=0 THROW;
    END CATCH;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS：51002 與 FK 547');

    -- T06 他人不得取消票或訂單，即便知道 ID。
    SET @TestNo=6; SET @TestName=N'拒絕別人取消車票及整筆訂單';
    BEGIN TRY
        EXEC dbo.usp_CancelTicket @TicketID=@TicketA,@UserID=@User2,@ShowResult=0;
        THROW 51906,N'他人退票不應成功。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51008 THROW;
    END CATCH;
    BEGIN TRY
        EXEC dbo.usp_CancelBooking @UserID=@User2,@BookingID=@A,@ShowResult=0;
        THROW 51906,N'他人取消訂單不應成功。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51008 THROW;
    END CATCH;
    IF (SELECT COUNT(*) FROM dbo.Tickets WHERE BookingID=@A AND [Status]='Confirmed')<>2
        THROW 51906,N'權限檢查後狀態異常。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS：51008');

    -- T07 部分退票：A 仍有第二張票，主檔維持 Confirmed。
    SET @TestNo=7; SET @TestName=N'退第一張票，主檔維持 Confirmed 且僅該席釋放';
    EXEC dbo.usp_CancelTicket @TicketID=@TicketA,@UserID=@User1,@ShowResult=0;
    EXEC dbo.usp_CheckSeatConflict @Trip,@ASeat,2,7,@Conflict OUTPUT,0;
    IF @Conflict IS NULL OR @Conflict<>0
       OR NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@A AND [Status]='Confirmed')
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE TicketID=@TicketA AND [Status]='Cancelled')
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE TicketID=@TicketB AND [Status]='Confirmed')
        THROW 51907,N'部分退票狀態或釋位錯誤。',1;
    EXEC dbo.usp_CheckSeatConflict @Trip,@BSeat,2,7,@Conflict OUTPUT,0;
    IF @Conflict IS NULL OR @Conflict<>1 THROW 51907,N'未退的座位不應被釋放。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T08 把 A 的台北->台中釋位再賣給 User2；後一段 B 不受影響。
    SET @TestNo=8; SET @TestName=N'部分退票後成功重新出售同一席';
    SET @Json=CONCAT(N'[{"seat_id":',@ASeat,N',"passenger_name":"',@Tag,N'J"}]');
    EXEC dbo.usp_CreateBooking @UserID=@User2,@TripID=@Trip,@OriginStationID=2,
        @DestinationStationID=7,@SeatsJson=@Json,@BookingID=@C OUTPUT,@ShowResult=0;
    IF @C IS NULL THROW 51908,N'已退座位無法重新出售。',1;
    INSERT INTO @Created VALUES(@C);
    IF NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE BookingID=@C AND SeatID=@ASeat AND [Status]='Confirmed')
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE BookingID=@B AND [Status]='Confirmed')
        THROW 51908,N'重新售票或相接區間狀態錯誤。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T09 退掉 A 的最後一張 Confirmed 票，主檔自動轉 Cancelled。
    SET @TestNo=9; SET @TestName=N'退最後一張票，自動聯動訂單 Cancelled';
    EXEC dbo.usp_CancelTicket @TicketID=@TicketB,@UserID=@User1,@ShowResult=0;
    IF NOT EXISTS(SELECT 1 FROM dbo.Bookings WHERE BookingID=@A AND [Status]='Cancelled')
       OR (SELECT COUNT(*) FROM dbo.Tickets WHERE BookingID=@A AND [Status]='Cancelled')<>2
        THROW 51909,N'最後一張退票後主檔未同步。',1;
    EXEC dbo.usp_CheckSeatConflict @Trip,@BSeat,2,7,@Conflict OUTPUT,0;
    IF @Conflict IS NULL OR @Conflict<>0 THROW 51909,N'最後一席仍被占用。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T10 一次四席（3 標準 + 1 商務），檢查價格與票數。
    SET @TestNo=10; SET @TestName=N'四席上限訂票成功，商務艙正確計價';
    SET @Json=CONCAT(N'[{"seat_id":',@BSeat,N',"passenger_name":"',@Tag,N'K"},',
        N'{"seat_id":',@CSeat,N',"passenger_name":"',@Tag,N'L"},',
        N'{"seat_id":',@DSeat,N',"passenger_name":"',@Tag,N'M"},',
        N'{"seat_id":',@ESeat,N',"passenger_name":"',@Tag,N'N"}]');
    EXEC dbo.usp_CreateBooking @UserID=@User1,@TripID=@Trip,@OriginStationID=2,
        @DestinationStationID=7,@SeatsJson=@Json,@BookingID=@D OUTPUT,@ShowResult=0;
    IF @D IS NULL THROW 51910,N'無法購買四席。',1;
    INSERT INTO @Created VALUES(@D);
    IF (SELECT COUNT(*) FROM dbo.Tickets WHERE BookingID=@D AND [Status]='Confirmed')<>4
       OR (SELECT SUM(Price) FROM dbo.Tickets WHERE BookingID=@D)<>3350
       OR NOT EXISTS(SELECT 1 FROM dbo.Tickets WHERE BookingID=@D AND SeatID=@ESeat AND Price=1250)
        THROW 51910,N'四席或商務票價不正確。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T11 整單取消：一般會員不能冒充 admin；真的 Admin 可取消他人訂單。
    SET @TestNo=11; SET @TestName=N'整單取消釋位及管理員角色驗證';
    BEGIN TRY
        EXEC dbo.usp_CancelBooking @UserID=@User2,@BookingID=@D,@IsAdmin=1,@ShowResult=0;
        THROW 51911,N'一般會員不應可使用管理員模式。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51010 THROW;
    END CATCH;
    EXEC dbo.usp_CancelBooking @UserID=@Admin,@BookingID=@D,@IsAdmin=1,@ShowResult=0;
    EXEC dbo.usp_CancelBooking @UserID=@User2,@BookingID=@B,@ShowResult=0;
    EXEC dbo.usp_CancelBooking @UserID=@User2,@BookingID=@C,@ShowResult=0;
    IF (SELECT COUNT(*) FROM dbo.Tickets WHERE BookingID=@D AND [Status]='Cancelled')<>4
       OR EXISTS(SELECT 1 FROM dbo.Tickets K JOIN @Created R ON R.BookingID=K.BookingID WHERE K.[Status]='Confirmed')
       OR EXISTS(SELECT 1 FROM dbo.Bookings B JOIN @Created R ON R.BookingID=B.BookingID WHERE B.[Status]<>'Cancelled')
        THROW 51911,N'整單取消沒有同步釋放全部有效車票。',1;
    EXEC dbo.usp_CheckSeatConflict @Trip,@ASeat,2,12,@Conflict OUTPUT,0;
    IF @Conflict IS NULL OR @Conflict<>0 THROW 51911,N'整單取消後座位仍被占用。',1;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS');

    -- T12 最終狀態不可再次取消（程序層）；下一階段另驗證 Trigger。
    SET @TestNo=12; SET @TestName=N'已取消之訂單及車票禁止再次變更';
    BEGIN TRY
        EXEC dbo.usp_CancelBooking @UserID=@User1,@BookingID=@A,@ShowResult=0;
        THROW 51912,N'終態訂單不應再次取消。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51009 THROW;
    END CATCH;
    BEGIN TRY
        EXEC dbo.usp_CancelTicket @TicketID=@TicketA,@UserID=@User1,@ShowResult=0;
        THROW 51912,N'終態車票不應再次取消。',1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER()<>51009 THROW;
    END CATCH;
    INSERT INTO @Results VALUES(@TestNo,@TestName,N'PASS：51009');
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    DECLARE @Failure NVARCHAR(300)=LEFT(CONCAT(N'FAIL ',ERROR_NUMBER(),N'：',ERROR_MESSAGE()),300);
    INSERT INTO @Results VALUES(@TestNo,COALESCE(@TestName,N'測試準備'),@Failure);
END CATCH;

-- 先輸出測試資料證據，再清除本次測試的可識別記錄。禁止全表 DELETE。
SELECT B.BookingID,B.[Status] BookingStatus,K.TicketID,K.SeatID,K.PassengerName,K.Price,K.[Status] TicketStatus
FROM @Created R JOIN dbo.Bookings B ON B.BookingID=R.BookingID
JOIN dbo.Tickets K ON K.BookingID=B.BookingID ORDER BY B.BookingID,K.TicketID;

BEGIN TRY
    BEGIN TRANSACTION;
    -- 失敗時也找回具有本次唯一標記的訂單，正常流程則 @Created 已包含它們。
    INSERT INTO @Created
    SELECT DISTINCT K.BookingID FROM dbo.Tickets K JOIN dbo.Bookings B ON B.BookingID=K.BookingID
    WHERE K.TripID=@Trip AND K.PassengerName LIKE @Tag+N'%'
      AND B.UserID IN (@User1,@User2)
      AND NOT EXISTS(SELECT 1 FROM @Created R WHERE R.BookingID=K.BookingID);
    DELETE L FROM dbo.BookingAuditLog L JOIN @Created R ON R.BookingID=L.BookingID;
    DELETE K FROM dbo.Tickets K JOIN @Created R ON R.BookingID=K.BookingID;
    DELETE B FROM dbo.Bookings B JOIN @Created R ON R.BookingID=B.BookingID;
    COMMIT TRANSACTION;
    IF (SELECT COUNT(*) FROM dbo.Bookings)<>@BookingBefore
       OR (SELECT COUNT(*) FROM dbo.Tickets)<>@TicketBefore
       OR (SELECT COUNT(*) FROM dbo.BookingAuditLog)<>@AuditBefore
       OR @@TRANCOUNT<>0
        THROW 51913,N'測試前後筆數不一致（請確認無其他同時寫入）。',1;
    INSERT INTO @Results VALUES(13,N'清除本次測試資料，保留原有訂單與車票',N'PASS');
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    INSERT INTO @Results VALUES(13,N'清除本次測試資料',LEFT(CONCAT(N'FAIL ',ERROR_NUMBER(),N'：',ERROR_MESSAGE()),300));
END CATCH;

-- 最下方應為 13 個 PASS；如中途失敗，後續項目不會假裝通過。
SELECT TestNo,TestName,Result FROM @Results ORDER BY TestNo;
GO
