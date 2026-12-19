-- HSR V2 第二階段：十二月排班及測試資料（不碰 V1）
-- 先完成 01_CreateDatabase_V2.sql；只在九張表全空時初始化。
-- 示範資料及票價均為模擬。種子日誌直接初始化，後續才安裝 Trigger。
-- 模擬費率：按沿線站序差（不是實際停靠數），直達 140/250、
-- 半直達 120/200、站站停 100/150（標準/商務，每區間新台幣）。
USE [HSR_Booking_V2];
GO
IF DB_NAME() <> N'HSR_Booking_V2'
BEGIN
    RAISERROR(N'資料庫切換失敗，未執行初始化。', 16, 1);
    RETURN;
END;
SET NOCOUNT ON;
SET XACT_ABORT ON;
IF COL_LENGTH(N'dbo.Users',N'Role') IS NULL
    OR COL_LENGTH(N'dbo.Trips',N'ServiceType') IS NULL
    OR COL_LENGTH(N'dbo.Bookings',N'Status') IS NULL
    OR COL_LENGTH(N'dbo.Tickets',N'Status') IS NULL
    OR OBJECT_ID(N'dbo.BookingAuditLog',N'U') IS NULL
BEGIN
    RAISERROR(N'請先完成 V2 第一階段。',16,1);
    RETURN;
