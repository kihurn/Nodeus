#!/usr/bin/env python3
"""Lab-only net-snmp pass_persist agent: exposes the Linux bridge as
BRIDGE-MIB / Q-BRIDGE-MIB so Netdisco/LibreNMS can read MAC tables.
Registered in snmpd.conf with: pass_persist .1.3.6.1.2.1.17 <this file>
Base port number == ifIndex (keeps mapping trivial)."""
import json
import subprocess
import sys
import time

BRIDGE = "br0"
B = (1, 3, 6, 1, 2, 1, 17)


def _j(*cmd):
    out = subprocess.run(cmd, capture_output=True, text=True).stdout
    return json.loads(out) if out.strip() else []


def mac_idx(mac):
    return tuple(int(x, 16) for x in mac.split(":"))


def mac_octet(mac):
    return mac.replace(":", " ")


def build(links, fdb, vlans):
    """links: `ip -j link`, fdb: `bridge -j fdb show br br0`,
    vlans: `bridge -j vlan show`. Returns sorted [(oid_tuple, type, value)]."""
    rows = []
    br = next((l for l in links if l["ifname"] == BRIDGE), None)
    if br is None:
        return rows
    ports = {l["ifname"]: l["ifindex"] for l in links if l.get("master") == BRIDGE}
    rows.append((B + (1, 1, 0), "octet", mac_octet(br["address"])))
    rows.append((B + (1, 2, 0), "integer", str(len(ports))))
    for idx in ports.values():
        rows.append((B + (1, 4, 1, 1, idx), "integer", str(idx)))
        rows.append((B + (1, 4, 1, 2, idx), "integer", str(idx)))
    seen = set()
    for e in fdb:
        port = ports.get(e.get("ifname"))
        # learned entries only: skip the bridge's own/static MACs
        if port is None or "permanent" in e.get("state", "") or "vlan" not in e:
            continue
        m, vid = mac_idx(e["mac"]), e["vlan"]
        if m not in seen:  # dot1dTpFdb has no VLAN; first entry wins
            seen.add(m)
            rows.append((B + (4, 3, 1, 1) + m, "octet", mac_octet(e["mac"])))
            rows.append((B + (4, 3, 1, 2) + m, "integer", str(port)))
            rows.append((B + (4, 3, 1, 3) + m, "integer", "3"))
        rows.append((B + (7, 1, 2, 2, 1, 2, vid) + m, "integer", str(port)))
        rows.append((B + (7, 1, 2, 2, 1, 3, vid) + m, "integer", "3"))
    all_vids = set()
    for v in vlans:
        port = ports.get(v["ifname"])
        for vl in v.get("vlans", []):
            all_vids.add(vl["vlan"])
            if port and "PVID" in vl.get("flags", []):
                rows.append((B + (7, 1, 4, 5, 1, 1, port), "gauge", str(vl["vlan"])))
    for vid in all_vids:
        rows.append((B + (7, 1, 4, 3, 1, 1, vid), "string", f"VLAN{vid}"))
    # shortcut: no Egress/Untagged PortList columns; add if Netdisco VLAN membership view is needed
    return sorted(rows)


def parse_oid(s):
    return tuple(int(x) for x in s.strip().strip(".").split(".") if x)


def lookup(rows, oid, nxt):
    for r in rows:
        if (r[0] > oid) if nxt else (r[0] == oid):
            return r
    return None


def main():
    cache, at = [], 0.0
    for line in sys.stdin:
        cmd = line.strip()
        if cmd == "PING":
            print("PONG", flush=True)
            continue
        if cmd not in ("get", "getnext"):
            if cmd == "set":
                sys.stdin.readline()
                sys.stdin.readline()
                print("not-writable", flush=True)
            continue
        oid = parse_oid(sys.stdin.readline())
        if time.time() - at > 5:
            cache = build(_j("ip", "-j", "link"),
                          _j("bridge", "-j", "fdb", "show", "br", BRIDGE),
                          _j("bridge", "-j", "vlan", "show"))
            at = time.time()
        r = lookup(cache, oid, cmd == "getnext")
        if r is None:
            print("NONE", flush=True)
        else:
            print("." + ".".join(map(str, r[0])), r[1], r[2], sep="\n", flush=True)


def _selftest():
    links = [{"ifname": "br0", "ifindex": 3, "address": "aa:bb:cc:00:00:01"},
             {"ifname": "eth1", "ifindex": 10, "master": "br0"},
             {"ifname": "eth2", "ifindex": 11, "master": "br0"}]
    fdb = [{"mac": "02:00:00:00:00:01", "ifname": "eth2", "vlan": 10, "state": ""},
           {"mac": "aa:bb:cc:00:00:01", "ifname": "eth1", "vlan": 1, "state": "permanent"}]
    vlans = [{"ifname": "eth2", "vlans": [{"vlan": 10, "flags": ["PVID", "Egress Untagged"]}]},
             {"ifname": "eth1", "vlans": [{"vlan": 10}, {"vlan": 20}]}]
    rows = build(links, fdb, vlans)
    assert rows == sorted(rows)
    fdb_port = lookup(rows, B + (4, 3, 1, 2, 2, 0, 0, 0, 0, 1), False)
    assert fdb_port[2] == "11", fdb_port
    assert lookup(rows, B + (7, 1, 2, 2, 1, 2, 10, 2, 0, 0, 0, 0, 1), False)[2] == "11"
    assert lookup(rows, B + (7, 1, 4, 5, 1, 1, 11), False)[2] == "10"
    assert not any(r[2] == "aa bb cc 00 00 01" and r[0][7] == 4 for r in rows), "permanent MAC leaked"
    # getnext walks off the end of a column into the next one
    assert lookup(rows, B + (1, 4, 1, 1, 99), True)[0] == B + (1, 4, 1, 2, 10)
    assert lookup(rows, B + (99,), True) is None
    print("selftest ok")


if __name__ == "__main__":
    _selftest() if sys.argv[1:] == ["--selftest"] else main()
