"""Stage 7 live integration test. Run while Waitress is running.
Only creates marked demo orders and cancels them; cancelled history/audit is retained.
No administrative status mutation or Gemini external calls in stage 7.
"""
import json
import sys
import uuid
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

BASE = "http://127.0.0.1:5000"
TAG = "API7-" + uuid.uuid4().hex[:12]
checks = []

def call(method, path, payload=None, token=None, expected=200):
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urlopen(req, timeout=45) as r:
            status, value = r.status, json.loads(r.read())
    except HTTPError as e:
        status, value = e.code, json.loads(e.read())
    if status != expected:
        raise AssertionError(f"{method} {path}: expected HTTP {expected}, got {status}, code={value.get('code')}")
    return value

def legacy(value):
    assert value["ok"] is True and "data" in value, "Legacy success envelope is missing"
    return value["data"]

def passed(name):
    checks.append(name)
    print(f"{len(checks):02d} PASS - {name}")

def login(email, password="Demo1234!"):
    return call("POST", "/api/login", {"email": email, "password": password})

def history(token):
    return legacy(call("GET", "/api/bookings", token=token))

def seat_map(trip_id):
    return legacy(call("GET", f"/api/trips/{trip_id}/seats?origin_id=2&destination_id=7"))

def payload(trip_id, ids, suffix=""):
    return {"trip_id": trip_id, "origin_station_id": 2, "destination_station_id": 7,
            "seats": [{"seat_id": sid, "passenger_name": f"{TAG}-{suffix}-{i+1}"}
                      for i, sid in enumerate(ids)]}

def find_seat(trip_id, seat_id):
    return next(s for s in seat_map(trip_id)["Seats"] if s["SeatID"] == seat_id)

