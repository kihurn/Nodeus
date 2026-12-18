"""The only thing Nodeus writes: which NetBox location a device is in.

Kept apart from sources.py, which stays GET-only. Nothing here talks to a network device,
creates an object or changes any other field.
"""
import json
import os
import urllib.request


def call(method, path, body=None):
    base = os.environ.get("NETBOX_URL", "http://127.0.0.1:8001").rstrip("/") + "/api/"
    token = f"nbt_{os.environ['NETBOX_SUPERUSER_API_KEY']}.{os.environ['NETBOX_SUPERUSER_API_TOKEN']}"
    req = urllib.request.Request(base + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + token, "Accept": "application/json",
                                          "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b"{}")


def move(cached, request):
    """request: {device, location, expected} as NetBox ids. Returns (HTTP status, error or None).

    `expected` is where the person saw the device; if NetBox says otherwise now, nothing is written.
    """
    if cached is None:
        return 503, "NetBox is not connected"
    if not isinstance(request, dict) or set(request) != {"device", "location", "expected"}:
        return 400, "Expected device, location and expected"
    device_id, location_id = request["device"], request["location"]
    if type(device_id) is not int or type(location_id) is not int:
        return 400, "Ids must be numbers"
    device = next((d for d in cached["devices"] if d["id"] == device_id), None)
    location = next((x for x in cached["locations"] if x["id"] == location_id), None)
    if not device or not location or location["site_id"] != device["site_id"]:
        return 400, "Unknown device or location for its site"
    path = f"dcim/devices/{device_id}/"
    now = (call("GET", path).get("location") or {}).get("id")
    if now != request["expected"]:
        return 409, "Someone else moved this device. Check where it is now."
    call("PATCH", path, {"location": location_id})
    return 200, None
