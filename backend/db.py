"""SQL Server connections and parameterized queries. One connection per request."""
from contextlib import closing
from datetime import date, datetime
from decimal import Decimal
import pyodbc
from flask import current_app, g

def _odbc(value):
    # ODBC braced values keep semicolons in local configuration/passwords safe.
    return "{" + str(value).replace("}", "}}") + "}"

def connect():
    c = current_app.config
    parts = [
        "DRIVER=" + _odbc(c["DB_ODBC_DRIVER"]),
        "SERVER=" + _odbc(c["DB_SERVER"]),
        "DATABASE=" + _odbc(c["DB_NAME"]),
        "Encrypt=yes",
        "TrustServerCertificate=" + ("yes" if c["DB_TRUST_SERVER_CERTIFICATE"] else "no"),
    ]
    if c["DB_AUTH"] == "windows":
        parts.append("Trusted_Connection=yes")
    else:
        if not c["DB_USER"] or not c["DB_PASSWORD"]:
            raise RuntimeError("DB_AUTH=sql requires DB_USER and DB_PASSWORD.")
        parts.extend(["UID=" + _odbc(c["DB_USER"]), "PWD=" + _odbc(c["DB_PASSWORD"])])
    # Required by the V2 stored procedures, which own their own transactions.
    conn = pyodbc.connect(";".join(parts) + ";", autocommit=True, timeout=5)
    conn.timeout = 30
    return conn

def get_db():
    if "conn" not in g:
        g.conn = connect()
    return g.conn

def close_db(_error=None):
    conn = g.pop("conn", None)
    if conn is not None:
        conn.close()

def json_value(value):
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return format(value, ".2f")
    return value

def query_sets(sql, *params):
    """Return all row-bearing result sets, draining the cursor to catch SQL errors.
    Use ? for all caller-controlled values, including JSON and filters.
    """
    sets = []
    with closing(get_db().cursor()) as cur:
        cur.execute(sql, *params)
        while True:
            if cur.description is not None:
                names = [col[0] for col in cur.description]
                sets.append([dict(zip(names, map(json_value, row))) for row in cur.fetchall()])
            if not cur.nextset():
                break
    return sets

def query(sql, *params):
    sets = query_sets(sql, *params)
    return sets[0] if sets else []
