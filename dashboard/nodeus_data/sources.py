"""Fetch from the tools' REST APIs. GET only, and only allowlisted fields leave this module.

The LibreNMS device API returns SNMP communities and SNMPv3 passwords, and the NetBox
token is a superuser token: hence the allowlists, and no way to send anything but GET.
"""
import json
import os
import urllib.error
import urllib.request

DEVICE_FIELDS = ("device_id", "hostname", "sysName", "ip", "status", "status_reason", "os",
                 "version", "serial", "hardware", "uptime", "last_polled", "location", "disabled")
PORT_FIELDS = ("port_id", "device_id", "ifName", "ifAlias", "ifOperStatus", "ifAdminStatus",
               "ifSpeed", "ifPhysAddress", "deleted")
LINK_FIELDS = ("local_port_id", "local_device_id", "remote_port_id", "remote_device_id",
               "remote_hostname", "remote_port", "active")
EVENT_FIELDS = ("event_id", "datetime", "device_id", "type", "severity", "message")
ALERT_FIELDS = ("id", "device_id", "hostname", "timestamp", "severity", "name", "state")
SECRET_FIELDS = ("community", "authname", "authpass", "cryptopass")


def pick(rows, fields):
    return [{k: r.get(k) for k in fields} for r in rows]


def get(url, headers, optional=False):
    req = urllib.request.Request(url, method="GET", headers={**headers, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        # LibreNMS answers 400/404 for an empty collection on some endpoints.
        if optional and e.code in (400, 404):
            return {}
        raise


def librenms():
    base = os.environ.get("LIBRENMS_URL", "http://127.0.0.1:8000").rstrip("/") + "/api/v0/"
    auth = {"X-Auth-Token": os.environ["LIBRENMS_API_TOKEN"]}

    def api(path, key, optional=True):
        return get(base + path, auth, optional).get(key, [])

    devices = api("devices", "devices", optional=False)
    secrets = {str(d[k]) for d in devices for k in SECRET_FIELDS if d.get(k) and len(str(d[k])) > 3}

    def scrub(text):
        for s in secrets:
            text = (text or "").replace(s, "***")
        return text

    events = pick(api("logs/eventlog?limit=300&sortorder=DESC", "logs"), EVENT_FIELDS)
    for e in events:
        e["message"] = scrub(e["message"])
    return {
        "devices": pick(devices, DEVICE_FIELDS),
        "ports": pick(api("ports?columns=" + ",".join(PORT_FIELDS), "ports", optional=False), PORT_FIELDS),
        "links": pick(api("resources/links", "links"), LINK_FIELDS),
        "ips": pick(api("resources/ip/addresses", "ip_addresses"), ("port_id", "ipv4_address", "ipv4_prefixlen")),
        "events": events,
        "alerts": pick(api("alerts?state=1", "alerts"), ALERT_FIELDS),
        "rules": len(api("rules", "rules")),
        "fdb": pick(api("resources/fdb", "ports_fdb"), ("port_id", "device_id", "mac_address", "vlan")),
        "arp": pick(api("resources/ip/arp/all", "arp"), ("device_id", "mac_address", "ipv4_address")),
    }


def netbox():
    base = os.environ.get("NETBOX_URL", "http://127.0.0.1:8001").rstrip("/") + "/api/"
    token = f"nbt_{os.environ['NETBOX_SUPERUSER_API_KEY']}.{os.environ['NETBOX_SUPERUSER_API_TOKEN']}"
    auth = {"Authorization": "Bearer " + token}

    def all_of(path):
        out, offset = [], 0
        while True:
            page = get(f"{base}{path}?limit=1000&offset={offset}", auth)
            out += page["results"]
            offset += len(page["results"])
            if not page.get("next") or not page["results"]:
                return out

    def name(obj, key="name"):
        return (obj or {}).get(key)

    places = all_of("dcim/locations/")
    locations = {x["id"]: (x["name"], name(x.get("parent"))) for x in places}
    devices = []
    for d in all_of("dcim/devices/"):
        # Locations are Building -> Floor. A location without a parent is a building.
        loc, parent = locations.get((d.get("location") or {}).get("id"), (None, None))
        devices.append({
            "id": d["id"], "name": d["name"], "serial": d.get("serial") or "",
            "os_version": (d.get("custom_fields") or {}).get("os_version") or "",
            "role": name(d.get("role"), "slug"),
            "vendor": name((d.get("device_type") or {}).get("manufacturer")),
            "site": name(d.get("site")), "site_id": name(d.get("site"), "id"),
            "location_id": name(d.get("location"), "id"),
            "building": parent or loc, "floor": loc if parent else None,
            "ap_mac": (d.get("custom_fields") or {}).get("ap_mac") or "",
            "uplink_switch": (d.get("custom_fields") or {}).get("uplink_switch") or "",
        })
    interfaces = [{"id": i["id"], "device_id": i["device"]["id"], "name": i["name"],
                   "description": i.get("description") or ""} for i in all_of("dcim/interfaces/")]
    cables = []
    for c in all_of("dcim/cables/"):
        ends = [t["object_id"] for t in c["a_terminations"] + c["b_terminations"]
                if t["object_type"] == "dcim.interface"]
        if len(ends) == 2:
            cables.append({"id": c["id"], "ends": ends})
    return {"devices": devices, "interfaces": interfaces, "cables": cables,
            "locations": [{"id": x["id"], "name": x["name"], "parent": name(x.get("parent"), "id"),
                           "site_id": name(x.get("site"), "id")} for x in places]}
