"""Optional targeted live check after first five tests passed.
Makes exactly one Gemini attempt if the helper reaches chat. No orders are created.
Does NOT replace the original full test's four-call assertion.
"""
import sys
from test_api import call, legacy

def run():
    try:
        before = call("GET", "/api/health")
        assert before["LLMEnabled"] is True, "AI must be enabled"
        assert before["DailyLLMUsage"] < before["DailyLLMLimit"], "Daily limit reached"
        assert call("GET", "/api/ai/recommend", expected=404)["code"] == "HTTP_404"
        print("08 PASS - old route absent")
        result = legacy(call("POST", "/api/ai/chat", {
            "message": "2027-01-01 台北到台中，我想搭最早出發的班次"
        }))
        assert result["Status"] == "no_service"
        assert result["Recommendation"] is None and result["Candidates"] == []
        print("06 PASS - out-of-schedule date")
        assert call("GET", "/api/health")["DailyLLMUsage"] == before["DailyLLMUsage"] + 1
        print("07 PASS - single-call quota increment")
        print("All 3 targeted checks PASS (not a full 8/8 run).")
        return 0
    except Exception as exc:
        print(f"FAIL: {type(exc).__name__}: {exc}")
        return 1

if __name__ == "__main__":
    sys.exit(run())
