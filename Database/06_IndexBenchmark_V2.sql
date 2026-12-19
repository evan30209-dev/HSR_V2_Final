-- HSR V2 第六階段 C：十萬筆索引效能實驗（Heap vs. Nonclustered Index）
-- SSMS 全檔執行；本檔不新增任何正式班次、訂單、車票或使用者。
-- 只建立本連線的 #HSR_V2_IndexBench06 暫存表，實測結束後刪除。
-- 請截圖「訊息」頁 D/E 的 logical reads、CPU time、elapsed time；
-- 另點選 D/E 的 XML 執行計畫連結（或以 SSMS Ctrl+M 實際執行計畫檢視）。
-- 本檔已用 SET STATISTICS XML ON 產生兩個代表性查詢的實際計畫，
-- 不必額外開 Ctrl+M（若已開啟，計畫可能顯示於 Execution Plan 頁）。
-- 計畫不強制 INDEX HINT，讓最佳化器依真實資料選擇。
-- 暖機後各執行 20 次，計算實際平均時間，避免單次 0ms 無法比較。
-- DMV 平均 logical reads 屬選用資料；權限不足或計畫未留快取時以訊息頁實測為準。
USE [HSR_Booking_V2];
GO
SET NOCOUNT ON;
IF DB_NAME()<>N'HSR_Booking_V2' OR OBJECT_ID(N'dbo.Trips',N'U') IS NULL
 OR OBJECT_ID(N'dbo.Bookings',N'U') IS NULL OR OBJECT_ID(N'dbo.Tickets',N'U') IS NULL
 OR COL_LENGTH(N'dbo.Trips',N'ServiceType') IS NULL
BEGIN
    RAISERROR(N'請切換至已完成初始化的 V2 資料庫。',16,1);
    RETURN;
END;
IF @@TRANCOUNT<>0
BEGIN
    RAISERROR(N'請先結束外部交易。',16,1);
    RETURN;
END;
SET IMPLICIT_TRANSACTIONS OFF;
SET XACT_ABORT ON;

DECLARE @TripRowsBefore INT,@BookingRowsBefore INT,@TicketRowsBefore INT;
SELECT @TripRowsBefore=COUNT(*) FROM dbo.Trips;
SELECT @BookingRowsBefore=COUNT(*) FROM dbo.Bookings;
SELECT @TicketRowsBefore=COUNT(*) FROM dbo.Tickets;
IF OBJECT_ID(N'tempdb..#HSR_V2_IndexBench06') IS NOT NULL
    DROP TABLE #HSR_V2_IndexBench06;
CREATE TABLE #HSR_V2_IndexBench06 (
    DemoID INT NOT NULL,
    ServiceDate DATE NOT NULL,
    TripStatus VARCHAR(20) NOT NULL,
    TrainNumber VARCHAR(10) NOT NULL,
    ServiceType NVARCHAR(20) NOT NULL,
    DemoPayload CHAR(120) NOT NULL
);
-- 此時沒有 PK 或 Index，是純 Heap。
;WITH Digits AS (
    SELECT D FROM (VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9)) V(D)
), Numbers AS (
    SELECT A.D+B.D*10+C.D*100+D.D*1000+E.D*10000 N
    FROM Digits A CROSS JOIN Digits B CROSS JOIN Digits C CROSS JOIN Digits D CROSS JOIN Digits E
)
INSERT INTO #HSR_V2_IndexBench06(DemoID,ServiceDate,TripStatus,TrainNumber,ServiceType,DemoPayload)
SELECT N+1,DATEADD(DAY,N%1000,CONVERT(DATE,'20260101',112)),
       CASE WHEN (N/1000)%5=0 THEN 'Cancelled' ELSE 'Scheduled' END,
       RIGHT('000000'+CONVERT(VARCHAR(10),N+1),6),
       CASE N%3 WHEN 0 THEN N'直達' WHEN 1 THEN N'半直達' ELSE N'站站停' END,
       REPLICATE('X',120)
FROM Numbers;

DECLARE @DemoRows INT,@DemoDate DATE=DATEADD(DAY,123,CONVERT(DATE,'20260101',112)),
        @BeforeMatches INT,@AfterMatches INT,@SampleBefore INT,@SampleAfter INT,
        @TimingBeforeMatches INT,@TimingAfterMatches INT,@Reps INT=20,@I INT,
        @HadNoIndex BIT,@HasIndex BIT,@StartTime DATETIME2(7),
        @BeforeMs DECIMAL(19,6),@AfterMs DECIMAL(19,6),
        @BeforeReads DECIMAL(19,2),@AfterReads DECIMAL(19,2);