END;
BEGIN TRY
    BEGIN TRANSACTION;
    DECLARE @Lock INT;
    EXEC @Lock = sys.sp_getapplock @Resource='HSR_V2_Seed',
        @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000;
    IF @Lock < 0
        THROW 51100, N'初始化鎖定失敗。',1;

    IF EXISTS(SELECT 1 FROM dbo.Users) OR EXISTS(SELECT 1 FROM dbo.Stations)
        OR EXISTS(SELECT 1 FROM dbo.Trains) OR EXISTS(SELECT 1 FROM dbo.Trips)
        OR EXISTS(SELECT 1 FROM dbo.Seats) OR EXISTS(SELECT 1 FROM dbo.TripStops)
        OR EXISTS(SELECT 1 FROM dbo.Bookings) OR EXISTS(SELECT 1 FROM dbo.Tickets)
        OR EXISTS(SELECT 1 FROM dbo.BookingAuditLog)
    BEGIN
        COMMIT TRANSACTION;
        PRINT N'已存在資料，跳過初始化；沒有修改原資料。';
    END
    ELSE
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.triggers WHERE parent_id=OBJECT_ID(N'dbo.Bookings') AND is_disabled=0)
            THROW 51101,N'請先初始化種子資料，再安裝訂單 Trigger。',1;

        -- 1. 會員：公開示範帳號，PBKDF2 + salt 雜湊，勿用於正式營運。
        INSERT INTO dbo.Users(UserName,Email,PasswordHash,Phone,[Role])
        VALUES
            (N'系統管理員', 'admin@example.com', 'pbkdf2:sha256:600000$92f4b96c66adb00042$eeaf3e12a22b805af31f5e3bce70bb272bfa073f4cad09e67b2306189562c28f', '0900000000', 'Admin'),
            (N'王小明', 'test@example.com', 'pbkdf2:sha256:600000$b825ee74315eb57567$be3dcee9c12daccbd45077f829c2a55077a02a1609ccb6d030ce73a654723afc', '0900000001', 'User'),
            (N'陳小華', 'demo2@example.com', 'pbkdf2:sha256:600000$acb2cea1fb5623c5c2$b448b2a87f4a9cbf8255f744c6eae97a2b1357b0567f57a68dd581e797667080', '0900000002', 'User'),
            (N'林小美', 'demo3@example.com', 'pbkdf2:sha256:600000$fc9c948c1429f7da81$a0be78be357a072321bf0d83aa49c697b7ee09c73ea339023074f809792e4bad', '0900000003', 'User');

        -- 2. 車站。明確指定站序 1~12，固定測試環境的車站 ID。
        SET IDENTITY_INSERT dbo.Stations ON;
        INSERT INTO dbo.Stations(StationID,StationName) VALUES
            (1,N'南港'),(2,N'台北'),(3,N'板橋'),(4,N'桃園'),
            (5,N'新竹'),(6,N'苗栗'),(7,N'台中'),(8,N'彰化'),
            (9,N'雲林'),(10,N'嘉義'),(11,N'台南'),(12,N'左營');
        SET IDENTITY_INSERT dbo.Stations OFF;

        -- 3. 實體列車：保留實際產生的 TrainID，不假設 ID 從 1 開始。
        DECLARE @Fleet TABLE (FleetNo INT PRIMARY KEY, TrainID INT NOT NULL UNIQUE);
        DECLARE @F INT=1, @TrainID INT;
        WHILE @F<=6
        BEGIN
            INSERT INTO dbo.Trains(TrainModel) VALUES(N'700T');
            SET @TrainID=CONVERT(INT,SCOPE_IDENTITY());
            INSERT INTO @Fleet VALUES(@F,@TrainID);
            SET @F+=1;
        END;

        -- 4. 每車 12 車廂、10 排，6 車沒有 B 座。
        INSERT INTO dbo.Seats(TrainID,CarNumber,SeatNumber,SeatClass)
        SELECT F.TrainID,C.N,CONCAT(R.N,L.Letter),
            CASE WHEN C.N=6 THEN N'商務車廂' ELSE N'標準車廂' END
        FROM @Fleet F
        CROSS JOIN (VALUES(1),(2),(3),(4),(5),(6),(7),(8),(9),(10),(11),(12)) C(N)
        CROSS JOIN (VALUES(1),(2),(3),(4),(5),(6),(7),(8),(9),(10)) R(N)
        CROSS JOIN (VALUES('A'),('B'),('C'),('D'),('E')) L(Letter)
        WHERE C.N<>6 OR L.Letter<>'B';

        -- 5. 三種南下停靠模板。時間為距起始站出發的分鐘數。
        -- 北上按模板反轉時間與停靠順序。
        DECLARE @Pattern TABLE(
            ServiceType NVARCHAR(20), StationID INT, SouthOrder INT,
            ArrMin INT NULL, DepMin INT NULL,
            PRIMARY KEY(ServiceType,StationID), UNIQUE(ServiceType,SouthOrder));
        INSERT INTO @Pattern VALUES
            (N'直達',1,1,NULL,0),(N'直達',2,2,8,10),(N'直達',3,3,18,20),
            (N'直達',7,4,57,60),(N'直達',12,5,105,NULL),
            (N'半直達',1,1,NULL,0),(N'半直達',2,2,8,10),(N'半直達',3,3,18,20),
            (N'半直達',4,4,32,34),(N'半直達',5,5,46,48),
            (N'半直達',7,6,68,70),(N'半直達',10,7,100,102),(N'半直達',12,8,138,NULL);
        INSERT INTO @Pattern
        SELECT N'站站停',StationID,StationID,
            CASE WHEN StationID=1 THEN NULL ELSE (StationID-1)*15 END,
            CASE WHEN StationID=12 THEN NULL WHEN StationID=1 THEN 0 ELSE (StationID-1)*15+2 END
        FROM dbo.Stations;

        -- 6. 每日 8 班；前兩列車來回各一趟，另四列車單程交替方向。
        DECLARE @Plan TABLE(
            TrainNumber VARCHAR(10) PRIMARY KEY, ServiceType NVARCHAR(20),
            IsNorth BIT, StartMin INT, OddFleet INT, EvenFleet INT);
        INSERT INTO @Plan VALUES
            ('0105',N'直達',0,470,1,1),('0112',N'直達',1,750,1,1),
            ('0613',N'半直達',0,360,2,2),('0650',N'半直達',1,840,2,2),
            ('0809',N'站站停',0,630,3,4),('0814',N'站站停',1,660,4,3),
            ('0667',N'半直達',0,1150,5,6),('0682',N'半直達',1,1160,6,5);

        DECLARE @Day DATE='20261201', @Last DATE='20261231';
        WHILE @Day<=@Last
        BEGIN
            INSERT INTO dbo.Trips(TrainID,TrainNumber,ServiceDate,ServiceType,TripStatus)
            SELECT F.TrainID,P.TrainNumber,@Day,P.ServiceType,'Scheduled'
            FROM @Plan P JOIN @Fleet F
              ON F.FleetNo=CASE WHEN DAY(@Day)%2=1 THEN P.OddFleet ELSE P.EvenFleet END;

            INSERT INTO dbo.TripStops(TripID,StationID,StopOrder,ArrivalTime,DepartureTime)
            SELECT T.TripID,S.StationID,
                CASE WHEN P.IsNorth=1 THEN M.StopCount+1-S.SouthOrder ELSE S.SouthOrder END,
                DATEADD(MINUTE,P.StartMin+CASE WHEN P.IsNorth=1 THEN M.EndMin-S.DepMin ELSE S.ArrMin END,
                    CAST(@Day AS DATETIME2)),
                DATEADD(MINUTE,P.StartMin+CASE WHEN P.IsNorth=1 THEN M.EndMin-S.ArrMin ELSE S.DepMin END,
                    CAST(@Day AS DATETIME2))
            FROM dbo.Trips T JOIN @Plan P ON P.TrainNumber=T.TrainNumber
            JOIN @Pattern S ON S.ServiceType=P.ServiceType
            CROSS APPLY (SELECT COUNT(*) StopCount, MAX(ArrMin) EndMin
                         FROM @Pattern X WHERE X.ServiceType=P.ServiceType) M
            WHERE T.ServiceDate=@Day;
            SET @Day=DATEADD(DAY,1,@Day);
        END;

        -- 7. 二十筆模擬訂單：一次 1~4 張票，分散不同日期、車種與區間。
        -- 每筆使用不同日期，因此同一班次不會有重疊種子車票。
        DECLARE @I INT=1,@BookingID INT,@TripID INT,@UserID INT,@Count INT,
                @Status VARCHAR(20),@Number VARCHAR(10),@SeedDay DATE,
                @Origin INT,@Dest INT,@Type NVARCHAR(20),@Price DECIMAL(10,2),
                @BookingTime DATETIME2,@ChangeTime DATETIME2,@Passenger NVARCHAR(50);
        WHILE @I<=20
        BEGIN
            SET @SeedDay=DATEADD(DAY,(@I-1)*30/19,CONVERT(DATE,'20261201'));
            SET @Number=CASE @I%4 WHEN 0 THEN '0105' WHEN 1 THEN '0613'
                          WHEN 2 THEN '0809' ELSE '0650' END;
            SET @Origin=CASE @I%4 WHEN 0 THEN 2 WHEN 1 THEN 2 WHEN 2 THEN 6 ELSE 12 END;
            SET @Dest=CASE @I%4 WHEN 0 THEN 7 WHEN 1 THEN 12 WHEN 2 THEN 11 ELSE 2 END;
            SET @Status=CASE WHEN @I<=12 THEN CASE @I%4
                WHEN 1 THEN 'Completed' WHEN 2 THEN 'NoShow'
                WHEN 3 THEN 'Cancelled' ELSE 'Confirmed' END
                WHEN @I=16 THEN 'Cancelled' ELSE 'Confirmed' END;
            SET @Count=1+@I%4;
            SELECT @UserID=UserID,@Passenger=UserName FROM dbo.Users
            WHERE Email=CASE @I%3 WHEN 0 THEN 'test@example.com'
                        WHEN 1 THEN 'demo2@example.com' ELSE 'demo3@example.com' END;
            SELECT @TripID=TripID,@TrainID=TrainID,@Type=ServiceType
            FROM dbo.Trips WHERE TrainNumber=@Number AND ServiceDate=@SeedDay;
            SET @Price=ABS(@Dest-@Origin)*CASE @Type
                WHEN N'直達' THEN 140 WHEN N'半直達' THEN 120 ELSE 100 END;
            SET @BookingTime=DATEADD(HOUR,10,CAST(DATEADD(DAY,-1,@SeedDay) AS DATETIME2));
            INSERT INTO dbo.Bookings(UserID,BookingDate,[Status])
            VALUES(@UserID,@BookingTime,@Status);
            SET @BookingID=CONVERT(INT,SCOPE_IDENTITY());

            INSERT INTO dbo.Tickets(BookingID,TripID,SeatID,OriginStationID,
                DestinationStationID,PassengerName,Price,[Status])
            SELECT @BookingID,@TripID,S.SeatID,@Origin,@Dest,
                CASE WHEN L.N=1 THEN @Passenger ELSE CONCAT(@Passenger,N'同行者',L.N-1) END,
                @Price,@Status
            FROM (VALUES(1,'1A'),(2,'1B'),(3,'1C'),(4,'1D')) L(N,SeatNo)
            JOIN dbo.Seats S ON S.TrainID=@TrainID AND S.CarNumber=1
                AND S.SeatNumber=L.SeatNo
            WHERE L.N<=@Count;
            IF @@ROWCOUNT<>@Count
                THROW 51102,N'種子車票數量錯誤。',1;

            INSERT INTO dbo.BookingAuditLog(BookingID,EventType,OldStatus,NewStatus,ChangedAt)
            VALUES(@BookingID,'Created',NULL,'Confirmed',@BookingTime);
            IF @Status<>'Confirmed'
            BEGIN
                SET @ChangeTime=CASE WHEN @Status='Cancelled'
                    THEN DATEADD(HOUR,1,@BookingTime)
                    ELSE DATEADD(HOUR,23,CAST(@SeedDay AS DATETIME2)) END;
                INSERT INTO dbo.BookingAuditLog(BookingID,EventType,OldStatus,NewStatus,ChangedAt)
                VALUES(@BookingID,'StatusChanged','Confirmed',@Status,@ChangeTime);
            END;
            SET @I+=1;
        END;

        -- 8. 驗收不符即全部回滾。
        IF (SELECT COUNT(*) FROM dbo.Users)<>4 OR (SELECT COUNT(*) FROM dbo.Stations)<>12
           OR (SELECT COUNT(*) FROM dbo.Trains)<>6 OR (SELECT COUNT(*) FROM dbo.Seats)<>3540
           OR (SELECT COUNT(*) FROM dbo.Trips)<>248 OR (SELECT COUNT(*) FROM dbo.TripStops)<>2046
           OR (SELECT COUNT(*) FROM dbo.Bookings)<>20 OR (SELECT COUNT(*) FROM dbo.Tickets)<>50
           OR (SELECT COUNT(*) FROM dbo.BookingAuditLog)<>30
            THROW 51103,N'初始化筆數不正確，將回滾。',1;
        IF EXISTS(SELECT T.TripID FROM dbo.Trips T JOIN dbo.TripStops P ON P.TripID=T.TripID
            GROUP BY T.TripID,T.ServiceType
            HAVING COUNT(*)<>CASE T.ServiceType WHEN N'直達' THEN 5 WHEN N'半直達' THEN 8 ELSE 12 END)
            THROW 51104,N'車種停靠站數不正確。',1;
        IF EXISTS (SELECT 1 FROM dbo.Tickets K JOIN dbo.Trips T ON T.TripID=K.TripID
            JOIN dbo.Seats S ON S.SeatID=K.SeatID
            JOIN dbo.TripStops A ON A.TripID=K.TripID AND A.StationID=K.OriginStationID
            JOIN dbo.TripStops B ON B.TripID=K.TripID AND B.StationID=K.DestinationStationID
            WHERE S.TrainID<>T.TrainID OR A.StopOrder>=B.StopOrder)
            THROW 51105,N'種子車票座位或方向錯誤。',1;
        COMMIT TRANSACTION;
        PRINT N'V2 初始化成功！';
    END;
