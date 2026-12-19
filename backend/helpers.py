"""Common request validation and error response contract."""
import re
from datetime import date
import pyodbc
from flask import current_app, jsonify, request
from werkzeug.exceptions import HTTPException

class ApiError(Exception):
    def __init__(self, message, status=400, code="BAD_REQUEST", extra=None):
        super().__init__(message)
        self.message, self.status, self.code = message, status, code
        self.extra = extra or {}

def legacy(data, status=200):
    # Retained V1 success envelope for routes declared contract-unchanged.
    return jsonify(ok=True, data=data), status

def json_body():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise ApiError("請提供 JSON 物件")
    return payload

def positive_int(value, name, allow_str=False):
    if type(value) is int:
        n = value
    elif allow_str and isinstance(value, str) and re.fullmatch(r"[0-9]{1,10}", value):
        n = int(value)
    else:
        raise ApiError(f"{name} 必須為正整數")
    if not 1 <= n <= 2147483647:
        raise ApiError(f"{name} 超出範圍")
    return n

def text_field(payload, key, max_len, strip=True):
    value = payload.get(key)
    if not isinstance(value, str):
        raise ApiError(f"{key} 必須為文字")
    if strip:
        value = value.strip()
    try:
        units = len(value.encode("utf-16-le")) // 2
    except UnicodeEncodeError:
        raise ApiError(f"{key} 含不合法字元") from None
    if not value or units > max_len or any(ord(c) < 32 for c in value):
        raise ApiError(f"{key} 不可空白、含控制字元或超過 {max_len} 字元")
    return value

def email_field(payload):
    email = text_field(payload, "email", 100).lower()
    if not email.isascii() or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise ApiError("電子郵件格式不正確")
    return email

def route_ids(source, body=False):
    # V2 reservation JSON has explicit station keys; retained GET query names use V1.
    a, b = ("origin_station_id", "destination_station_id") if body else ("origin_id", "destination_id")
    origin = positive_int(source.get(a), a, allow_str=not body)
    dest = positive_int(source.get(b), b, allow_str=not body)
    if origin == dest:
        raise ApiError("起站與迄站不得相同")
    return origin, dest

def parse_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ApiError("date 請使用 YYYY-MM-DD 格式")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ApiError("日期不合法") from None

def sql_number(exc):
    # SQL Server ODBC errors typically include the native code in parentheses.
    match = re.search(r"\((5100[1-9]|51010|2601|2627|1205)\)", str(exc))
    return int(match.group(1)) if match else None

def install_error_handlers(app):
    @app.errorhandler(ApiError)
    def api_error(exc):
        return jsonify(error=exc.message, code=exc.code, **exc.extra), exc.status

    @app.errorhandler(HTTPException)
    def http_error(exc):
        names = {404: "找不到 API", 405: "HTTP 方法不正確", 413: "請求資料過大"}
        return jsonify(error=names.get(exc.code, "HTTP 請求錯誤"), code=f"HTTP_{exc.code}"), exc.code

    @app.errorhandler(pyodbc.Error)
    def db_error(exc):
        number = sql_number(exc)
        if number == 51007:
            raw = str(exc)
            seat = re.search(r"\[SeatID=(\d+)\]", raw)
            # Only extract this application-owned conflict message; never send raw ODBC errors.
            msg = re.search(r"(座位 \d+ 車 [0-9A-Z]+ 已被其他旅客預訂，整筆訂單已取消，請重新選位) \[SeatID=\d+\]", raw)
            extra = {"ConflictSeatID": int(seat.group(1))} if seat else {}
            return jsonify(error=msg.group(1) if msg else "座位已被預訂，整筆訂單未成立，請重新選位",
                           code="SQL_51007", **extra), 409
        mapping = {
            51001: (400, "SQL_51001", "座位或班次不合法"),
            51002: (400, "SQL_51002", "起迄站未停靠或方向不合法"),
            51003: (503, "SQL_51003", "目前訂票繁忙，請稍後重試"),
            51004: (401, "UNAUTHORIZED", "會員不存在，請重新登入"),
            51005: (400, "SQL_51005", "座位資料不合法，一筆限 1 至 4 席"),
            51006: (409, "SQL_51006", "班次不存在或未開放售票"),
            51008: (404, "SQL_51008", "訂單或車票不存在或不屬於此會員"),
            51009: (400, "INVALID_STATUS_TRANSITION", "該訂單或車票已為最終狀態，無法再次變更"),
            51010: (403, "FORBIDDEN", "權限不足，僅限管理員存取"),
            1205: (503, "DATABASE_BUSY", "資料庫忙碌，請稍後重試"),
        }
        if number in mapping:
            status, code, message = mapping[number]
            return jsonify(error=message, code=code), status
        # Log SQLSTATE, not raw connection strings, parameters, passwords or API keys.
        state = str(exc.args[0])[:5] if exc.args else "?"
        current_app.logger.warning("Database operation failed (SQLSTATE=%s)", state)
        if state in {"HYT00", "HYT01", "08001", "08S01"}:
            return jsonify(error="資料庫連線或操作逾時，請先確認訂單狀態再重試", code="DATABASE_UNAVAILABLE"), 503
        return jsonify(error="資料庫操作失敗，請確認後端及資料庫", code="DATABASE_ERROR"), 500

    @app.errorhandler(Exception)
    def unexpected_error(exc):
        current_app.logger.error("Unexpected backend error: %s", type(exc).__name__)
        return jsonify(error="伺服器發生錯誤", code="INTERNAL_ERROR"), 500
