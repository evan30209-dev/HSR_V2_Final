"""Admin-only dashboard, order filters, state transitions, and AI switch."""
from flask import Blueprint, g, jsonify, request
from ai_state import ai_state, ai_status
from auth_utils import admin_required
from db import query, query_sets
from helpers import ApiError, json_body, parse_date, positive_int
import re

bp = Blueprint("admin", __name__, url_prefix="/api/admin")
STATUSES = {"Confirmed", "Completed", "Cancelled", "NoShow"}
TERMINAL = STATUSES - {"Confirmed"}

@bp.get("/dashboard")
@admin_required
def dashboard():
    # A single batch reads the four analytics views and latest audit entries.
    # No password hash, token or secret is selected. The numbers are computed by SQL.
    sets = query_sets("""
        SELECT TotalBookings,ConfirmedBookings,CompletedBookings,CancelledBookings,NoShowBookings,
               CancelRatePercent,TotalActiveRevenue,TotalTicketsSold
        FROM dbo.vw_DashboardKPI;
        SELECT Origin,Destination,TicketCount,Revenue FROM dbo.vw_PopularRoutes
        ORDER BY TicketCount DESC,Origin,Destination;
        SELECT ServiceType,TicketCount,Revenue FROM dbo.vw_ServiceTypeStats
        ORDER BY TicketCount DESC,ServiceType;
        SELECT UserID,UserName,Email,BookingCount,TotalSpent FROM dbo.vw_TopMembers
        ORDER BY TotalSpent DESC,UserID;
        SELECT TOP(10) AuditID,BookingID,EventType,OldStatus,NewStatus,
                       CONVERT(CHAR(19),ChangedAt,120) ChangedAt
        FROM dbo.BookingAuditLog ORDER BY AuditID DESC;
    """)
    if len(sets) != 5 or len(sets[0]) != 1:
        raise ApiError("未取得完整營運統計", 500, "NO_RESULT")
    kpi = sets[0][0]
    # Currency stays as decimal strings; percent is numeric per V2 API contract.
    kpi["CancelRatePercent"] = float(kpi["CancelRatePercent"])
    return jsonify(KPI=kpi, PopularRoutes=sets[1], ServiceTypeStats=sets[2],
                   TopMembers=sets[3], RecentAuditLogs=sets[4], AIStatus=ai_status())

SUMMARY_FIELDS = (
    "BookingID", "UserID", "UserName", "Email", "BookingDate", "BookingStatus",
    "TotalTickets", "ActiveTickets", "CompletedTickets", "CancelledTickets", "NoShowTickets",
    "OriginalAmount", "ConfirmedTicketAmount", "EffectiveAmount",
)
TICKET_FIELDS = (
    "TicketID", "PassengerName", "TripID", "TrainNumber", "ServiceDate", "ServiceType",
    "OriginStationID", "OriginStation", "DestinationStationID", "DestinationStation",
    "DepartureTime", "ArrivalTime", "SeatID", "CarNumber", "SeatNumber", "SeatClass",
    "Price", "TicketStatus",
)
ROUTE_FIELDS = (
    "TripID", "TrainNumber", "ServiceDate", "ServiceType", "OriginStationID", "OriginStation",
    "DestinationStationID", "DestinationStation", "DepartureTime", "ArrivalTime",
)

