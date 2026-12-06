"""Comics-Now ComicTagger Backend Application.

Decomposed modular Flask service with single-responsibility blueprints:
- `tagger_app.blueprints.ui`: Browser UI, local file browsing, sessions, download & cleanup.
- `tagger_app.blueprints.manual_tagger`: Interactive manual tagging, search & folder batching.
- `tagger_app.blueprints.api_v1`: REST v1 endpoints (tagging, streaming, metadata search, health).
- `tagger_app.blueprints.logs`: Log inspection, log deletion, and enhanced history tracking.
- `tagger_app.blueprints.scheduler_routes`: Scheduler config, manual trigger & library enhance SSE.
"""

import hmac
import os
import secrets
import concurrent.futures
import werkzeug.serving
from flask import Flask, jsonify, request

from tagger_app.persistence.tracking_db import init_tracking_db
from tagger_app.scheduler.scanner import start_scheduler

# Import Blueprints
from tagger_app.blueprints.ui import ui_bp
from tagger_app.blueprints.manual_tagger import manual_tagger_bp
from tagger_app.blueprints.api_v1 import api_v1_bp
from tagger_app.blueprints.logs import logs_bp
from tagger_app.blueprints.scheduler_routes import scheduler_bp
from tagger_app.blueprints.story_arcs import story_arcs_bp

# Flask Application Instance
app = Flask(__name__)


@app.before_request
def enforce_internal_token():
    if request.path == "/api/health":
        return None
    expected_token = os.environ.get("TAGGER_INTERNAL_TOKEN", "")
    if not expected_token and not app.config.get("TESTING"):
        expected_token = app.config.get("GENERATED_INTERNAL_TOKEN", "")
    if not expected_token:
        if app.config.get("TESTING"):
            return None
        return jsonify({"error": "Unauthorized"}), 401
    provided = request.headers.get("X-Tagger-Token", "")
    if not provided or not hmac.compare_digest(provided, expected_token):
        return jsonify({"error": "Unauthorized"}), 401
    return None

# Register Blueprints
app.register_blueprint(ui_bp)
app.register_blueprint(manual_tagger_bp)
app.register_blueprint(api_v1_bp)
app.register_blueprint(logs_bp)
app.register_blueprint(scheduler_bp)
app.register_blueprint(story_arcs_bp)


def _env_flag(name, default=False):
    """Parse a boolean-ish environment variable."""
    val = os.environ.get(name)
    if val is None:
        return default
    return val.strip().lower() in ("1", "true", "yes", "on")


def get_run_config():
    """Resolve server run settings from the environment.

    Security (SEC-001): debug defaults to OFF. The Werkzeug debugger allows arbitrary
    code execution, so it must never be enabled by default.

    The server binds 0.0.0.0 by default so it is reachable across the user's trusted
    LAN (an intentional requirement). No app-level authentication is enforced — the
    deployment relies on the local network being trusted (SEC-002 accepted as risk).
    """
    return {
        "host": os.environ.get("APP_HOST", "127.0.0.1"),
        "port": int(os.environ.get("APP_PORT", "5000")),
        "debug": _env_flag("FLASK_DEBUG", default=False),
        "threaded": True,
    }


class BoundedThreadedWSGIServer(werkzeug.serving.ThreadedWSGIServer):
    """Threaded WSGI server with bounded concurrency to prevent thread exhaustion."""
    def __init__(self, *args, max_workers: int = 16, **kwargs):
        self._pool = concurrent.futures.ThreadPoolExecutor(
            max_workers=max_workers,
            thread_name_prefix="FlaskWorker"
        )
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        self._pool.submit(self.process_request_thread, request, client_address)

    def server_close(self):
        super().server_close()
        if hasattr(self, '_pool'):
            self._pool.shutdown(wait=False)


def create_app():
    """Application factory: initialize services and return the configured Flask app.

    Importing this module no longer has side effects — call create_app() to run the
    tracking-DB init and start the background scheduler worker. This keeps imports
    (and tests/tooling) free of thread/disk side effects.
    """
    if not app.config.get("TESTING") and not os.environ.get("TAGGER_INTERNAL_TOKEN") and not app.config.get("GENERATED_INTERNAL_TOKEN"):
        app.config["GENERATED_INTERNAL_TOKEN"] = secrets.token_hex(32)
    init_tracking_db()
    # In debug mode Werkzeug runs the app twice (reloader); only start the worker in the
    # main/reloaded process so we don't spawn two scheduler threads.
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not get_run_config()["debug"]:
        start_scheduler()
    return app


if __name__ == '__main__':
    create_app()
    cfg = get_run_config()
    if cfg["debug"]:
        app.run(**cfg)
    else:
        server = BoundedThreadedWSGIServer(cfg["host"], cfg["port"], app, max_workers=16)
        print(f"[Internal Worker] Serving bounded HTTP on {cfg['host']}:{cfg['port']} (max 16 worker threads)")
        server.serve_forever()
