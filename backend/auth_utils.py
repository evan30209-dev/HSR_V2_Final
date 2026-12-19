"""Stable JWT signing and verified current-user authorization."""
from datetime import datetime, timezone, timedelta
from functools import wraps
import jwt
from flask import current_app, g, request
from db import query
from helpers import ApiError, positive_int

def issue_token(user):
    c = current_app.config
    now = datetime.now(timezone.utc)
    claims = {
        "user_id": user["UserID"],
        "email": user["Email"],
        "role": user["Role"],
        "iat": now,
        "exp": now + timedelta(seconds=c["JWT_TTL"]),
        "iss": c["JWT_ISSUER"],
    }
    return jwt.encode(claims, c["JWT_SECRET_KEY"], algorithm="HS256")

def login_required(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        header = request.headers.get("Authorization", "")
        scheme, _, token = header.partition(" ")
        if scheme.lower() != "bearer" or not token or " " in token:
            raise ApiError("請先登入", 401, "UNAUTHORIZED")
        c = current_app.config
        try:
            claims = jwt.decode(token, c["JWT_SECRET_KEY"], algorithms=["HS256"],
                                issuer=c["JWT_ISSUER"],
                                options={"require": ["exp", "iat", "iss", "user_id", "email", "role"]})
            uid = positive_int(claims["user_id"], "user_id")
        except (jwt.InvalidTokenError, KeyError, TypeError, ApiError):
            raise ApiError("登入憑證無效或已過期，請重新登入", 401, "UNAUTHORIZED") from None
        # Read actual DB role rather than trusting UI or a stale JWT role claim.
        rows = query("SELECT UserID,UserName,Email,[Role] FROM dbo.Users WHERE UserID=?", uid)
        if not rows:
            raise ApiError("會員不存在，請重新登入", 401, "UNAUTHORIZED")
        g.user = rows[0]
        return fn(*args, **kwargs)
    return wrapped

def admin_required(fn):
    @login_required
    @wraps(fn)
    def wrapped(*args, **kwargs):
        if g.user["Role"] != "Admin":
            raise ApiError("權限不足，僅限管理員存取", 403, "FORBIDDEN")
        return fn(*args, **kwargs)
    return wrapped
