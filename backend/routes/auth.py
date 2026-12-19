"""Registration and login."""
import pyodbc
from flask import Blueprint, current_app, jsonify
from werkzeug.security import check_password_hash, generate_password_hash
from auth_utils import issue_token
from db import query
from helpers import ApiError, json_body, text_field, email_field, sql_number, legacy

bp = Blueprint("auth", __name__)

@bp.post("/api/register")
def register():
    p = json_body()
    name = text_field(p, "name", 50)
    email = email_field(p)
    password = text_field(p, "password", 128, strip=False)
    if len(password) < 8:
        raise ApiError("密碼至少需要 8 個字元")
    # Role is deliberately hard-coded. Any caller-supplied role is ignored.
    digest = generate_password_hash(password, method="pbkdf2:sha256:600000")
    try:
        rows = query("""
            INSERT INTO dbo.Users(UserName,Email,PasswordHash,[Role])
            OUTPUT inserted.UserID,inserted.UserName,inserted.Email
            VALUES(?,?,?,'User')
        """, name, email, digest)
    except pyodbc.Error as exc:
        if sql_number(exc) in {2601, 2627}:
            raise ApiError("此電子郵件已註冊", 409, "EMAIL_EXISTS") from None
        raise
    return legacy(rows[0], 201)

@bp.post("/api/login")
def login():
    p = json_body()
    email = email_field(p)
    password = text_field(p, "password", 128, strip=False)
    rows = query("SELECT UserID,UserName,Email,PasswordHash,[Role] FROM dbo.Users WHERE Email=?", email)
    if not rows or not check_password_hash(rows[0]["PasswordHash"], password):
        raise ApiError("電子郵件或密碼錯誤", 401, "INVALID_LOGIN")
    user = {key: rows[0][key] for key in ("UserID", "UserName", "Email", "Role")}
    return jsonify(Token=issue_token(user), ExpiresIn=current_app.config["JWT_TTL"], User=user)