END TRY
BEGIN CATCH
    IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
    -- 若在車站插入時出錯，恢復 session 設定。
    SET IDENTITY_INSERT dbo.Stations OFF;
    THROW;
END CATCH;

-- 驗收 1：實際筆數。
SELECT 'Users' TableName,COUNT(*) TotalRows FROM dbo.Users
UNION ALL SELECT 'Stations',COUNT(*) FROM dbo.Stations
UNION ALL SELECT 'Trains',COUNT(*) FROM dbo.Trains
UNION ALL SELECT 'Seats',COUNT(*) FROM dbo.Seats
UNION ALL SELECT 'Trips',COUNT(*) FROM dbo.Trips
UNION ALL SELECT 'TripStops',COUNT(*) FROM dbo.TripStops
UNION ALL SELECT 'Bookings',COUNT(*) FROM dbo.Bookings
UNION ALL SELECT 'Tickets',COUNT(*) FROM dbo.Tickets
UNION ALL SELECT 'BookingAuditLog',COUNT(*) FROM dbo.BookingAuditLog;

-- 驗收 2：各車種班次、停靠站數。
SELECT T.ServiceType,COUNT(DISTINCT T.TripID) TripCount,
       COUNT(*) TotalStops
FROM dbo.Trips T JOIN dbo.TripStops P ON P.TripID=T.TripID
GROUP BY T.ServiceType;

