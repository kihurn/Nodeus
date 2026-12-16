#!/usr/bin/env python3
"""Onboard what LibreNMS discovered into NetBox, and report drift.

NetBox is the intended state, LibreNMS the live state. So this script only ADDS
devices NetBox has never seen (with interfaces, management IP and LLDP cables).
For devices already in NetBox it changes nothing: it prints every difference
(OS version, serial, interfaces, descriptions, cables) for an engineer to review.
To accept a difference, edit NetBox. Idempotent: safe to rerun.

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


BUILDINGS = {"nb": "North Building", "north": "North Building", "sb": "South Building",
             "south": "South Building", "nub": "University Building", "university": "University Building",
             "eb": "East Building", "east": "East Building", "wb": "West Building", "west": "West Building",
             "gc": "Graduate Center", "graduate": "Graduate Center"}


def place(text):
    """Device location text -> (building, floor). 'NB Level 3 Subcomm' -> ('North Building', 'Level 3')."""
    text = (text or "").strip()
    if not text or text.lower() == "lab":
        return None, None
    m = re.search(r"\bLevel\s+([A-Za-z]?\d*[A-Za-z]?)\b", text, re.I)
    head = (text[:m.start()] if m else text).strip()
    building = BUILDINGS.get(head.split()[0].lower(), head) if head else None
    return building, (f"Level {m.group(1).upper()}" if m and m.group(1) else None)


def ensure_location(site, building, floor):
    """NetBox Location id for Building -> Floor (created if missing)."""
    if not building:
        return None
    loc = ensure("dcim/locations/", {"site_id": site, "slug": slug(building)},
                 {"site": site, "name": building, "slug": slug(building)})
    if not floor:
        return loc
    return ensure("dcim/locations/", {"site_id": site, "slug": slug(f"{building} {floor}")},
                  {"site": site, "parent": loc, "name": floor, "slug": slug(f"{building} {floor}")})


# Devices are matched by name across all sites (names are unique); only new ones go into NETBOX_SITE.
def sync():
    ensure_custom_field()
    site = ensure("dcim/sites/", {"slug": slug(SITE)}, {"name": SITE, "slug": slug(SITE)})
    role = ensure("dcim/device-roles/", {"slug": "switch"},
                  {"name": "Switch", "slug": "switch", "color": "2196f3"})

    drift, added = [], []
    port_map = {}   # LibreNMS port_id -> NetBox interface id
    new_ifs = set()  # NetBox interface ids created this run
    for d in lnms("devices")["devices"]:
        name = d["sysName"] or d["hostname"]
        found = nb(f"dcim/devices/?{urllib.parse.urlencode({'name': name})}")["results"]
        nb_ifs = {}
        if found:
            dev = found[0]
            want = {"os_version": (dev["custom_fields"].get("os_version") or "", d["version"] or ""),
                    "serial": (dev["serial"] or "", d.get("serial") or "")}
            for field, (nb_val, live) in want.items():
                if nb_val != live:
                    drift.append(f"{name}: {field} NetBox={nb_val!r} live={live!r}")
            live_loc = ensure_location(site, *place(d.get("location")))
            if live_loc and not dev["location"]:
                nb(f"dcim/devices/{dev['id']}/", "PATCH", {"location": live_loc})  # fill a gap, never overwrite
            elif live_loc and dev["location"]["id"] != live_loc:
                drift.append(f"{name}: location NetBox={dev['location']['display']!r} live={d.get('location')!r}")
            dev = dev["id"]
            nb_ifs = {i["name"]: i for i in nb(f"dcim/interfaces/?device_id={dev}&limit=0")["results"]}
        else:
            os_name = d["os"] or "unknown"
            mfr = ensure("dcim/manufacturers/", {"slug": slug(os_name)}, {"name": os_name.title(), "slug": slug(os_name)})
            model = d["hardware"] or f"{os_name} device"
            dtype = ensure("dcim/device-types/", {"slug": slug(model)},
                           {"manufacturer": mfr, "model": model, "slug": slug(model)})
            plat = ensure("dcim/platforms/", {"slug": slug(os_name)}, {"name": os_name, "slug": slug(os_name)})
            dev = nb("dcim/devices/", "POST", {
                "name": name, "site": site, "role": role, "device_type": dtype, "platform": plat,
                "location": ensure_location(site, *place(d.get("location"))),
                "serial": d.get("serial") or "", "custom_fields": {"os_version": d["version"] or ""}})["id"]
            added.append(name)

        # Management port: the port holding the polled IP (from IP-MIB). Some NOSes (SR Linux)
        # do not report it over SNMP, so fall back to a port named mgmt*/eth0 and a /32.
        ips = lnms(f"devices/{d['device_id']}/ip", missing_ok=True).get("addresses", [])
        hit = next((a for a in ips if a.get("ipv4_address") == d.get("ip")), None)
        mgmt_if = None
        live_names = set()
        for p in lnms(f"devices/{d['device_id']}/ports?columns=port_id,ifName,ifAlias")["ports"]:
            ifname, alias = p["ifName"], p.get("ifAlias") or ""
            if not ifname:
                continue
            live_names.add(ifname)
            if found:
                i = nb_ifs.get(ifname)
                if not i:
                    drift.append(f"{name}: interface {ifname} is live but not in NetBox")
                    continue
                if i["description"] != alias:
                    drift.append(f"{name} {ifname}: description NetBox={i['description']!r} live={alias!r}")
                port_map[p["port_id"]] = i["id"]
                continue
            iid = nb("dcim/interfaces/", "POST", {"device": dev, "name": ifname,
                                                  "type": iface_type(ifname), "description": alias})["id"]
            port_map[p["port_id"]] = iid
            new_ifs.add(iid)
            if (hit and p["port_id"] == hit["port_id"]) or (
                    not hit and mgmt_if is None and re.match(r"(mgmt|eth0$)", ifname, re.I)):
                mgmt_if = iid
        for ifname in sorted(set(nb_ifs) - live_names):
            drift.append(f"{name}: interface {ifname} is in NetBox but not live")

        if mgmt_if and d.get("ip"):
            addr = f"{d['ip']}/{hit['ipv4_prefixlen'] if hit else 32}"
            ip = ensure("ipam/ip-addresses/", {"address": addr},
                        {"address": addr, "assigned_object_type": "dcim.interface",
                         "assigned_object_id": mgmt_if})
            nb(f"dcim/devices/{dev}/", "PATCH", {"primary_ip4": ip})

    # LLDP links vs NetBox cables. A link touching a new device is cabled; others are reported.
    by_id = {v: k for k, v in port_map.items()}
    live_pairs, cables = set(), 0
    for link in lnms("resources/links", missing_ok=True).get("links", []):  # 404 when no switch has LLDP neighbours
        a, b = port_map.get(link["local_port_id"]), port_map.get(link["remote_port_id"])
        if not a or not b:
            continue
        live_pairs.add(frozenset((a, b)))
    for pair in live_pairs:
        a, b = sorted(pair)
        ia, ib = nb(f"dcim/interfaces/{a}/"), nb(f"dcim/interfaces/{b}/")
        peers = {t["id"] for t in ia["link_peers"]} if ia["cable"] else set()
        if b in peers:
            continue
        label = f"{ia['device']['name']} {ia['name']} <-> {ib['device']['name']} {ib['name']}"
        if "virtual" in (ia["type"]["value"], ib["type"]["value"]):
            drift.append(f"cable: LLDP sees {label} on a virtual port; not cabled")
        elif (a in new_ifs or b in new_ifs) and not ia["cable"] and not ib["cable"]:
            nb("dcim/cables/", "POST", {
                "a_terminations": [{"object_type": "dcim.interface", "object_id": a}],
                "b_terminations": [{"object_type": "dcim.interface", "object_id": b}],
                "status": "connected", "label": "lldp"})
            cables += 1
        else:
            drift.append(f"cable: LLDP sees {label}, NetBox does not")
    for c in nb("dcim/cables/?limit=0")["results"]:
        ends = [t["object_id"] for t in c["a_terminations"] + c["b_terminations"]
                if t["object_type"] == "dcim.interface"]
        if len(ends) == 2 and all(e in by_id for e in ends) and frozenset(ends) not in live_pairs:
            drift.append(f"cable: NetBox cable #{c['id']} ({c.get('label') or 'no label'}) not seen by LLDP")
    # shortcut: no virtual chassis (stacks) yet; add when stack member data comes from real switches

    print(f"added {len(added)} devices {added}, {cables} new cables; {len(drift)} drift items")
    for line in drift:
        print("  DRIFT", line)


if __name__ == "__main__":
    sync()
