"""Phase 8 integration tests against localhost Waitress.
Requires phase 7 PASS and seeded demo accounts. No Gemini calls.
Creates only uniquely marked demo orders; terminal history/audit is retained.
"""
from decimal import Decimal
import sys
import uuid
from test_api import call, legacy, login, history, seat_map, find_seat

TAG = "ADMIN8-" + uuid.uuid4().hex[:12]
passed_tests = []
STATES = {"Confirmed", "Completed", "Cancelled", "NoShow"}

def passed(name):
    passed_tests.append(name)
    print(f"{len(passed_tests):02d} PASS - {name}")

def order_list(token, query=""):
    return call("GET", "/api/admin/bookings" + query, token=token)["Bookings"]

def dashboard(token):
    return call("GET", "/api/admin/dashboard", token=token)

def demo_payload(trip, seats, suffix):
    return {"trip_id": trip, "origin_station_id": 2, "destination_station_id": 7,
            "seats": [{"seat_id": sid, "passenger_name": f"{TAG}-{suffix}-{n+1}"}
                      for n, sid in enumerate(seats)]}

def update(token, bid, state, expected=200):
    return call("PATCH", f"/api/admin/bookings/{bid}/status", {"status": state}, token, expected)

def has_audit(token, bid, new_status):
    return any(row["BookingID"] == bid and row["EventType"] == "StatusChanged"
               and row["OldStatus"] == "Confirmed" and row["NewStatus"] == new_status
               for row in dashboard(token)["RecentAuditLogs"])

def my_order(token, bid):
    return next(item for item in history(token) if item["BookingID"] == bid)