@bp.get("/bookings")
@admin_required
def admin_bookings():
    args = request.args
    status = args.get("status", "").strip()
    number = args.get("train_number", "").strip()
    service_date = args.get("service_date", "").strip()
    email = args.get("email", "").strip()
    if status and status not in STATUSES:
        raise ApiError("status 必須是四種訂單狀態之一")
    if number and not re.fullmatch(r"[0-9]{1,10}", number):
        raise ApiError("train_number 必須是車次字串，例如 0105")
    if email and (len(email) > 100 or not email.isascii() or any(ord(c) < 32 for c in email)):
        raise ApiError("email 搜尋文字不合法")

    # Only fixed SQL parts are concatenated. Values remain bound through ?.
    # A ticket-level filter must match one ticket, but the result includes ALL tickets
    # of the matching order so partial-cancelled history is not lost.
    where = []
    params = []
    if status:
        where.append("B.BookingStatus=?")
        params.append(status)
    if email:
        # Literal substring search; % and _ are not treated as wildcards.
        where.append("CHARINDEX(LOWER(?),LOWER(B.Email))>0")
        params.append(email)
    trip_filter = []
    if number:
        trip_filter.append("F.TrainNumber=?")
        params.append(number)
    if service_date:
        trip_filter.append("F.ServiceDate=?")
        params.append(parse_date(service_date))
    if trip_filter:
        where.append("EXISTS (SELECT 1 FROM dbo.vw_TicketDetails F WHERE F.BookingID=B.BookingID AND "
                     + " AND ".join(trip_filter) + ")")

    sql = """
        SELECT B.BookingID,B.UserID,B.UserName,B.Email,B.BookingDate,B.BookingStatus,
               B.TotalTickets,B.ActiveTickets,B.CompletedTickets,B.CancelledTickets,B.NoShowTickets,
               B.OriginalAmount,B.ConfirmedTicketAmount,B.EffectiveAmount,
               D.TicketID,D.PassengerName,D.TripID,D.TrainNumber,D.ServiceDate,D.ServiceType,
               D.OriginStationID,D.OriginStation,D.DestinationStationID,D.DestinationStation,
               D.DepartureTime,D.ArrivalTime,D.SeatID,D.CarNumber,D.SeatNumber,D.SeatClass,
               D.Price,D.TicketStatus
        FROM dbo.vw_BookingSummary B
        LEFT JOIN dbo.vw_TicketDetails D ON D.BookingID=B.BookingID
    """
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY B.BookingID DESC,D.TicketID"
    rows = query(sql, *params)
    grouped = {}
    for row in rows:
        bid = row["BookingID"]
        if bid not in grouped:
            item = {field: row[field] for field in SUMMARY_FIELDS}
            item.update({field: row[field] for field in ROUTE_FIELDS})
            item["Status"] = row["BookingStatus"]
            # TotalAmount is original ticket face value; EffectiveAmount excludes
            # Cancelled/NoShow, ConfirmedTicketAmount includes only active tickets.
            item["TotalAmount"] = row["OriginalAmount"]
            item["Tickets"] = []
            grouped[bid] = item
        if row["TicketID"] is not None:
            ticket = {field: row[field] for field in TICKET_FIELDS}
            ticket["BookingID"] = bid
            ticket["Status"] = row["TicketStatus"]
            ticket["SeatLabel"] = row["SeatNumber"]
            grouped[bid]["Tickets"].append(ticket)

    return jsonify(Bookings=list(grouped.values()))

@bp.patch("/bookings/<int:booking_id>/status")
@admin_required
def update_booking_status(booking_id):
    bid = positive_int(booking_id, "booking_id")
    payload = json_body()
    target = payload.get("status")
    if not isinstance(target, str) or target not in TERMINAL:
        raise ApiError("status 只允許 Completed、Cancelled、NoShow", 400, "INVALID_STATUS_TRANSITION")
    # The SQL procedure verifies DB Admin role again, locks, updates active tickets,
    # updates the header, and lets the Trigger write the audit within one transaction.
    result = query("""
        EXEC dbo.usp_UpdateBookingStatus @UserID=?,@BookingID=?,@NewStatus=?
    """, g.user["UserID"], bid, target)
    if len(result) != 1:
        raise ApiError("未取得狀態更新結果，請先查詢訂單", 500, "NO_RESULT")
    return jsonify(result[0])

@bp.patch("/ai-toggle")
@admin_required
def ai_toggle():
    enabled = json_body().get("enabled")
    status = ai_state().set_enabled(enabled)
    return jsonify(**status, Message="Gemini AI 助理已開啟" if enabled else "Gemini AI 助理已暫停服務")
