"""Serves the 3D campus viewer from a folder mounted at runtime, on its own port.

The folder holds floor geometry, so none of it lives in this repo. The viewer pages run inline
scripts and load Three.js from the folder, nothing from outside. A second port gives them a different origin from the
dashboard, so they cannot read its API or use an engineer's login to write anything.
"""
import os
from http.server import BaseHTTPRequestHandler

TYPES = {".html": "text/html; charset=utf-8", ".json": "application/json"}
PARTS = ("campus", "3d")  # the only sub-folders served
VENDOR = ("campus", "vendor")  # the only place scripts are served from (Three.js)


def available(root):
    return os.path.isfile(os.path.join(root, "campus", "campus.json"))


def resolve(root, path):
    """The file behind a URL path, or None. Pages, data and vendored scripts: no pictures, models or other files."""
    parts = path.lstrip("/").split("/")
    if parts[0] not in PARTS:
        return None
    if parts[-1] == "":
        parts[-1] = "index.html"
    full = os.path.realpath(os.path.join(root, *parts))
    base = os.path.realpath(os.path.join(root, parts[0]))
    ext = os.path.splitext(full)[1]
    vendored = ext == ".js" and full.startswith(os.path.realpath(os.path.join(root, *VENDOR)) + os.sep)
    ok = full.startswith(base + os.sep) and (ext in TYPES or vendored) and os.path.isfile(full)
    return full if ok else None


def handler(root, hosts, dashboard_port):
    class Viewer(BaseHTTPRequestHandler):
        server_version = "Nodeus"
        sys_version = ""

        def do_GET(self):
            host = self.headers.get("Host", "").rsplit(":", 1)[0]
            if host not in hosts:
                return self.send_error(421)
            found = resolve(root, self.path.split("?", 1)[0])
            if not found:
                return self.send_error(404)
            with open(found, "rb") as f:
                body = f.read()
            self.send_response(200)
            for k, v in (("Content-Type", TYPES.get(os.path.splitext(found)[1], "text/javascript; charset=utf-8")), ("Content-Length", str(len(body))),
                         ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
                         ("Referrer-Policy", "no-referrer"),
                         ("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; "
                          "style-src 'unsafe-inline'; img-src data:; base-uri 'none'; "
                          f"frame-ancestors http://{host}:{dashboard_port}")):
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, fmt, *args):
            pass

    return Viewer
