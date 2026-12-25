#!/usr/bin/env python3
"""Write data/nodeus-import.json from data/sunway.json: the file the Nodeus setup page loads.

Run after merge_csv.py. Links are left out: some are guesses, and a scan reads the real ones.
Stdlib only. The output stays in data/ (not in Git).
"""
import ipaddress
import json
import os

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")


def main():
    data = json.load(open(os.path.join(DATA, "sunway.json"), encoding="utf-8"))
    switches = []
    for s in data["switches"]:
        building, _, level = s["location"].partition(" Level ")
        name = s.get("name", "")
        switches.append({"hostname": name or s["ip"], "ip": s["ip"], "model": s["model"], "building": building,
                         "floor": level.split(" ")[0], "role": "core" if "core" in name else "access"})
    nets = ipaddress.collapse_addresses({ipaddress.ip_network(f"{s['ip']}/24", strict=False) for s in switches})
    out = {"siteName": "Sunway", "map": True, "cidrs": [str(n) for n in nets],
           "seedIps": [s["ip"] for s in switches if s["role"] == "core"][:3], "switches": switches}
    path = os.path.join(DATA, "nodeus-import.json")
    json.dump(out, open(path, "w", encoding="utf-8"), indent=1)
    print(f"{len(switches)} switches, {len(out['cidrs'])} subnets, {len(out['seedIps'])} core switches to start from")


if __name__ == "__main__":
    main()
