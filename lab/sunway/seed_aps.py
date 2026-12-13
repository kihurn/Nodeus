#!/usr/bin/env python3
"""Put the simulated Sunway access points (data/sunway.json "aps") into NetBox.

APs are not polled (the lab has no wireless controller), so NetBox is their only record:
role "Access Point", location Building -> Level (the AP's level, else its switch's),
custom fields ap_mac and uplink_switch (the switch's sysName). Idempotent.
Run after sync/run.sh so the switches and locations exist. Env as for sync/run.sh.
"""
import json
import os
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "sync"))
from librenms_to_netbox import SITE, ensure, ensure_location, nb, place, slug  # noqa: E402


def main():
    data = json.load(open(os.path.join(HERE, "data", "sunway.json")))
    switches = {s["ip"]: s for s in data["switches"]}
    for name, label in (("ap_mac", "AP MAC"), ("uplink_switch", "Uplink switch")):
        ensure("extras/custom-fields/", {"name": name},
               {"name": name, "label": label, "type": "text", "object_types": ["dcim.device"]})
    site = ensure("dcim/sites/", {"slug": slug(SITE)}, {"name": SITE, "slug": slug(SITE)})
    role = ensure("dcim/device-roles/", {"slug": "access-point"},
                  {"name": "Access Point", "slug": "access-point", "color": "4caf50"})
    mfr = ensure("dcim/manufacturers/", {"slug": "huawei"}, {"name": "Huawei", "slug": "huawei"})
    dtype = ensure("dcim/device-types/", {"slug": "access-point"},
                   {"manufacturer": mfr, "model": "Access point", "slug": "access-point"})
    added = 0
    for ap in data["aps"]:
        sw = switches[ap["switch_ip"]]
        building, floor = place(sw["location"])
        if ap["level"]:
            floor = f"Level {ap['level'].upper()}"
        name = ap["name"] if ap["name"] else f"ap-{ap['mac'][-5:]}"
        if nb(f"dcim/devices/?site_id={site}&cf_ap_mac={urllib.parse.quote(ap['mac'])}")["count"]:
            continue
        if nb(f"dcim/devices/?site_id={site}&name={urllib.parse.quote(name)}")["count"]:
            name = f"{name}-{ap['mac'][-5:].replace(':', '')}"  # AP names repeat in the export
        nb("dcim/devices/", "POST", {
            "name": name, "site": site, "role": role, "device_type": dtype,
            "location": ensure_location(site, building, floor),
            "custom_fields": {"ap_mac": ap["mac"], "uplink_switch": sw.get("name") or ""}})
        added += 1
    print(f"{added} access points added ({len(data['aps'])} in data)")


if __name__ == "__main__":
    main()
