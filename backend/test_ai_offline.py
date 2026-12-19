"""Pure offline tests; no external Gemini calls, no SQL changes."""
from datetime import date
from unittest.mock import patch, Mock
import json
from gemini_service import chat, ROUTE_SQL, ChatError, ask_gemini, DEFAULT_MODEL

def self_test():
    """離線測試：不呼叫 Gemini、不連 SQL Server、不需要 Flask。"""
    rows = [
        {"TripID": 1, "TrainNumber": "0105", "ServiceDate": "2026-12-30",
         "OriginStationID": 2, "DestinationStationID": 7, "OriginStation": "台北",
         "DestinationStation": "台中", "DepartureTime": "2026-12-30T08:17:00",
         "ArrivalTime": "2026-12-30T09:30:00", "TravelMinutes": 47,
         "StandardPrice": "700.00", "BusinessPrice": "750.00", "AvailableStandardSeats": 548},
        {"TripID": 2, "TrainNumber": "0809", "ServiceDate": "2026-12-30",
         "OriginStationID": 2, "DestinationStationID": 7, "OriginStation": "台北",
         "DestinationStation": "台中", "DepartureTime": "2026-12-30T10:47:00",
         "ArrivalTime": "2026-12-30T12:00:00", "TravelMinutes": 73,
         "StandardPrice": "500.00", "BusinessPrice": "750.00", "AvailableStandardSeats": 550},
    ]
    calls = []
    def fake_query(sql, *params):
        calls.append((sql, params))
        if sql == ROUTE_SQL:
            assert params == (date(2026, 12, 30), "台北", "台中")
            return rows
        if "MIN(ServiceDate)" in sql:
            assert params == ("台北", "台中")
            return [{"Day": "2026-12-30"}]
        if "dbo.Trips" in sql:
            return [{"ServiceDate": "2026-12-30"}]
        if "dbo.Stations" in sql:
            return [{"StationName": "台北"}, {"StationName": "台中"}]
        raise AssertionError(sql)

    def check(**overrides):
        parsed = {"action": "search", "origin": "台北", "destination": "台中",
                  "date": "2026-12-30", "preference": "earliest", **overrides}
        calls.clear()
        return chat("模擬輸入", fake_query, lambda *_: (parsed, "MOCK_TEST_ONLY"))

    r = check()
    assert r["Recommendation"]["TrainNumber"] == "0105" and r["Status"] == "recommended"
    print("01 PASS: earliest/grounded response")
    assert check(preference="latest")["Recommendation"]["TrainNumber"] == "0809"
    assert check(preference="most_seats")["Recommendation"]["TripID"] == 2
    assert check(preference="cheapest")["Recommendation"]["TripID"] == 2
    assert check(preference="fastest")["Recommendation"]["TripID"] == 1
    print("02 PASS: other four ranking intents")
    assert check(date="")["ServiceDate"] == "2026-12-30"
    print("03 PASS: unspecified date selects earliest simulation date")
    assert check(date="2099-01-01")["Status"] == "no_service"
    assert all(sql != ROUTE_SQL for sql, _ in calls)
    print("04 PASS: non-existent date not invented")
    assert check(origin="不存在的車站")["Status"] == "clarify"
    assert all(sql != ROUTE_SQL for sql, _ in calls)
    print("05 PASS: invalid station rejected")
    assert check(origin="台中")["Status"] == "clarify"
    print("06 PASS: same station rejected")
    assert check(action="unsupported")["Recommendation"] is None
    assert all(sql != ROUTE_SQL for sql, _ in calls)
    print("07 PASS: unsupported action cannot write bookings")
    try:
        check(preference="DROP TABLE Bookings")
    except ChatError as exc:
        assert exc.code == "LLM_BAD_RESPONSE"
    else:
        raise AssertionError("invalid model output accepted")
    print("08 PASS: invalid model output rejected")
    rows[0]["AvailableStandardSeats"] = rows[1]["AvailableStandardSeats"] = 0
    assert check()["Status"] == "no_service"
    print("09 PASS: sold-out trips are not recommended")

    def reserve():
        raise AssertionError("must not reserve without a key")
    try:
        ask_gemini("test", [], [], key="", model=DEFAULT_MODEL, reserve=reserve)
    except ChatError as exc:
        assert exc.code == "LLM_NOT_CONFIGURED"
    else:
        raise AssertionError("missing key accepted")
    print("10 PASS: missing key consumes no quota")
    counter = []
    def quota():
        counter.append("attempt")
    payload = {"candidates": [{"finishReason":"STOP", "content":{"parts":[{"text":json.dumps({
        "action":"search","origin":"台北","destination":"台中","date":"2026-12-30","preference":"fastest"
    })}]}}]}
    with patch("gemini_service.urlopen") as call:
        call.return_value.__enter__.return_value.read.return_value = json.dumps(payload).encode()
        parsed, model = ask_gemini("台北到台中", ["台北","台中"], ["2026-12-30"],
                                  key="mock-not-real", model=DEFAULT_MODEL, reserve=quota)
        assert parsed["preference"] == "fastest" and model == DEFAULT_MODEL
        assert counter == ["attempt"] and call.call_count == 1
        req = call.call_args.args[0]
        assert req.get_header("X-goog-api-key") == "mock-not-real"
        assert "mock-not-real" not in req.full_url and b"mock-not-real" not in req.data
    print("11 PASS: one reserved call, JSON output, key only in header")
    with patch("gemini_service.urlopen") as call:
        def blocked():
            raise RuntimeError("quota exceeded")
        try:
            ask_gemini("test", [], [], key="mock-not-real", model=DEFAULT_MODEL, reserve=blocked)
        except RuntimeError:
            assert call.call_count == 0
        else:
            raise AssertionError("quota gate bypassed")
    print("12 PASS: quota gate prevents external calls")
    print("SUMMARY: 12/12 PASS (offline only)")

if __name__ == "__main__":
    self_test()
