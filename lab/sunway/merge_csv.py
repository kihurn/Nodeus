#!/usr/bin/env python3
"""Add Sunway's switch list and AP list (CSV exports) to data/sunway.json.

Usage: python3 merge_csv.py <switches.csv> <aps.csv>
- Switches CSV: side-by-side "name, ip" column pairs per building. Names become sysNames.
  Switches missing from the deck are added and linked (inferred) to the busiest switch in
  their building, else to the core.
- AP CSV: side-by-side groups "Level, Switch IP, Description, Switch Name, AP MAC, AP IP, AP Name";
  blank Level/Switch IP cells repeat the value above.
Location comes from the switch name when it has a level ("nb-level_lg-..." -> North Building Level LG).
Stdlib only. Output stays in data/ (not in Git).
"""
import csv
import json
import os
import re
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
IP = re.compile(r"^172\.16\.1[67]\.\d{1,3}$")
MAC = re.compile(r"^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$")
NAME = re.compile(r"^[a-z0-9][a-z0-9_.-]*$")
BUILDING = {"nub": "University Building", "nb": "North Building", "sb": "South Building",
            "gc": "Graduate Center", "eb": "East Building", "wb": "West Building",
            "smr": "SMR Waterfront", "sur": "Residence SUR", "sua": "Sunway University Apartment",
            "sis": "SIS School", "set": "SET"}


def location_from_name(name):
    b = BUILDING.get(name.split("-")[0])
    lvl = re.search(r"level_([a-z0-9]+)", name)
    blk = re.search(r"(block_[a-z]|building_[a-z])", name)
    if not b:
        return None
    if lvl:
        return f"{b} Level {lvl.group(1).upper()}"
    return f"{b} {blk.group(1).replace('_', ' ').title()}" if blk else b


def read_switches(path):
    out = {}
    for row in csv.reader(open(path, encoding="utf-8-sig")):
        for i in range(len(row) - 1):
            name, ip = row[i].strip(), row[i + 1].strip()
            if IP.match(ip) and NAME.match(name):
                out[ip] = name
    return out


def read_aps(path):
    rows = list(csv.reader(open(path, encoding="utf-8-sig")))
    starts = [i for i, c in enumerate(rows[1]) if c.strip().lower() == "level"]
    aps = []
    for s in starts:
        level = sw_ip = sw_name = sw_desc = ""
        for r in rows[2:]:
            cell = lambda k: r[s + k].strip() if len(r) > s + k else ""
            level = cell(0) or level
            if IP.match(cell(1)):
                sw_ip, sw_name, sw_desc = cell(1), cell(3), cell(2)
            mac = cell(4)
            if MAC.match(mac) and sw_ip:
                aps.append({"mac": mac.lower().replace("-", ":"), "ip": cell(5), "name": cell(6) or f"ap-{mac[-5:]}",
                            "switch_ip": sw_ip, "level": level, "switch_name": sw_name, "switch_desc": sw_desc})
    return aps


def main():
    sw_csv, ap_csv = sys.argv[1], sys.argv[2]
    path = os.path.join(HERE, "data", "sunway.json")
    data = json.load(open(path))
    by_ip = {s["ip"]: s for s in data["switches"]}
    names = read_switches(sw_csv)
    n_csv = len(names)
    deg = Counter(x for l in data["links"] for x in (l["a"], l["b"]))
    core = deg.most_common(1)[0][0]
    added = []
    for ip, name in names.items():
        sw = by_ip.get(ip)
        if not sw:
            sw = by_ip[ip] = {"ip": ip, "model": "", "location": ""}
            data["switches"].append(sw)
            added.append(ip)
        sw["name"] = name
        sw["location"] = location_from_name(name) or sw["location"]
    aps = read_aps(ap_csv)
    for ap in aps:  # switches named only in the AP list (not in the switch CSV or the deck)
        ip, name = ap["switch_ip"], ap["switch_name"]
        if ip not in by_ip and NAME.match(name):
            sw = by_ip[ip] = {"ip": ip, "model": ap["switch_desc"], "name": name,
                              "location": location_from_name(name) or location_from_name(ap["name"]) or ""}
            data["switches"].append(sw)
            added.append(ip)
            names[ip] = ap["name"]  # its APs' names carry the building prefix used for the link below
    for ip in added:
        b = names[ip].split("-")[0]
        peers = [s["ip"] for s in data["switches"] if s.get("name", "").split("-")[0] == b and s["ip"] not in added]
        hub = max(peers, key=lambda p: deg[p]) if peers else core
        data["links"].append({"a": ip, "b": hub, "inferred": True})
        deg[hub] += 1
    seen, keep = set(), []
    for ap in aps:
        if ap["mac"] in seen or ap["switch_ip"] not in by_ip:
            continue
        seen.add(ap["mac"])
        keep.append(ap)
    data["aps"] = keep
    data["switches"].sort(key=lambda s: tuple(map(int, s["ip"].split("."))))
    json.dump(data, open(path, "w"), indent=1)
    print(f"{n_csv} names from CSV, {len(added)} switches added, {len(data['switches'])} switches total, "
          f"{len(keep)} APs on {len({a['switch_ip'] for a in keep})} switches "
          f"({len(aps) - len(keep)} skipped: duplicate MAC or unknown switch)")


if __name__ == "__main__":
    main()