def run():
    user = admin = None
    original_toggle = None
    ok = False
    cleanup_ok = True
    try:
        paths = [
            ("GET", "/api/admin/dashboard", None),
            ("GET", "/api/admin/bookings", None),
            ("PATCH", "/api/admin/bookings/1/status", {"status": "Cancelled"}),
            ("PATCH", "/api/admin/ai-toggle", {"enabled": False}),
        ]
        # Authentication checks occur before any potential database mutation.
        for method, path, body in paths:
            assert call(method, path, body, expected=401)["code"] == "UNAUTHORIZED"
        passed("All 4 admin endpoints reject unauthenticated clients")

        user_login = login("test@example.com")
        admin_login = login("admin@example.com", "Admin1234!")
        user, admin = user_login["Token"], admin_login["Token"]
        assert user_login["User"]["Role"] == "User" and admin_login["User"]["Role"] == "Admin"
        for method, path, body in paths:
            assert call(method, path, body, user, 403)["code"] == "FORBIDDEN"
        passed("Ordinary member receives 403 on every admin endpoint")

        dash = dashboard(admin)
        assert set(dash) == {"KPI", "PopularRoutes", "ServiceTypeStats", "TopMembers", "RecentAuditLogs", "AIStatus"}
        k = dash["KPI"]
        total = k["TotalBookings"]
        assert total >= 20
        assert sum(k[key] for key in ("ConfirmedBookings","CompletedBookings","CancelledBookings","NoShowBookings")) == total
        assert abs(k["CancelRatePercent"] - 100*k["CancelledBookings"]/total) <= 0.01
        assert isinstance(k["TotalActiveRevenue"], str)
        passed("Dashboard KPI: four-state counts, cancel rate and currency")

        expected_sales = k["TotalTicketsSold"]
        expected_revenue = Decimal(k["TotalActiveRevenue"])
        for rows in (dash["PopularRoutes"], dash["ServiceTypeStats"]):
            assert sum(r["TicketCount"] for r in rows) == expected_sales
            assert sum(Decimal(r["Revenue"]) for r in rows) == expected_revenue
        assert {r["ServiceType"] for r in dash["ServiceTypeStats"]} == {"直達","半直達","站站停"}
        assert len(dash["TopMembers"]) >= 2 and all(Decimal(r["TotalSpent"]) > 500 for r in dash["TopMembers"])
        ids = [r["AuditID"] for r in dash["RecentAuditLogs"]]
        assert ids == sorted(ids, reverse=True) and len(ids) <= 10
        passed("Popular routes, service types, HAVING and recent audit")

        orders = order_list(admin)
        ids = [o["BookingID"] for o in orders]
        assert len(orders) == total and ids == sorted(set(ids), reverse=True)
        assert any(o["Email"] != "test@example.com" for o in orders)
        assert all(o["BookingStatus"] in STATES and o["Status"] == o["BookingStatus"]
                   and o["TotalAmount"] == o["OriginalAmount"]
                   and len(o["Tickets"]) == o["TotalTickets"]
                   and all(t["Status"] == t["TicketStatus"] for t in o["Tickets"]) for o in orders)
        passed("Admin all-order listing, complete nested tickets and descending IDs")

        # Choose an actual order rather than depending on a static identity value.
        sample = next(o for o in orders if o["Tickets"] and o["TrainNumber"] and o["ServiceDate"])
        from urllib.parse import urlencode
        params = {"status": sample["BookingStatus"], "train_number": sample["TrainNumber"],
                  "service_date": sample["ServiceDate"], "email": sample["Email"]}
        filtered = order_list(admin, "?" + urlencode(params))
        assert sample["BookingID"] in [o["BookingID"] for o in filtered]
        assert all(o["BookingStatus"] == params["status"] and params["email"].lower() in o["Email"].lower()
                   and any(t["TrainNumber"] == params["train_number"] and t["ServiceDate"] == params["service_date"]
                           for t in o["Tickets"]) and len(o["Tickets"]) == o["TotalTickets"] for o in filtered)
        assert call("GET", "/api/admin/bookings?status=Invalid", token=admin, expected=400)["code"] == "BAD_REQUEST"
        assert call("GET", "/api/admin/bookings?service_date=bad", token=admin, expected=400)["code"] == "BAD_REQUEST"
        passed("Admin filters by status, train, date and email; invalid filters rejected")

        direct = next(r for r in call("GET", "/api/trips?date=2026-12-30&origin_id=2&destination_id=7")["Trips"]
                      if r["TrainNumber"] == "0105")
        tid = direct["TripID"]
        free = [s["SeatID"] for s in seat_map(tid)["Seats"] if s["Available"] and s["SeatClass"] == "標準車廂"]
        assert len(free) >= 2
        a, b = free[:2]

        # Completed after partial cancellation preserves the cancelled ticket.
        created = call("POST", "/api/bookings", demo_payload(tid, [a,b], "completed"), user, 201)
        bid = created["BookingID"]
        first_ticket = created["Tickets"][0]["TicketID"]
        call("POST", f"/api/tickets/{first_ticket}/cancel", {}, user)
        transition = update(admin, bid, "Completed")
        assert transition["BookingID"] == bid and transition["OldStatus"] == "Confirmed" and transition["NewStatus"] == "Completed"
        current = my_order(user, bid)
        assert current["BookingStatus"] == "Completed"
        assert {t["Status"] for t in current["Tickets"]} == {"Cancelled", "Completed"}
        assert has_audit(admin, bid, "Completed")
        passed("Admin completes booking, preserves partial cancellation, Trigger audit")

        assert update(admin, bid, "Cancelled", 400)["code"] == "INVALID_STATUS_TRANSITION"
        assert update(admin, bid, "Confirmed", 400)["code"] == "INVALID_STATUS_TRANSITION"
        assert my_order(user, bid)["BookingStatus"] == "Completed"
        assert has_audit(admin, bid, "Completed")
        passed("Final state cannot be changed back or to another final state")

        noshow = call("POST", "/api/bookings", demo_payload(tid, [a], "noshow"), user, 201)
        bid2 = noshow["BookingID"]
        assert update(admin, bid2, "NoShow")["NewStatus"] == "NoShow"
        assert my_order(user,bid2)["Tickets"][0]["Status"] == "NoShow"
        assert has_audit(admin, bid2, "NoShow")
        passed("NoShow state, synchronized ticket, audit")

        cancelled = call("POST", "/api/bookings", demo_payload(tid, [a,b], "cancelled"), user, 201)
        bid3 = cancelled["BookingID"]
        assert update(admin, bid3, "Cancelled")["NewStatus"] == "Cancelled"
        current = my_order(user, bid3)
        assert current["BookingStatus"] == "Cancelled" and all(t["Status"] == "Cancelled" for t in current["Tickets"])
        assert find_seat(tid,a)["Available"] and find_seat(tid,b)["Available"] and has_audit(admin,bid3,"Cancelled")
        passed("Admin cancels entire order and releases both seats")

        original_toggle = dashboard(admin)["AIStatus"]["LLMEnabled"]
        before = dashboard(admin)["AIStatus"]["DailyLLMUsage"]
        for enabled in (False, True, False):
            result = call("PATCH", "/api/admin/ai-toggle", {"enabled": enabled}, admin)
            assert result["LLMEnabled"] is enabled and result["DailyLLMUsage"] == before
            assert call("GET","/api/health")["LLMEnabled"] is enabled
            assert dashboard(admin)["AIStatus"]["LLMEnabled"] is enabled
        assert call("PATCH", "/api/admin/ai-toggle", {"enabled":"true"}, admin, 400)["code"] == "BAD_REQUEST"
        passed("Thread-safe AI switch is consistent in admin and health; invalid body rejected")
        ok = True
    except Exception as exc:
        print(f"FAIL after {len(passed_tests)} checks: {type(exc).__name__}: {exc}")
    finally:
        # Restore the switch; only cancel orders marked with this test run's ID.
        if admin is not None and original_toggle is not None:
            try:
                call("PATCH", "/api/admin/ai-toggle", {"enabled": original_toggle}, admin)
            except Exception:
                cleanup_ok = False
                print("WARNING: restore the previous AI switch manually.")
        if user is not None:
            try:
                for o in history(user):
                    if o["BookingStatus"] == "Confirmed" and any(
                        t.get("PassengerName","").startswith(TAG) for t in o["Tickets"]
                    ):
                        legacy(call("POST",f"/api/bookings/{o['BookingID']}/cancel",{},user))
                assert not any(o["BookingStatus"]=="Confirmed" and any(
                    t.get("PassengerName","").startswith(TAG) for t in o["Tickets"])
                    for o in history(user))
            except Exception:
                cleanup_ok = False
                print("WARNING: check active orders with passenger name starting", TAG)
        if ok and cleanup_ok:
            passed("No active test orders; AI switch restored")
        print(f"SUMMARY: {len(passed_tests)}/12 PASS")
        print("Completed, NoShow, Cancelled demo history is retained.")
    return 0 if ok and cleanup_ok and len(passed_tests)==12 else 1

if __name__ == "__main__":
    sys.exit(run())
