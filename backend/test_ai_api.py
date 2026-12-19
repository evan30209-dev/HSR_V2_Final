"""Live V2 local integration test. Makes up to four real Gemini requests."""
from decimal import Decimal
import sys
from test_api import call, login, legacy

def run():
    admin = None
    original = None
    total = 0
    success = False
    def passed(name):
        nonlocal total
        total += 1
        print(f"{total:02d} PASS - {name}")
    def health():
        return call("GET", "/api/health")
    def toggle(enabled):
        return call("PATCH", "/api/admin/ai-toggle", {"enabled": enabled}, admin)
    def ask(message):
        return legacy(call("POST", "/api/ai/chat", {"message": message}))
    try:
        initial = health()
        assert initial["Database"] == "HSR_Booking_V2"
        original = initial["LLMEnabled"]
        admin = login("admin@example.com", "Admin1234!")["Token"]
        toggle(False)
        before = health()["DailyLLMUsage"]
        blocked = call("POST", "/api/ai/chat", {"message":"台北到台中"}, expected=503)
        assert blocked["code"] == "LLM_DISABLED" and health()["DailyLLMUsage"] == before
        passed("Disabled: 503 and zero external usage")
        toggle(True)
        h = health()
        assert h["DailyLLMLimit"]-h["DailyLLMUsage"] >= 4, "Need four remaining daily calls"
        starting = h["DailyLLMUsage"]
        assert call("POST", "/api/ai/chat", {"message":""}, expected=400)["code"] == "BAD_REQUEST"
        assert health()["DailyLLMUsage"] == starting
        passed("Input validation does not spend quota")

        fastest = ask("2026年12月30日台北到台中，我想搭車程時間最短的班次")
        assert fastest["Status"] == "recommended" and fastest["Intent"] == "fastest"
        best = fastest["Recommendation"]
        assert best["TrainNumber"] == "0105" and best["TravelMinutes"] == 47
        public = call("GET", "/api/trips?date=2026-12-30&origin_id=2&destination_id=7")["Trips"]
        truth = {r["TripID"]: r for r in public}
        for row in fastest["Candidates"]:
            match = truth[row["TripID"]]
            for field in ("TrainNumber","ServiceType","StopCount","StandardPrice","BusinessPrice"):
                assert row[field] == match[field]
            assert row["TravelMinutes"] == match["DurationMinutes"]
            assert row["DepartureTime"][11:16] == match["DepartureTime"]
            assert row["ArrivalTime"][11:16] == match["ArrivalTime"]
            assert row["AvailableStandardSeats"] > 0
        passed("Fastest direct train and SQL-grounded facts")

        cheapest = ask("2026-12-30 台北到台中，請推薦標準票價最便宜的班次")
        assert cheapest["Status"] == "recommended" and cheapest["Intent"] == "cheapest"
        assert cheapest["Recommendation"]["TrainNumber"] == "0809"
        assert Decimal(cheapest["Recommendation"]["StandardPrice"]) == min(
            Decimal(r["StandardPrice"]) for r in cheapest["Candidates"])
        passed("Cheapest train")

        miaoli = ask("2026-12-30 台北到苗栗，我想搭最早出發的班次")
        assert miaoli["Status"] == "recommended"
        assert [r["TrainNumber"] for r in miaoli["Candidates"]] == ["0809"]
        assert miaoli["Recommendation"]["DestinationStationID"] == 6
        passed("Non-stopping direct trains excluded")

        unavailable = ask("2027-01-01 台北到台中，我想搭最早出發的班次")
        assert unavailable["Status"] == "no_service" and unavailable["Recommendation"] is None
        assert unavailable["Candidates"] == []
        passed("Out-of-schedule date is not silently changed")

        assert health()["DailyLLMUsage"] == starting + 4
        passed("Exactly four counted external attempts")
        assert call("GET", "/api/ai/recommend", expected=404)["code"] == "HTTP_404"
        passed("Retired 1-NN route stays absent")
        success = True
    except Exception as exc:
        print(f"FAIL: {type(exc).__name__}: {exc}")
    finally:
        if admin is not None and original is not None:
            try:
                toggle(original)
            except Exception:
                success = False
                print("WARNING: Restore original AI switch manually.")
        print(f"SUMMARY: {total}/8 PASS")
    return 0 if success and total == 8 else 1

if __name__ == "__main__":
    sys.exit(run())
