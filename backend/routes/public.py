"""Public timetable and seat-availability routes."""
from flask import Blueprint, jsonify, request
from db import query
from helpers import ApiError, legacy, route_ids, parse_date, positive_int
from ai_state import ai_status

bp = Blueprint("public", __name__)

@bp.get("/")
def home():
    return jsonify(Service="HSR Booking API V2", Health="/api/health")

@bp.get("/api/health")
def health():
    row = query("""
        SELECT DB_NAME() AS [Database],
               (SELECT COUNT(*) FROM dbo.Stations) AS StationCount,
               (SELECT COUNT(*) FROM dbo.Trips) AS TripCount,
               (SELECT COUNT(*) FROM dbo.Seats) AS SeatCount
    """)[0]
    return jsonify(Status="ok", **row, **ai_status())

@bp.get("/api/stations")
def stations():
    return legacy(query("SELECT StationID,StationName FROM dbo.Stations ORDER BY StationID"))

@bp.get("/api/dates")
def dates():
    return legacy(query("""
        SELECT DISTINCT ServiceDate FROM dbo.Trips
        WHERE TripStatus='Scheduled' ORDER BY ServiceDate
    """))

@bp.get("/api/trips")
def trips():
    origin, dest = route_ids(request.args)
    day = parse_date(request.args.get("date"))
    rows = query("""
        SELECT R.TripID,R.TrainNumber,R.ServiceDate,R.ServiceType,R.StopCount,
               CONVERT(CHAR(5),R.DepartureTime,108) DepartureTime,
               CONVERT(CHAR(5),R.ArrivalTime,108) ArrivalTime,
               R.DurationMinutes,R.StandardPrice,R.BusinessPrice,A.AvailableSeats
        FROM dbo.vw_TripRoutes R
        CROSS APPLY (
            SELECT COUNT(*) AvailableSeats FROM dbo.Seats S
            WHERE S.TrainID=R.TrainID AND NOT EXISTS (
                SELECT 1 FROM dbo.vw_ActiveTicketRanges V
                WHERE V.TripID=R.TripID AND V.SeatID=S.SeatID
                  AND V.StartOrder<R.EndOrder AND V.EndOrder>R.StartOrder
            )
        ) A
        WHERE R.ServiceDate=? AND R.OriginStationID=? AND R.DestinationStationID=?
        ORDER BY R.DepartureTime,R.TripID
    """, day, origin, dest)
    return jsonify(Trips=rows)

@bp.get("/api/trips/<int:trip_id>/stops")
def stops(trip_id):
    tid = positive_int(trip_id, "trip_id")
    header = query("SELECT TripID,TrainNumber,ServiceType FROM dbo.Trips WHERE TripID=?", tid)
    if not header:
        raise ApiError("班次不存在", 404, "TRIP_NOT_FOUND")
    rows = query("""
        SELECT StopOrder,StationID,StationName,
               CONVERT(CHAR(5),ArrivalTime,108) ArrivalTime,
               CONVERT(CHAR(5),DepartureTime,108) DepartureTime
        FROM dbo.vw_TripTimetable WHERE TripID=? ORDER BY StopOrder
    """, tid)
    return jsonify(**header[0], Stops=rows)

@bp.get("/api/trips/<int:trip_id>/seats")
def seats(trip_id):
    tid = positive_int(trip_id, "trip_id")
    origin, dest = route_ids(request.args)
    found = query("""
        SELECT TrainID,StartOrder,EndOrder,StandardPrice,BusinessPrice
        FROM dbo.vw_TripRoutes WHERE TripID=? AND OriginStationID=? AND DestinationStationID=?
    """, tid, origin, dest)
    if not found:
        raise ApiError("查無可售票的班次區間", 404, "ROUTE_NOT_FOUND")
    r = found[0]
    rows = query("""
        SELECT S.SeatID,S.CarNumber,S.SeatNumber,S.SeatClass,
               CAST(CASE WHEN EXISTS (
                   SELECT 1 FROM dbo.vw_ActiveTicketRanges V
                   WHERE V.TripID=? AND V.SeatID=S.SeatID
                     AND V.StartOrder<? AND V.EndOrder>?
               ) THEN 0 ELSE 1 END AS BIT) Available
        FROM dbo.Seats S WHERE S.TrainID=?
        ORDER BY S.CarNumber,LEN(S.SeatNumber),S.SeatNumber
    """, tid, r["EndOrder"], r["StartOrder"], r["TrainID"])
    for seat in rows:
        seat["Available"] = bool(seat["Available"])
    return legacy({
        "TripID": tid, "OriginStationID": origin, "DestinationStationID": dest,
        "TotalAvailable": sum(seat["Available"] for seat in rows),
        "StandardPrice": r["StandardPrice"], "BusinessPrice": r["BusinessPrice"], "Seats": rows,
    })