SELECT @DemoRows=COUNT(*) FROM #HSR_V2_IndexBench06;
SET @HadNoIndex=CASE WHEN NOT EXISTS(
    SELECT 1 FROM tempdb.sys.indexes WHERE object_id=OBJECT_ID(N'tempdb..#HSR_V2_IndexBench06') AND index_id>0
) THEN 1 ELSE 0 END;
SELECT @DemoRows AS DemoRows,@DemoDate AS FilterDate,N'Scheduled' AS FilterStatus;

-- 兩階段完全相同的資料、WHERE 條件與 COUNT，代表性計畫每次重新編譯。
DECLARE @PlanQuery NVARCHAR(MAX)=N'
SELECT @Matches=COUNT(*)
FROM #HSR_V2_IndexBench06
WHERE ServiceDate=@Date AND TripStatus=''Scheduled''
OPTION (RECOMPILE,MAXDOP 1);';
-- 重複測時使用快取計畫；添加唯一註解只為讀取本次 DMV，避免混入他次實驗。
DECLARE @MeasureBase NVARCHAR(MAX)=N'
SELECT @Matches=COUNT(*)
FROM #HSR_V2_IndexBench06
WHERE ServiceDate=@Date AND TripStatus=''Scheduled''
OPTION (MAXDOP 1);';
DECLARE @Param NVARCHAR(100)=N'@Date DATE,@Matches INT OUTPUT';
DECLARE @RunTag NVARCHAR(100)=CONCAT(N'HSR_V2_Bench_',CONVERT(NVARCHAR(36),NEWID())),
        @TagBefore NVARCHAR(120),@TagAfter NVARCHAR(120),
        @MeasureBefore NVARCHAR(MAX),@MeasureAfter NVARCHAR(MAX);
SET @TagBefore=@RunTag+N'_HEAP';
SET @TagAfter=@RunTag+N'_INDEX';
SET @MeasureBefore=@MeasureBase+N' /* '+@TagBefore+N' */';
SET @MeasureAfter=@MeasureBase+N' /* '+@TagAfter+N' */';
-- 動態批次隔離 DMV 權限/編譯錯誤；每個唯一標記只對應一個 SELECT。
DECLARE @StatsQuery NVARCHAR(MAX)=N'
    SELECT @Reads=CONVERT(DECIMAL(19,2),
        SUM(CONVERT(DECIMAL(38,0),Q.total_logical_reads))/
        NULLIF(SUM(CONVERT(DECIMAL(38,0),Q.execution_count)),0))
    FROM sys.dm_exec_query_stats Q CROSS APPLY sys.dm_exec_sql_text(Q.sql_handle) S
    WHERE CHARINDEX(@Tag,S.[text])>0;';

