#!/usr/bin/env python3
"""Write data/nodeus-import.json from data/sunway.json: the switches and access points the Nodeus setup page loads.

Run after merge_csv.py. An AP listed in data/ap-positions.json also gets its place on the campus map. Links are left out: some are guesses, and a scan reads the real ones.
Stdlib only. The output stays in data/ (not in Git).
"""
import ipaddress
import json
import os

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")

SOURCE = {"code": "MAC code", "room": "room name", "guess": "best guess, check on site"}


def main():
    data = json.load(open(os.path.join(DATA, "sunway.json"), encoding="utf-8"))
    switches = []
    for s in data["switches"]:
        building, _, level = s["location"].partition(" Level ")
        name = s.get("name", "")
        switches.append({"hostname": name or s["ip"], "ip": s["ip"], "model": s["model"], "building": building,
                         "floor": level.split(" ")[0], "role": "core" if "core" in name else "access"})
    place = {s["ip"]: s for s in switches}
    aps = [{"mac": a["mac"], "name": a["name"], "ip": a["ip"], "switchIp": a["switch_ip"],
            "building": place[a["switch_ip"]]["building"],
            "floor": a["level"] or place[a["switch_ip"]]["floor"]} for a in data["aps"]]  # the AP's level, else its switch's
    positions = os.path.join(DATA, "ap-positions.json")
    if os.path.exists(positions):
        spots = {p["mac"].lower(): p for p in json.load(open(positions, encoding="utf-8"))}
        for a in aps:
            p = spots.get(a["mac"].lower())
            if p:
                a["spot"] = {**{k: p[k] for k in ("building", "floor", "x", "y")}, "from": f"AP drawing ({SOURCE[p['from']]})"}
    nets = ipaddress.collapse_addresses({ipaddress.ip_network(f"{s['ip']}/24", strict=False) for s in switches})
    out = {"siteName": "Sunway", "map": True, "cidrs": [str(n) for n in nets],
           "seedIps": [s["ip"] for s in switches if s["role"] == "core"][:3], "switches": switches, "aps": aps}
    path = os.path.join(DATA, "nodeus-import.json")
    json.dump(out, open(path, "w", encoding="utf-8"), indent=1)
    print(f"{len(switches)} switches, {len(aps)} access points ({sum("spot" in a for a in aps)} on the map), {len(out['cidrs'])} subnets, {len(out['seedIps'])} core switches to start from")


if __name__ == "__main__":
    main()