-- 驗收 3：台北至台中三種車種的實際模擬時間。
SELECT T.TrainNumber,T.ServiceType,
       CONVERT(CHAR(5),A.DepartureTime,108) DepartureTime,
       CONVERT(CHAR(5),B.ArrivalTime,108) ArrivalTime,
       DATEDIFF(MINUTE,A.DepartureTime,B.ArrivalTime) DurationMinutes
FROM dbo.Trips T JOIN dbo.TripStops A ON A.TripID=T.TripID AND A.StationID=2
JOIN dbo.TripStops B ON B.TripID=T.TripID AND B.StationID=7
WHERE T.ServiceDate='20261215' AND A.StopOrder<B.StopOrder
ORDER BY A.DepartureTime;

-- 驗收 4：固定資料與常客榜；既有使用者後續可改變訂單數。
SELECT N'31 天，每日 8 班' TestName,
    CASE WHEN (SELECT COUNT(DISTINCT ServiceDate) FROM dbo.Trips)=31
         AND (SELECT MIN(ServiceDate) FROM dbo.Trips)='20261201'
         AND (SELECT MAX(ServiceDate) FROM dbo.Trips)='20261231'
         AND NOT EXISTS(SELECT 1 FROM dbo.Trips GROUP BY ServiceDate HAVING COUNT(*)<>8)
         THEN 'PASS' ELSE 'FAIL' END Result
