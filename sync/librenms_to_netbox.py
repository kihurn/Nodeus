#!/usr/bin/env python3
"""Copy what LibreNMS discovered into NetBox: devices (with OS version),
interfaces, management IPs and LLDP links as cables. Idempotent: safe to rerun.

Talks to both tools only through their REST APIs. Never copies SNMP
communities or other credentials. Env (from the repo .env):
  LIBRENMS_API_TOKEN, NETBOX_SUPERUSER_API_KEY, NETBOX_SUPERUSER_API_TOKEN
  LIBRENMS_URL (default http://127.0.0.1:8000), NETBOX_URL (default http://127.0.0.1:8001)
"""
import json
import os
import re
import sys
import urllib.parse
import urllib.request

LNMS = os.environ.get("LIBRENMS_URL", "http://127.0.0.1:8000").rstrip("/")
NB = os.environ.get("NETBOX_URL", "http://127.0.0.1:8001").rstrip("/")
SITE = os.environ.get("NETBOX_SITE", "Lab")


def call(url, headers, method="GET", body=None, missing_ok=False):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        **headers, "Accept": "application/json", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        if missing_ok and e.code in (400, 404):
            return {}
        sys.exit(f"{method} {url} -> {e.code}: {e.read().decode()[:300]}")


def lnms(path, missing_ok=False):
    return call(LNMS + "/api/v0/" + path, {"X-Auth-Token": os.environ["LIBRENMS_API_TOKEN"]},
                missing_ok=missing_ok)


def nb(path, method="GET", body=None):
    tok = f"nbt_{os.environ['NETBOX_SUPERUSER_API_KEY']}.{os.environ['NETBOX_SUPERUSER_API_TOKEN']}"
    return call(NB + "/api/" + path, {"Authorization": "Bearer " + tok}, method, body)


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-") or "unknown"


def ensure(path, match, create):
    """Return the id of the NetBox object matching `match`, creating it if absent."""
    found = nb(f"{path}?{urllib.parse.urlencode(match)}")["results"]
    return found[0]["id"] if found else nb(path, "POST", create)["id"]


def ensure_custom_field():
    ensure("extras/custom-fields/", {"name": "os_version"},
           {"name": "os_version", "label": "OS version", "type": "text",
            "object_types": ["dcim.device"]})


def iface_type(name):
    return "1000base-t" if re.match(r"(eth|ge|gi|te|xe|ethernet|gigabit)", name, re.I) else "virtual"


def sync():
    ensure_custom_field()
    site = ensure("dcim/sites/", {"slug": slug(SITE)}, {"name": SITE, "slug": slug(SITE)})
    role = ensure("dcim/device-roles/", {"slug": "switch"},
                  {"name": "Switch", "slug": "switch", "color": "2196f3"})

    port_map = {}  # LibreNMS port_id -> NetBox interface id
    for d in lnms("devices")["devices"]:
        name = d["sysName"] or d["hostname"]
        os_name = d["os"] or "unknown"
        mfr = ensure("dcim/manufacturers/", {"slug": slug(os_name)}, {"name": os_name.title(), "slug": slug(os_name)})
        model = d["hardware"] or f"{os_name} device"
        dtype = ensure("dcim/device-types/", {"slug": slug(model)},
                       {"manufacturer": mfr, "model": model, "slug": slug(model)})
        plat = ensure("dcim/platforms/", {"slug": slug(os_name)}, {"name": os_name, "slug": slug(os_name)})
        dev = ensure("dcim/devices/", {"name": name, "site_id": site},
                     {"name": name, "site": site, "role": role, "device_type": dtype, "platform": plat})
        nb(f"dcim/devices/{dev}/", "PATCH", {"custom_fields": {"os_version": d["version"] or ""},
                                             "serial": d.get("serial") or ""})

        # Management port: the port holding the polled IP (from IP-MIB). Some NOSes (SR Linux)
        # do not report it over SNMP, so fall back to a port named mgmt*/eth0 and a /32.
        ips = lnms(f"devices/{d['device_id']}/ip", missing_ok=True).get("addresses", [])
        hit = next((a for a in ips if a.get("ipv4_address") == d.get("ip")), None)
        mgmt_if = None
        for p in lnms(f"devices/{d['device_id']}/ports?columns=port_id,ifName,ifAlias")["ports"]:
            ifname = p["ifName"]
            if not ifname:
                continue
            iid = ensure("dcim/interfaces/", {"device_id": dev, "name": ifname},
                         {"device": dev, "name": ifname, "type": iface_type(ifname)})
            nb(f"dcim/interfaces/{iid}/", "PATCH", {"description": p.get("ifAlias") or ""})
            port_map[p["port_id"]] = iid
            if (hit and p["port_id"] == hit["port_id"]) or (
                    not hit and mgmt_if is None and re.match(r"(mgmt|eth0$)", ifname, re.I)):
                mgmt_if = iid

        if mgmt_if and d.get("ip"):
            addr = f"{d['ip']}/{hit['ipv4_prefixlen'] if hit else 32}"
            ip = ensure("ipam/ip-addresses/", {"address": addr},
                        {"address": addr, "assigned_object_type": "dcim.interface",
                         "assigned_object_id": mgmt_if})
            nb(f"dcim/devices/{dev}/", "PATCH", {"primary_ip4": ip})

    cables = 0
    for link in lnms("resources/links")["links"]:
        a, b = port_map.get(link["local_port_id"]), port_map.get(link["remote_port_id"])
        if not a or not b:
            continue
        if nb(f"dcim/interfaces/{a}/")["cable"] or nb(f"dcim/interfaces/{b}/")["cable"]:
            continue  # already cabled (LLDP reports each link from both ends)
        nb("dcim/cables/", "POST", {
            "a_terminations": [{"object_type": "dcim.interface", "object_id": a}],
            "b_terminations": [{"object_type": "dcim.interface", "object_id": b}],
            "status": "connected", "label": "lldp"})
        cables += 1
    # shortcut: no virtual chassis (stacks) yet; add when stack member data comes from real switches
    print(f"synced {len(lnms('devices')['devices'])} devices, {len(port_map)} interfaces, {cables} new cables")


if __name__ == "__main__":
    sync()