def run():
    token = None
    cleanup_ok = True
    success = False
    try:
        h = call("GET", "/api/health")
        assert h["Status"] == "ok" and h["Database"] == "HSR_Booking_V2"
        assert (h["StationCount"], h["TripCount"], h["SeatCount"]) == (12, 248, 3540)
        passed("Health + V2 database counts")

        stations = legacy(call("GET", "/api/stations"))
        days = legacy(call("GET", "/api/dates"))
        assert len(stations) == 12 and len(days) == 31
        assert days[0]["ServiceDate"] == "2026-12-01" and days[-1]["ServiceDate"] == "2026-12-31"
        passed("Stations + 31 December dates")

        routes = call("GET", "/api/trips?date=2026-12-30&origin_id=2&destination_id=7")["Trips"]
        assert len(routes) == 4 and {r["ServiceType"] for r in routes} == {"直達", "半直達", "站站停"}
        direct = next(r for r in routes if r["TrainNumber"] == "0105")
        assert direct["StopCount"] == 5 and direct["DurationMinutes"] == 47
        assert direct["StandardPrice"] == "700.00" and direct["BusinessPrice"] == "1250.00"
        trip_id = direct["TripID"]
        miaoli = call("GET", "/api/trips?date=2026-12-30&origin_id=2&destination_id=6")["Trips"]
        assert [r["TrainNumber"] for r in miaoli] == ["0809"]
        passed("Multi-service search, price, and non-stopping station filter")

        stops = call("GET", f"/api/trips/{trip_id}/stops")
        assert stops["TrainNumber"] == "0105"
        assert [s["StationID"] for s in stops["Stops"]] == [1, 2, 3, 7, 12]
        assert stops["Stops"][0]["ArrivalTime"] is None and stops["Stops"][-1]["DepartureTime"] is None
        passed("Stop timetable, first/last null times")

        smap = seat_map(trip_id)
        assert len(smap["Seats"]) == 590
        assert sum(s["Available"] for s in smap["Seats"]) == smap["TotalAvailable"] == direct["AvailableSeats"]
        assert len([s for s in smap["Seats"] if s["CarNumber"] == 6]) == 40
        assert all(not s["SeatNumber"].endswith("B") for s in smap["Seats"] if s["CarNumber"] == 6)
        free = [s["SeatID"] for s in smap["Seats"] if s["Available"] and s["SeatClass"] == "標準車廂"]
        assert len(free) >= 3
        a, b, c = free[:3]
        passed("Seat map: 590 seats, business cabin 40, availability count")

        auth = login("test@example.com")
        token = auth["Token"]
        token2 = login("demo2@example.com")["Token"]
        admin = login("admin@example.com", "Admin1234!")
        assert auth["ExpiresIn"] == 86400 and auth["User"]["Role"] == "User" and admin["User"]["Role"] == "Admin"
        err = call("POST", "/api/login", {"email": "test@example.com", "password": "not-the-demo-password"}, expected=401)
        assert err["code"] == "INVALID_LOGIN"
        passed("Member/Admin login, 24-hour JWT, invalid password")

        assert call("GET", "/api/bookings", expected=401)["code"] == "UNAUTHORIZED"
        assert call("GET", "/api/bookings", token="invalid-token", expected=401)["code"] == "UNAUTHORIZED"
        before = history(token)
        other_before = history(token2)
        passed("Unauthorized requests and authenticated own-order listing")

        error = call("POST", "/api/register", {"name": "duplicate", "email": "test@example.com",
                     "password": "Demo1234!", "role": "Admin"}, expected=409)
        assert error["code"] == "EMAIL_EXISTS"
        passed("Duplicate registration rejected")

        bad = payload(trip_id, [c], "unserved")
        bad["destination_station_id"] = 6
        assert call("POST", "/api/bookings", bad, token, 400)["code"] == "SQL_51002"
        duplicate = payload(trip_id, [a,a], "dup")
        assert call("POST", "/api/bookings", duplicate, token, 400)["code"] == "BAD_REQUEST"
        passed("Invalid stop and duplicate seat rejected")

        p = payload(trip_id, [a, b], "pair")
        # Deliberate untrusted price to verify the API strips it.
        p["seats"][0]["price"] = 1
        order = call("POST", "/api/bookings", p, token, 201)
        bid = order["BookingID"]
        assert order["Status"] == "Confirmed" and order["TicketCount"] == 2
        assert order["TotalAmount"] == "1400.00" and len(order["Tickets"]) == 2
        t1, t2 = order["Tickets"]
        assert t1["SeatID"] == a and t2["SeatID"] == b and t1["Price"] == t2["Price"] == "700.00"
        assert not find_seat(trip_id, a)["Available"] and not find_seat(trip_id, b)["Available"]
        assert len(history(token)) == len(before) + 1
        passed("Atomic two-seat booking with SQL-computed fare")

        conflict = call("POST", "/api/bookings", payload(trip_id, [c, a], "conflict"), token2, 409)
        assert conflict["code"] == "SQL_51007" and conflict["ConflictSeatID"] == a
        assert len(history(token2)) == len(other_before) and find_seat(trip_id, c)["Available"]
        passed("Mixed free/occupied request rolled back entirely")

        assert call("POST", f"/api/tickets/{t1['TicketID']}/cancel", {}, token2, 404)["code"] == "SQL_51008"
        assert call("POST", f"/api/bookings/{bid}/cancel", {}, token2, 404)["code"] == "SQL_51008"
        assert all(o["BookingID"] != bid for o in history(token2))
        passed("Other member cannot read or cancel owner's booking")

        first = call("POST", f"/api/tickets/{t1['TicketID']}/cancel", {}, token)
        assert first["TicketStatus"] == "Cancelled" and first["BookingStatus"] == "Confirmed"
        assert first["RemainingActiveTickets"] == 1 and first["ConfirmedTicketAmount"] == "700.00"
        assert find_seat(trip_id, a)["Available"] and not find_seat(trip_id, b)["Available"]
        current = next(o for o in history(token) if o["BookingID"] == bid)
        assert current["BookingStatus"] == "Confirmed"
        assert {t["Status"] for t in current["Tickets"]} == {"Confirmed","Cancelled"}
        passed("Partial cancellation releases only the cancelled seat")

        last = call("POST", f"/api/tickets/{t2['TicketID']}/cancel", {}, token)
        assert last["BookingStatus"] == "Cancelled" and last["RemainingActiveTickets"] == 0
        assert last["ConfirmedTicketAmount"] == "0.00" and find_seat(trip_id, b)["Available"]
        passed("Last ticket cancellation closes booking")

        second = call("POST", "/api/bookings", payload(trip_id, [a], "whole"), token, 201)
        cancelled = legacy(call("POST", f"/api/bookings/{second['BookingID']}/cancel", {}, token))
        assert cancelled["BookingStatus"] == "Cancelled" and cancelled["CancelledTickets"] == 1
        assert find_seat(trip_id, a)["Available"]
        passed("Whole booking cancellation and seat release")

        assert call("GET", "/api/ai/recommend", expected=404)["code"] == "HTTP_404"
        passed("Retired 1-NN route not registered")
        success = True

    except (AssertionError, KeyError, ValueError, URLError, TimeoutError) as e:
        print(f"FAIL after {len(checks)} tests: {e}")
    finally:
        # Only cancel orders created with this unique run marker, never seed or other orders.
        if token:
            try:
                for order in history(token):
                    if order["BookingStatus"] == "Confirmed" and any(
                            t.get("PassengerName", "").startswith(TAG) for t in order["Tickets"]):
                        legacy(call("POST", f"/api/bookings/{order['BookingID']}/cancel", {}, token))
            except Exception as e:
                print("WARNING: cleanup failed; check bookings with passenger name starting", TAG)
                cleanup_ok = False
        print(f"SUMMARY: {len(checks)}/16 PASS; active demo order cleanup:", "OK" if cleanup_ok else "FAILED")
        print("Cancelled test history remains in the database by design.")

    return 0 if success and cleanup_ok and len(checks) == 16 else 1

if __name__ == "__main__":
    sys.exit(run())
