"""V2 public AI chat; the model never runs SQL or performs bookings."""
from flask import Blueprint, current_app
from db import query
from helpers import ApiError, json_body, legacy, text_field
from ai_state import ai_state
from gemini_service import ask_gemini, chat, ChatError, model_name

bp = Blueprint("ai", __name__)

@bp.post("/api/ai/chat")
def ai_chat():
    state = ai_state()
    snapshot = state.status()
    if not snapshot["LLMEnabled"]:
        raise ApiError("AI 助理目前暫停服務，請直接使用班次查詢功能", 503, "LLM_DISABLED")
    if snapshot["DailyLLMUsage"] >= snapshot["DailyLLMLimit"]:
        raise ApiError("今日 AI 查詢次數已達上限，請直接使用上方班次查詢功能", 429, "LLM_QUOTA_EXCEEDED")
    message = text_field(json_body(), "message", 300)
    config = current_app.config
    key = config["GEMINI_API_KEY"].strip()
    if not key:
        raise ApiError("尚未設定 GEMINI_API_KEY", 503, "LLM_NOT_CONFIGURED")
    try:
        model = model_name(config["HSR_GEMINI_MODEL"])
        return legacy(chat(message, query, lambda msg, stations, days:
            ask_gemini(msg, stations, days, key=key, model=model, reserve=state.reserve_call)))
    except ChatError as exc:
        raise ApiError(exc.message, exc.status, exc.code) from None
