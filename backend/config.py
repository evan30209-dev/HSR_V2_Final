"""Load V2 configuration from .env beside this file (not the working directory)."""
import os
from pathlib import Path
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent

def settings():
    # Explicit operating-system variables can override local .env.
    load_dotenv(ROOT / ".env", override=False)
    secret = os.getenv("JWT_SECRET_KEY", "")
    if len(secret) < 32 or secret.startswith("replace-with"):
        raise RuntimeError("JWT_SECRET_KEY is missing/too short. Run python setup_env.py first.")
    database = os.getenv("DB_NAME", "HSR_Booking_V2")
    # Separate V2 from V1. Change deliberately together with the deployment docs.
    if database != "HSR_Booking_V2":
        raise RuntimeError("DB_NAME must be HSR_Booking_V2 for this V2 package.")
    auth = os.getenv("DB_AUTH", "windows").lower()
    if auth not in {"windows", "sql"}:
        raise RuntimeError("DB_AUTH must be windows or sql.")
    trust = os.getenv("DB_TRUST_SERVER_CERTIFICATE", "true").lower()
    if trust not in {"true", "false"}:
        raise RuntimeError("DB_TRUST_SERVER_CERTIFICATE must be true or false.")
    return {
        "JWT_SECRET_KEY": secret,
        "JWT_TTL": 86400,
        "JWT_ISSUER": "HSR_Booking_V2",
        "DB_SERVER": os.getenv("DB_SERVER", r"localhost\SQLEXPRESS"),
        "DB_NAME": database,
        "DB_ODBC_DRIVER": os.getenv("DB_ODBC_DRIVER", "ODBC Driver 18 for SQL Server"),
        "DB_AUTH": auth,
        "DB_USER": os.getenv("DB_USER", ""),
        "DB_PASSWORD": os.getenv("DB_PASSWORD", ""),
        "DB_TRUST_SERVER_CERTIFICATE": trust == "true",
        "LLM_DAILY_LIMIT": int(os.getenv("LLM_DAILY_LIMIT", "100")),
        "GEMINI_API_KEY": os.getenv("GEMINI_API_KEY", ""),
        "HSR_GEMINI_MODEL": os.getenv("HSR_GEMINI_MODEL", ""),
        "MAX_CONTENT_LENGTH": 32768,
    }