BEGIN TRY
    -- D0：暖機一次（已建立 100,000 筆資料），不清除全域快取。
    EXEC sys.sp_executesql @MeasureBefore,@Param,@Date=@DemoDate,@Matches=@BeforeMatches OUTPUT;
    PRINT N'========== D 無索引：請記錄 logical reads、CPU/elapsed time，查看實際執行計畫 ==========';
    SET STATISTICS IO ON;
    SET STATISTICS TIME ON;
    SET STATISTICS XML ON;
    EXEC sys.sp_executesql @PlanQuery,@Param,@Date=@DemoDate,@Matches=@SampleBefore OUTPUT;
    SET STATISTICS XML OFF;
    SET STATISTICS IO OFF;
    SET STATISTICS TIME OFF;
    SELECT N'D Heap 無索引' Phase,@SampleBefore MatchingRows;

    -- D1：暖機後 20 次平均耗時（含執行呼叫/迴圈開銷，非單次 CPU time）。
    SET @I=1;
    SET @StartTime=SYSUTCDATETIME();
    WHILE @I<=@Reps
    BEGIN
        EXEC sys.sp_executesql @MeasureBefore,@Param,@Date=@DemoDate,@Matches=@TimingBeforeMatches OUTPUT;
        SET @I+=1;
    END;
    SET @BeforeMs=CONVERT(DECIMAL(19,6),DATEDIFF_BIG(MICROSECOND,@StartTime,SYSUTCDATETIME())/1000.0/@Reps);

    -- 選用：從 SQL Server 查詢統計取真實平均 logical reads（含一次暖機）。
    -- 部分權限/暫存計畫情形取不到時留 NULL，勿將 NULL 當 0。
    BEGIN TRY
        EXEC sys.sp_executesql @StatsQuery,N'@Tag NVARCHAR(120),@Reads DECIMAL(19,2) OUTPUT',
             @Tag=@TagBefore,@Reads=@BeforeReads OUTPUT;
    END TRY
    BEGIN CATCH
        SET @BeforeReads=NULL;
        PRINT N'D：無法讀取查詢統計 DMV；請使用 STATISTICS IO 訊息中的 logical reads。';
    END CATCH;

    -- 新增單一覆蓋索引；正式資料表完全不受影響。
    CREATE NONCLUSTERED INDEX IX_Demo_Date_Status_Number
    ON #HSR_V2_IndexBench06(ServiceDate,TripStatus,TrainNumber);
    SET @HasIndex=CASE WHEN EXISTS(SELECT 1 FROM tempdb.sys.indexes
        WHERE object_id=OBJECT_ID(N'tempdb..#HSR_V2_IndexBench06')
          AND name=N'IX_Demo_Date_Status_Number' AND type=2 AND is_disabled=0) THEN 1 ELSE 0 END;

    -- E0：有索引後暖機一次，再用同一 SQL、同一參數取得執行計畫與 IO/TIME。
    EXEC sys.sp_executesql @MeasureAfter,@Param,@Date=@DemoDate,@Matches=@AfterMatches OUTPUT;
    PRINT N'========== E 有索引：請記錄 logical reads、CPU/elapsed time，查看實際執行計畫 ==========';
    SET STATISTICS IO ON;
    SET STATISTICS TIME ON;
    SET STATISTICS XML ON;
    EXEC sys.sp_executesql @PlanQuery,@Param,@Date=@DemoDate,@Matches=@SampleAfter OUTPUT;
    SET STATISTICS XML OFF;
    SET STATISTICS IO OFF;
    SET STATISTICS TIME OFF;
    SELECT N'E Nonclustered Index 有索引' Phase,@SampleAfter MatchingRows;

    -- E1：同樣執行 20 次，使用相同計時方法。
    SET @I=1;
    SET @StartTime=SYSUTCDATETIME();
    WHILE @I<=@Reps
    BEGIN
        EXEC sys.sp_executesql @MeasureAfter,@Param,@Date=@DemoDate,@Matches=@TimingAfterMatches OUTPUT;
        SET @I+=1;
    END;
    SET @AfterMs=CONVERT(DECIMAL(19,6),DATEDIFF_BIG(MICROSECOND,@StartTime,SYSUTCDATETIME())/1000.0/@Reps);

    BEGIN TRY
        EXEC sys.sp_executesql @StatsQuery,N'@Tag NVARCHAR(120),@Reads DECIMAL(19,2) OUTPUT',
             @Tag=@TagAfter,@Reads=@AfterReads OUTPUT;
    END TRY
    BEGIN CATCH
        SET @AfterReads=NULL;
        PRINT N'E：無法讀取查詢統計 DMV；請使用 STATISTICS IO 訊息中的 logical reads。';
    END CATCH;

    -- 真實測量結果：不預設加速倍數、不保證有索引一定更快。
    -- DMV NULL 表示沒有取得，而非 0 頁；STATISTICS IO 是本次報告主要依據。
    SELECT @DemoRows DemoRows,@SampleBefore BeforeMatchingRows,@SampleAfter AfterMatchingRows,
           @Reps RunsPerPhase,@BeforeMs BeforeAvgElapsedMs,@AfterMs AfterAvgElapsedMs,
           CONVERT(DECIMAL(19,2),@BeforeMs/NULLIF(@AfterMs,0)) ElapsedSpeedup,
           @BeforeReads BeforeAvgLogicalReads_DMV,@AfterReads AfterAvgLogicalReads_DMV,
           CONVERT(DECIMAL(19,2),@BeforeReads/NULLIF(@AfterReads,0)) LogicalReadsRatio_DMV;

    DROP TABLE #HSR_V2_IndexBench06;
    SELECT 1 TestNo,N'暫存資料 100,000 筆、無索引後建立索引' TestName,
         CASE WHEN @DemoRows=100000 AND @HadNoIndex=1 AND @HasIndex=1 THEN 'PASS' ELSE 'FAIL' END Result
    UNION ALL SELECT 2,N'索引前後條件相同、皆命中 80 筆',
         CASE WHEN @BeforeMatches=80 AND @AfterMatches=80 AND @SampleBefore=80 AND @SampleAfter=80
               AND @TimingBeforeMatches=80 AND @TimingAfterMatches=80 THEN 'PASS' ELSE 'FAIL' END
    UNION ALL SELECT 3,N'正式資料筆數未增加且暫存表已清除',
         CASE WHEN (SELECT COUNT(*) FROM dbo.Trips)=@TripRowsBefore
               AND (SELECT COUNT(*) FROM dbo.Bookings)=@BookingRowsBefore
               AND (SELECT COUNT(*) FROM dbo.Tickets)=@TicketRowsBefore
               AND OBJECT_ID(N'tempdb..#HSR_V2_IndexBench06') IS NULL THEN 'PASS' ELSE 'FAIL' END
    ORDER BY TestNo;
END TRY
BEGIN CATCH
    SET STATISTICS XML OFF;
    SET STATISTICS IO OFF;
    SET STATISTICS TIME OFF;
    IF OBJECT_ID(N'tempdb..#HSR_V2_IndexBench06') IS NOT NULL DROP TABLE #HSR_V2_IndexBench06;
    THROW;
END CATCH;
GO
