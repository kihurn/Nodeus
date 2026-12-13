#!/usr/bin/env python3
"""Self-check for the data layer: python3 test_nodeus.py"""
import json

from nodeus_data import build, sources, trace


def fake_get(url, headers, optional=False):
    if "api/v0/devices" in url:
        return {"devices": [{"device_id": 1, "sysName": "core", "hostname": "10.0.0.1", "ip": "10.0.0.1", "status": 1,
                             "community": "s3cretcommunity", "authpass": "s3cretauth", "cryptopass": "s3cretpriv",
                             "authname": "snmpuser", "os": "vrp", "version": "2", "serial": "A"}]}
    if "eventlog" in url:
        return {"logs": [{"device_id": 1, "message": "community s3cretcommunity changed"}]}
    return {}


real_get, sources.get = sources.get, fake_get
sources.os.environ["LIBRENMS_API_TOKEN"] = "t"
out = json.dumps(sources.librenms())
sources.get = real_get
for secret in ("s3cret", "snmpuser", "community\":", "authpass"):
    assert secret not in out, f"secret leaked: {secret}"


def dev(i, name, status=1, version="1"):
    return {"device_id": i, "sysName": name, "hostname": name, "ip": f"10.0.0.{i}", "status": status,
            "os": "linux", "version": version, "serial": None, "status_reason": "", "hardware": None,
            "uptime": 1, "last_polled": None, "disabled": 0}


def port(i, d, name):
    return {"port_id": i, "device_id": d, "ifName": name, "ifAlias": name, "ifOperStatus": "up",
            "ifAdminStatus": "up", "ifSpeed": 1, "ifPhysAddress": "0200000000%02d" % i, "deleted": 0}


def link(a, ap, b, bp):
    return {"local_device_id": a, "local_port_id": ap, "remote_device_id": b, "remote_port_id": bp,
            "remote_hostname": "", "remote_port": "", "active": 1}


ln = {
    "devices": [dev(1, "core"), dev(2, "dist", status=0, version="2"), dev(3, "access", status=0)],
    "ports": [port(1, 1, "e1"), port(2, 2, "e1"), port(3, 2, "e2"), port(4, 3, "e1"), port(5, 3, "e2"), port(6, 1, "e2")],
    "links": [link(1, 1, 2, 2), link(2, 2, 1, 1), link(2, 3, 3, 4), link(3, 4, 2, 3)],
    "ips": [], "events": [], "alerts": [], "rules": 0,
    "fdb": [{"port_id": 5, "device_id": 3, "mac_address": "aabbccddeeff", "vlan": 10},
            {"port_id": 1, "device_id": 1, "mac_address": "aabbccddeeff", "vlan": 10}],
    "arp": [{"device_id": 1, "mac_address": "aabbccddeeff", "ipv4_address": "10.9.9.9"}],
}
nb = {
    "devices": [{"id": n, "name": name, "serial": "", "os_version": "1", "role": "core" if n == 1 else "switch", "vendor": "V",
                 "site": "S", "building": None, "floor": None} for n, name in ((1, "core"), (2, "dist"), (9, "gone"))]
    + [{"id": 50, "name": "ap1", "serial": "", "os_version": "", "role": "access-point", "vendor": "V", "site": "S",
        "building": "B", "floor": "F", "ap_mac": "aa:bb:cc:00:00:01", "uplink_switch": "dist"}],
    "interfaces": [{"id": 11, "device_id": 1, "name": "e1", "description": "e1"},
                   {"id": 12, "device_id": 1, "name": "e2", "description": "old"},
                   {"id": 21, "device_id": 2, "name": "e1", "description": "e1"},
                   {"id": 22, "device_id": 2, "name": "e2", "description": "e2"}],
    "cables": [{"id": 1, "ends": [12, 22]}],
}
state = {}
v = build(ln, nb, state, now=100)
nodes = {n["name"]: n for n in v["nodes"]}
assert len(v["links"]) == 2, "each LLDP link counted once"
assert nodes["dist"]["parent"] == 1 and nodes["access"]["parent"] == 2
assert nodes["dist"]["down_behind"] is None and nodes["access"]["down_behind"] == 2, "grouped under upstream"
kinds = {(r["device"], r["kind"]) for r in v["drift"]}
assert kinds == {("dist", "OS version"), ("access", "new device"), ("gone", "device not monitored"),
                 ("core", "description"), ("core", "cable not in NetBox"), ("core", "cable not seen")}, kinds
assert v["aps"] == [{"name": "ap1", "mac": "aa:bb:cc:00:00:01", "switch": "dist", "building": "B", "floor": "F"}]
assert all(n["name"] != "ap1" for n in v["devices"] + v["nodes"]), "an AP is inventory, not a monitored device"
later = build({**ln, "links": ln["links"][:2]}, nb, state, now=200)
assert [c["kind"] for c in later["changes"]] == ["lost link"]
assert all(r["first_seen"] == 100 for r in later["drift"] if r["kind"] == "OS version")
assert build(ln, None, {})["drift"] is None, "no NetBox must not read as no drift"
assert build(None, None, {})["devices"] == []

hit = trace(v, "10.9.9.9")
assert hit["hits"][0]["device"] == "access" and not hit["hits"][0]["uplink"], "access port first"
assert trace(v, "AA:BB:CC:DD:EE:FF")["ips"] == ["10.9.9.9"]
assert trace(v, "nonsense")["hits"] == []
print("ok")
