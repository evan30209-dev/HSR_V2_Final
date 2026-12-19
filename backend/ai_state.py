"""Thread-safe process-local AI switch and daily quota, shared by health/admin/chat."""
from datetime import datetime, timezone, timedelta
from threading import Lock
from flask import current_app
from helpers import ApiError

TAIPEI = timezone(timedelta(hours=8))

class AIState:
    def __init__(self, limit, enabled=False):
        if type(limit) is not int or limit <= 0:
            raise ValueError("LLM_DAILY_LIMIT must be a positive integer.")
        self._limit = limit
        self._enabled = bool(enabled)
        self._date = datetime.now(TAIPEI).date()
        self._used = 0
        self._lock = Lock()

    def _rollover(self):
        today = datetime.now(TAIPEI).date()
        if today != self._date:
            self._date = today
            self._used = 0

    def _snapshot(self):
        return {"LLMEnabled": self._enabled, "DailyLLMUsage": self._used,
                "DailyLLMLimit": self._limit}

    def status(self):
        with self._lock:
            self._rollover()
            return self._snapshot()

    def set_enabled(self, enabled):
        if type(enabled) is not bool:
            raise ApiError("enabled 必須是 true 或 false")
        with self._lock:
            self._rollover()
            self._enabled = enabled
            return self._snapshot()

    def reserve_call(self):
        """Phase 9: invoke immediately before each external LLM request.
        Atomic check+increment avoids exceeding the limit with concurrent threads.
        A failed external call still consumes one attempt.
        """
        with self._lock:
            self._rollover()
            if not self._enabled:
                raise ApiError("AI 助理目前暫停服務，請直接使用班次查詢功能", 503, "LLM_DISABLED")
            if self._used >= self._limit:
                raise ApiError("今日 AI 查詢次數已達上限，請直接使用上方班次查詢功能", 429, "LLM_QUOTA_EXCEEDED")
            self._used += 1
            return self._snapshot()

def ai_state():
    return current_app.extensions["hsr_ai_state"]

def ai_status():
    return ai_state().status()
