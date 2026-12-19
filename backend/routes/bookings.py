"""Member's own bookings, atomic 1–4 seat booking, and partial cancellations."""
import json
from flask import Blueprint, g, jsonify
from auth_utils import login_required
from db import query, query_sets
from helpers import ApiError, json_body, route_ids, text_field, positive_int, legacy

bp = Blueprint("bookings", __name__)

def attach_tickets(summary, details):
    """Shared with the future admin listing. Preserve old ticket fields + V2 Status."""
    grouped = {}
    for row in details:
        row["Status"] = row["TicketStatus"]
        row["SeatLabel"] = row["SeatNumber"]
        grouped.setdefault(row["BookingID"], []).append(row)
    for order in summary:
        order["Status"] = order["BookingStatus"]
        order["Tickets"] = grouped.get(order["BookingID"], [])
    return summary

@bp.get("/api/bookings")
@login_required
def bookings():
    uid = g.user["UserID"]
    summary = query("""
        SELECT BookingID,BookingDate,BookingStatus,TotalTickets,ActiveTickets,CompletedTickets,
               CancelledTickets,NoShowTickets,OriginalAmount,ConfirmedTicketAmount,EffectiveAmount
        FROM dbo.vw_BookingSummary WHERE UserID=? ORDER BY BookingDate DESC,BookingID DESC
    """, uid)
    details = query("""
        SELECT BookingID,TicketID,PassengerName,TripID,TrainNumber,ServiceDate,ServiceType,
               OriginStationID,OriginStation,DestinationStationID,DestinationStation,
               DepartureTime,ArrivalTime,SeatID,CarNumber,SeatNumber,SeatClass,Price,TicketStatus
        FROM dbo.vw_TicketDetails WHERE UserID=? ORDER BY BookingID,TicketID
    """, uid)
    return legacy(attach_tickets(summary, details))

@bp.post("/api/bookings")
@login_required
def create_booking():
    p = json_body()
    trip_id = positive_int(p.get("trip_id"), "trip_id")
    origin, dest = route_ids(p, body=True)
    seats = p.get("seats")
    if not isinstance(seats, list) or not 1 <= len(seats) <= 4:
        raise ApiError("每筆訂單限 1 至 4 張車票")
    seen = set()
    clean = []
    for seat in seats:
        if not isinstance(seat, dict):
            raise ApiError("座位資料必須為物件")
        seat_id = positive_int(seat.get("seat_id"), "seat_id")
        name = text_field(seat, "passenger_name", 50)
        if seat_id in seen:
            raise ApiError("同一訂單不得選擇重複座位")
        seen.add(seat_id)
        clean.append({"seat_id": seat_id, "passenger_name": name})
    # Price and user identity are never accepted from the caller.
    sets = query_sets("""
        EXEC dbo.usp_CreateBooking @UserID=?,@TripID=?,@OriginStationID=?,
            @DestinationStationID=?,@SeatsJson=?
    """, g.user["UserID"], trip_id, origin, dest, json.dumps(clean, ensure_ascii=False))
    if len(sets) != 2 or len(sets[0]) != 1 or len(sets[1]) != len(clean):
        raise ApiError("未取得完整訂票結果，請先查詢本人訂單再重試", 500, "NO_RESULT")
    result = sets[0][0]
    result["Tickets"] = sets[1]
    return jsonify(result), 201

@bp.post("/api/bookings/<int:booking_id>/cancel")
@login_required
def cancel_booking(booking_id):
    bid = positive_int(booking_id, "booking_id")
    rows = query("EXEC dbo.usp_CancelBooking @UserID=?,@BookingID=?", g.user["UserID"], bid)
    if not rows:
        raise ApiError("未取得取消結果，請查詢本人訂單", 500, "NO_RESULT")
    return legacy(rows[0])

@bp.post("/api/tickets/<int:ticket_id>/cancel")
@login_required
def cancel_ticket(ticket_id):
    tid = positive_int(ticket_id, "ticket_id")
    rows = query("EXEC dbo.usp_CancelTicket @TicketID=?,@UserID=?", tid, g.user["UserID"])
    if not rows:
        raise ApiError("未取得退票結果，請查詢本人訂單", 500, "NO_RESULT")
    return jsonify(rows[0])
