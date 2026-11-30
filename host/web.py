"""Loopback HTTP listener for the browser controller."""

import json
import re
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PREFIX = "/hot-potato/"
ASSET_DIR = Path(__file__).with_name("browser")
PLAYER_ID = re.compile(r"[0-9a-f]{32}")
JOIN_CODE = re.compile(r"[0-9]{4}")


def web_server(game, port):
    join_code = f"{secrets.randbelow(10_000):04d}"
    assets = {
        PREFIX: ("text/html", (ASSET_DIR / "index.html").read_bytes()),
        PREFIX + "game.css": ("text/css", (ASSET_DIR / "game.css").read_bytes()),
        PREFIX + "game.js": ("text/javascript", (ASSET_DIR / "game.js").read_bytes()),
    }

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(2)

        def respond(self, status, content_type, body):
            self.send_response(status)
            self.send_header("Content-Type", content_type + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            asset = assets.get(self.path.split("?", 1)[0])
            if asset is None:
                self.send_error(404)
                return
            self.respond(200, *asset)

        def do_POST(self):
            if self.path != PREFIX + "check-in":
                self.send_error(404)
                return
            if self.headers.get_content_type() != "application/json":
                self.send_error(415)
                return
            length = self.headers.get("Content-Length", "")
            if not re.fullmatch(r"[0-9]{1,3}", length) or not 0 < int(length) <= 512:
                self.send_error(400)
                return
            try:
                data = json.loads(self.rfile.read(int(length)).decode("utf-8"))
            except (ValueError, TimeoutError):
                self.send_error(400)
                return
            if not isinstance(data, dict):
                self.send_error(400)
                return
            player_id = data.get("id")
            code = data.get("code")
            turn = data.get("turn")
            if not isinstance(player_id, str) or not PLAYER_ID.fullmatch(player_id):
                self.send_error(400)
                return
            if type(turn) is not int or not 0 <= turn <= 999_999_999_999:
                self.send_error(400)
                return
            if (not isinstance(code, str) or not JOIN_CODE.fullmatch(code)
                    or not secrets.compare_digest(join_code, code)):
                self.respond(403, "application/json", b'{"error":"Invalid join code"}')
                return
            state = game.web_check_in(player_id, turn)
            self.respond(200, "application/json", json.dumps(state).encode("utf-8"))

        def log_message(self, *_args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler), join_code
