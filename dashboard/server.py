#!/usr/bin/env python3
"""Nodeus dashboard: serves the web UI and the cached view. Page loads never call the tools."""
import gzip
import hmac
import http.cookies
import json
import mimetypes
import os
import secrets
import threading
import time
import urllib.error
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import campus3d
from nodeus_data import Cache, netbox_write, trace

STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
PASSWORD = os.environ.get("IDEABASE_PASSWORD", "")
# Refuse other Host names, so a web page cannot reach us through DNS rebinding.
HOSTS = {"localhost", "127.0.0.1", "[::1]"} | set(filter(None, os.environ.get("ALLOWED_HOSTS", "").split(",")))
SESSION_SECONDS = 8 * 3600
CAMPUS = os.environ.get("NODEUS_CAMPUS_DIR", "/campus")
PORT = int(os.environ.get("PORT", "8090"))
VIEWER_PORT = PORT + 1
LOOPBACK = {"localhost", "127.0.0.1"}  # floor plans are not offered under any wider name
CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
SUMMARY = ("devices", "aps", "locations", "nodes", "links", "drift", "alerts", "rules", "changes", "sources")

cache = Cache(os.environ.get("NODEUS_STATE"))
sessions = {}  # token -> expiry. In memory: a restart logs everyone out.
failures = []  # times of recent failed logins


class Handler(BaseHTTPRequestHandler):
    server_version = "Nodeus"
    sys_version = ""

    def reply(self, code, body, ctype="application/json", headers=()):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        name = self.headers.get("Host", "").rsplit(":", 1)[0]
        csp = f"{CSP}; frame-src http://{name}:{VIEWER_PORT}" if name in LOOPBACK else CSP
        zipped = len(body) > 1400 and "gzip" in self.headers.get("Accept-Encoding", "")
        if zipped:
            body = gzip.compress(body, 5)
        self.send_response(code)
        for k, v in (("Content-Type", ctype), ("Content-Length", str(len(body))),
                     ("X-Content-Type-Options", "nosniff"), ("Content-Security-Policy", csp),
                     ("Referrer-Policy", "no-referrer"), ("Cache-Control", "no-store"), *headers):
            self.send_header(k, v)
        if zipped:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        self.wfile.write(body)

    def host_ok(self):
        host = self.headers.get("Host", "")
        name = host.rsplit(":", 1)[0] if not host.endswith("]") else host
        if name in HOSTS:
            return True
        self.reply(421, {"error": "unknown host name"})
        return False

    def token(self):
        jar = http.cookies.SimpleCookie(self.headers.get("Cookie", ""))
        return jar["nodeus"].value if "nodeus" in jar else ""

    def logged_in(self):
        return sessions.get(self.token(), 0) > time.time()

    def do_GET(self):
        if not self.host_ok():
            return
        url = urllib.parse.urlsplit(self.path)
        if url.path.startswith("/api/"):
            return self.api(url.path, dict(urllib.parse.parse_qsl(url.query)))
        path = os.path.realpath(os.path.join(STATIC, url.path.lstrip("/") or "index.html"))
        if not path.startswith(STATIC + os.sep) or not os.path.isfile(path):
            return self.reply(404, {"error": "not found"})
        with open(path, "rb") as f:
            self.reply(200, f.read(), mimetypes.guess_type(path)[0] or "application/octet-stream")

    def api(self, path, query):
        view = cache.view
        if view is None:
            return self.reply(503, {"error": "collecting first data"})
        if path == "/api/state":
            return self.reply(200, {**{k: view[k] for k in SUMMARY}, "events": [e for e in view["events"] if not str(e["message"]).startswith("ifPhysAddress")][:8],
                                    "logged_in": self.logged_in(), "login_enabled": bool(PASSWORD),
                                    "campus3d": VIEWER_PORT if campus3d.available(CAMPUS)
                                    and self.headers.get("Host", "").rsplit(":", 1)[0] in LOOPBACK else None,
                                    "now": time.time()})
        if path == "/api/events":
            return self.reply(200, view["events"])
        if path.startswith("/api/device/"):
            found = view["detail"].get(int(path[12:])) if path[12:].isdigit() else None
            return self.reply(200, found) if found else self.reply(404, {"error": "no such device"})
        if path == "/api/trace":
            if not self.logged_in():
                return self.reply(401, {"error": "Ideabase login needed"})
            return self.reply(200, trace(view, query.get("q", "")[:64]))
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        if not self.host_ok():
            return
        # JSON only: a cross-site form cannot send this content type without a preflight we never allow.
        if self.headers.get("Content-Type") != "application/json":
            return self.reply(415, {"error": "JSON only"})
        length = min(int(self.headers.get("Content-Length") or 0), 4096)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            return self.reply(400, {"error": "bad JSON"})
        if self.path == "/api/logout":
            sessions.pop(self.token(), None)
            return self.reply(200, {}, headers=[("Set-Cookie", "nodeus=; Max-Age=0; Path=/")])
        if self.path == "/api/move":
            return self.move(body)
        if self.path != "/api/login":
            return self.reply(404, {"error": "not found"})
        if not PASSWORD:
            return self.reply(403, {"error": "Login is off: set IDEABASE_PASSWORD in .env"})
        now = time.time()
        failures[:] = [t for t in failures if now - t < 60]
        if len(failures) >= 5:
            return self.reply(429, {"error": "Too many attempts. Wait a minute."})
        if not hmac.compare_digest(str(body.get("password", "")).encode(), PASSWORD.encode()):
            failures.append(now)
            return self.reply(401, {"error": "Wrong password"})
        for t, expiry in list(sessions.items()):
            if expiry < now:
                sessions.pop(t, None)
        token = secrets.token_urlsafe(32)
        sessions[token] = now + SESSION_SECONDS
        cookie = f"nodeus={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_SECONDS}"
        self.reply(200, {}, headers=[("Set-Cookie", cookie)])

    def move(self, body):
        """The only write: a NetBox location, for a logged-in engineer."""
        if not PASSWORD:
            return self.reply(403, {"error": "Login is off: set IDEABASE_PASSWORD in .env"})
        if not self.logged_in():
            return self.reply(401, {"error": "Ideabase login needed"})
        try:
            code, error = netbox_write.move(cache.raw["netbox"], body)
        except urllib.error.HTTPError as e:
            code, error = 502, f"NetBox refused the change (HTTP {e.code})"
        except OSError:
            code, error = 502, "NetBox is unreachable"
        if code == 200:
            print(f"moved NetBox device {body['device']}: location {body['expected']} -> {body['location']}", flush=True)
        if code in (200, 409):
            cache.refresh_netbox()  # show what NetBox says now, not in a minute
        self.reply(code, {"error": error} if error else {})

    def log_message(self, fmt, *args):
        if not str(args[1] if len(args) > 1 else "").startswith("2"):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    cache.start(max(15, int(os.environ.get("NODEUS_REFRESH", "60"))))
    viewer = ThreadingHTTPServer(("0.0.0.0", VIEWER_PORT), campus3d.handler(CAMPUS, LOOPBACK, PORT))
    threading.Thread(target=viewer.serve_forever, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
