"""Refresh both sources on a timer and keep the last good data from each."""
import json
import os
import sys
import threading
import time
import urllib.error

from . import model, sources


def reason(e):
    """A short error for the UI: never the URL, headers or response body."""
    if isinstance(e, KeyError):
        return f"not configured ({e.args[0]} missing)"
    if isinstance(e, urllib.error.HTTPError):
        return f"HTTP {e.code}"
    if isinstance(e, OSError):
        return "unreachable"
    return type(e).__name__


class Cache:
    def __init__(self, state_file=None):
        self.state_file = state_file
        self.state = {}
        if state_file and os.path.exists(state_file):
            try:
                with open(state_file, encoding="utf-8") as f:
                    self.state = json.load(f)
            except (OSError, ValueError) as e:
                print(f"state file unreadable, starting empty: {e}", file=sys.stderr)
        self.raw = {"librenms": None, "netbox": None}
        self.status = {k: {"ok": False, "updated": None, "error": "not fetched yet"} for k in self.raw}
        self.view = None
        self.netbox_lock = threading.Lock()  # so an older NetBox read cannot land on top of a newer one
        self.build_lock = threading.Lock()

    def fetch(self, name):
        try:
            self.raw[name] = getattr(sources, name)()
            self.status[name] = {"ok": True, "updated": time.time(), "error": None}
        except Exception as e:  # one broken tool must not stop the other
            self.status[name] = {**self.status[name], "ok": False, "error": reason(e)}
            print(f"{name}: {reason(e)} ({e})", file=sys.stderr)

    def refresh_netbox(self):
        with self.netbox_lock:
            self.fetch("netbox")
        self.publish()

    def refresh(self):
        self.fetch("librenms")
        with self.netbox_lock:
            self.fetch("netbox")
        self.publish()

    def publish(self):
        with self.build_lock:
            self.combine()

    def combine(self):
        view = model.build(self.raw["librenms"], self.raw["netbox"], self.state)
        view["sources"] = {k: dict(v) for k, v in self.status.items()}
        self.view = view  # swapped whole, so readers never see half a refresh
        if self.state_file:
            tmp = self.state_file + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.state, f)
            os.replace(tmp, self.state_file)

    def start(self, seconds):
        def loop():
            while True:
                try:
                    self.refresh()
                except Exception as e:
                    print(f"refresh failed: {e!r}", file=sys.stderr)
                time.sleep(seconds)

        threading.Thread(target=loop, daemon=True).start()
