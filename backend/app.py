"""HSR V2 unified Flask entry. Run using Waitress on Windows."""
from flask import Flask
from config import settings
from db import close_db
from helpers import install_error_handlers
from ai_state import AIState
from routes import public, auth, bookings, admin, ai

def create_app():
    application = Flask(__name__)
    application.config.update(settings())
    application.json.ensure_ascii = False
    # Without a configured key the assistant starts off; other APIs still work.
    application.extensions["hsr_ai_state"] = AIState(
        application.config["LLM_DAILY_LIMIT"],
        enabled=bool(application.config["GEMINI_API_KEY"].strip()))
    application.teardown_appcontext(close_db)
    install_error_handlers(application)
    for module in (public, auth, bookings, admin, ai):
        application.register_blueprint(module.bp)
    return application

app = create_app()