UNION ALL SELECT N'6 輛列車，每輛 590 座',
    CASE WHEN (SELECT COUNT(*) FROM dbo.Trains)=6
         AND (SELECT COUNT(*) FROM dbo.Seats)=3540
         AND NOT EXISTS(SELECT 1 FROM dbo.Seats GROUP BY TrainID HAVING COUNT(*)<>590)
         THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT N'直達車 5 站且不經苗栗',
    CASE WHEN (SELECT COUNT(*) FROM dbo.Trips WHERE ServiceType=N'直達')=62
         AND NOT EXISTS(SELECT 1 FROM dbo.Trips T JOIN dbo.TripStops P ON P.TripID=T.TripID
            WHERE T.ServiceType=N'直達' AND P.StationID NOT IN (1,2,3,7,12))
         AND NOT EXISTS(SELECT T.TripID FROM dbo.Trips T LEFT JOIN dbo.TripStops P ON P.TripID=T.TripID
            WHERE T.ServiceType=N'直達' GROUP BY T.TripID HAVING COUNT(P.StationID)<>5)
         THEN 'PASS' ELSE 'FAIL' END
UNION ALL SELECT N'至少兩位有效消費超過 500 元',
    CASE WHEN (SELECT COUNT(*) FROM (
        SELECT B.UserID FROM dbo.Bookings B JOIN dbo.Tickets K ON K.BookingID=B.BookingID
        WHERE K.[Status]='Confirmed' AND B.[Status]='Confirmed'
        GROUP BY B.UserID HAVING SUM(K.Price)>500
    ) C)>=2 THEN 'PASS' ELSE 'FAIL' END;
GO
