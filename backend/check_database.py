"""Preflight the ODBC driver, V2 schema and required objects before starting Flask."""
import sys
import pyodbc
from app import app
from db import query

def main():
    print("Installed ODBC drivers:", ", ".join(pyodbc.drivers()))
    try:
        with app.app_context():
            row = query("""
                SELECT DB_NAME() AS DatabaseName,
                    (SELECT COUNT(*) FROM dbo.Stations) StationCount,
                    (SELECT COUNT(*) FROM dbo.Trips) TripCount,
                    (SELECT COUNT(*) FROM dbo.Seats) SeatCount,
                    CASE WHEN COL_LENGTH('dbo.Users','Role') IS NOT NULL
                        AND COL_LENGTH('dbo.Trips','ServiceType') IS NOT NULL
                        AND COL_LENGTH('dbo.Tickets','Status') IS NOT NULL
                        AND OBJECT_ID('dbo.usp_CreateBooking','P') IS NOT NULL
                        AND OBJECT_ID('dbo.usp_CancelTicket','P') IS NOT NULL
                        AND OBJECT_ID('dbo.usp_CancelBooking','P') IS NOT NULL
                        AND OBJECT_ID('dbo.usp_UpdateBookingStatus','P') IS NOT NULL
                        AND OBJECT_ID('dbo.vw_TripRoutes','V') IS NOT NULL
                        AND OBJECT_ID('dbo.vw_ActiveTicketRanges','V') IS NOT NULL
                        AND OBJECT_ID('dbo.vw_BookingSummary','V') IS NOT NULL
                        AND OBJECT_ID('dbo.vw_DashboardKPI','V') IS NOT NULL
                        AND EXISTS(SELECT 1 FROM sys.triggers
                           WHERE object_id=OBJECT_ID('dbo.trg_Bookings_Audit') AND is_disabled=0)
                      THEN 1 ELSE 0 END AS SchemaReady
            """)[0]
            print(row)
            ok = (row["DatabaseName"] == "HSR_Booking_V2" and row["SchemaReady"] == 1
                  and row["StationCount"] == 12 and row["TripCount"] == 248 and row["SeatCount"] == 3540)
            print("DATABASE CHECK:", "PASS" if ok else "FAIL")
            return 0 if ok else 1
    except pyodbc.Error as exc:
        print("DATABASE CHECK: FAIL (SQLSTATE:", str(exc.args[0])[:5] if exc.args else "?", ")")
        print("Check SSMS server name, ODBC driver, Windows authentication and V2 database.")
        return 1

if __name__ == "__main__":
    sys.exit(main())
