"""Combine LibreNMS (live) and NetBox (intended) into the view the dashboard and CLI read. Pure functions."""
import re
import time

# Top of the network first. Devices with these NetBox role slugs anchor the topology.
ROLE_RANK = {"extranet": 0, "dmz": 1, "firewall": 2, "load-balancer": 3, "core": 4,
             "distribution": 5, "access": 6, "ap": 7}


def mac_key(s):
    return re.sub(r"[^0-9a-f]", "", (s or "").lower())


def build_links(ln, ports, nodes):
    """One entry per physical link. LLDP reports each link from both ends."""
    seen, links = {}, []
    for l in ln["links"]:
        if l.get("active") == 0:
            continue
        a_dev, a_port = l["local_device_id"], ports.get(l["local_port_id"], {}).get("ifName")
        b_dev, rp = l["remote_device_id"], ports.get(l["remote_port_id"])
        # remote_port is a raw LLDP string and can be binary junk; prefer the port we already know.
        b_port = rp["ifName"] if rp else (l["remote_port"] if str(l["remote_port"]).isprintable() else None)
        if b_dev not in nodes:
            b_dev = "x:" + (l["remote_hostname"] or "unknown")
        if a_dev not in nodes:
            continue
        key = frozenset(((a_dev, a_port), (b_dev, b_port)))
        if key not in seen:
            seen[key] = True
            links.append({"a": a_dev, "a_port": a_port, "b": b_dev, "b_port": b_port,
                          "a_port_id": l["local_port_id"], "b_port_id": l["remote_port_id"]})
    return links


def is_cable(link):
    """False for a neighbour seen port-to-port over management interfaces.

    shortcut: those share one flat bridge in the lab; drift still compares them, the topology does not draw them.
    """
    return not all(str(link[p]).lower().startswith(("eth0", "mgmt", "management")) for p in ("a_port", "b_port"))


def build_tree(nodes, links):
    """Set parent and depth on every node: breadth-first from the top of the network."""
    near = {n: set() for n in nodes}
    for l in links:
        near[l["a"]].add(l["b"])
        near[l["b"]].add(l["a"])

    def top_first(n):
        rank = ROLE_RANK.get(nodes[n].get("role"), 99)
        # a core feeds other buildings; a big building's own distribution switch only has many links
        reach = {nodes[m].get("building") for m in near[n]} - {nodes[n].get("building"), None}
        return (rank, -len(reach), -len(near[n]), nodes[n]["name"])

    done = set()
    for root in sorted(nodes, key=top_first):
        if root in done:
            continue
        queue = [(root, None, 0)]
        done.add(root)
        for n, parent, depth in queue:  # queue grows while we walk it
            nodes[n]["parent"], nodes[n]["depth"] = parent, depth
            for m in sorted(near[n] - done, key=top_first):
                done.add(m)
                queue.append((m, n, depth + 1))


def group_down(nodes):
    """A down device below another down device belongs to the upstream one."""
    for n, node in nodes.items():
        node["down_behind"] = None
        if node["status"] != "down":
            continue
        p = node["parent"]
        while p is not None:
            if nodes[p]["status"] == "down":
                node["down_behind"] = p
            p = nodes[p]["parent"]


def build_drift(devices, ports, links, nb):
    """NetBox (intended) against LibreNMS (live), as records. Same rules as sync/librenms_to_netbox.py.

    shortcut: the rules live in two places; move sync onto this function when sync needs records too.
    """
    out = []

    def add(device, kind, netbox_value, live_value, subject=""):
        out.append({"device": device, "kind": kind, "subject": subject,
                    "netbox": netbox_value, "live": live_value})

    by_name = {d["name"]: d for d in nb["devices"]}
    nb_ifs = {}
    for i in nb["interfaces"]:
        nb_ifs.setdefault(i["device_id"], {})[i["name"]] = i
    port_map = {}  # LibreNMS port_id -> NetBox interface id
    for d in devices:
        n = by_name.get(d["name"])
        if not n:
            add(d["name"], "new device", None, d["ip"])
            continue
        for kind, key, live in (("OS version", "os_version", d["version"]), ("serial", "serial", d["serial"])):
            if n[key] != (live or ""):
                add(d["name"], kind, n[key], live or "")
        have, live_names = nb_ifs.get(n["id"], {}), set()
        for p in (p for p in ports.values() if p["device_id"] == d["id"] and p["ifName"]):
            ifname, alias = p["ifName"], p["ifAlias"] or ""
            live_names.add(ifname)
            i = have.get(ifname)
            if not i:
                add(d["name"], "interface not in NetBox", None, ifname, ifname)
                continue
            port_map[p["port_id"]] = i["id"]
            if i["description"] != alias:
                add(d["name"], "description", i["description"], alias, ifname)
        for ifname in sorted(set(have) - live_names):
            add(d["name"], "interface not live", ifname, None, ifname)
    live_names_all = {d["name"] for d in devices}
    # Access points are inventory only: nothing polls them, so their absence is not drift.
    for name in sorted(n for n in set(by_name) - live_names_all if by_name[n].get("role") != "access-point"):
        add(name, "device not monitored", name, None)

    cabled = {frozenset(c["ends"]) for c in nb["cables"]}
    label = {i["id"]: (i["device_id"], i["name"]) for i in nb["interfaces"]}
    dev_name = {d["id"]: d["name"] for d in nb["devices"]}

    def end(iid):
        dev, ifname = label[iid]
        return f"{dev_name.get(dev, '?')} {ifname}"

    live = set()
    for l in links:
        a, b = port_map.get(l["a_port_id"]), port_map.get(l["b_port_id"])
        if a and b:
            live.add(frozenset((a, b)))
    for pair in live - cabled:
        a, b = sorted(end(x) for x in pair)
        add(a.split(" ")[0], "cable not in NetBox", None, f"{a} <-> {b}", f"{a} <-> {b}")
    mapped = set(port_map.values())
    for pair in cabled - live:
        if pair <= mapped:
            a, b = sorted(end(x) for x in pair)
            add(a.split(" ")[0], "cable not seen", f"{a} <-> {b}", None, f"{a} <-> {b}")
    return sorted(out, key=lambda r: (r["device"], r["kind"], r["subject"]))


def suggest(item, placed, neighbour):
    """Where an unplaced device probably belongs. Only ever a pre-filled choice: a person confirms it.

    shortcut: guesses from names shaped like nb-level_3-..., then from the switch it hangs off;
    use the agreed building code table once there is one.
    """
    def parts(name):
        return re.split(r"[-_]", name.lower())

    mine = parts(item["name"])
    same_site = [p for p in placed if p["site_id"] == item["site_id"]]
    for n, field in ((3, "location_id"), (1, "building_id")):
        hits = [p[field] for p in same_site if len(mine) > n and parts(p["name"])[:n] == mine[:n] and p[field]]
        if hits:
            return {"id": max(set(hits), key=hits.count), "why": "name"}
    if neighbour and neighbour.get("location_id") and neighbour.get("site_id") == item["site_id"]:
        return {"id": neighbour["location_id"], "why": "the switch it connects to"}
    return None


def build(ln, nb, state, now=None):
    """ln/nb: last good data from each source, or None. state: dict kept between refreshes (mutated)."""
    now = now or time.time()
    ln_ok = ln is not None
    ln = ln or {"devices": [], "ports": [], "links": [], "ips": [], "events": [], "alerts": [],
                "rules": 0, "fdb": [], "arp": []}
    ports = {p["port_id"]: p for p in ln["ports"] if not p.get("deleted")}
    nb_by_name = {d["name"]: d for d in (nb or {}).get("devices", [])}

    mgmt_ip_port = {i["ipv4_address"]: i["port_id"] for i in ln["ips"]}
    nodes, down_since = {}, state.setdefault("down_since", {})
    for d in ln["devices"]:
        if d.get("disabled"):
            continue
        name = d["sysName"] or d["hostname"]
        n = nb_by_name.get(name, {})
        status = "up" if d["status"] in (1, True) else "down"
        if status == "down":
            down_since.setdefault(name, now)
        else:
            down_since.pop(name, None)
        mgmt = ports.get(mgmt_ip_port.get(d["ip"]), {})
        nodes[d["device_id"]] = {
            "id": d["device_id"], "name": name, "ip": d["ip"], "mac": mgmt.get("ifPhysAddress"),
            "status": status, "since": down_since.get(name), "reason": d.get("status_reason") or "",
            "os": d["os"], "version": d["version"] or "", "serial": d["serial"] or "",
            "model": d["hardware"] or "", "uptime": d["uptime"], "last_polled": d["last_polled"],
            "vendor": n.get("vendor") or d["os"] or "unknown", "role": n.get("role"),
            "building": n.get("building"), "floor": n.get("floor"), "site": n.get("site"),
            "nb_id": n.get("id"), "site_id": n.get("site_id"), "location_id": n.get("location_id"),
        }
    devices = list(nodes.values())

    links = build_links(ln, ports, nodes)
    for l in links:
        if l["b"] not in nodes:
            nodes[l["b"]] = {"id": l["b"], "name": l["b"][2:], "status": "unmonitored", "role": None}
    cabled = [l for l in links if is_cable(l)]
    build_tree(nodes, cabled)
    group_down(nodes)

    drift = None  # None means "cannot compare", which is not the same as "no drift"
    if ln_ok and nb is not None:
        drift = build_drift(devices, ports, links, nb)
        first = state.setdefault("drift_seen", {})
        keys = []
        for r in drift:
            keys.append("|".join((r["device"], r["kind"], r["subject"])))
            r["first_seen"] = first.setdefault(keys[-1], now)
        for k in set(first) - set(keys):
            del first[k]

    # Topology changes since the last refresh.
    changes = state.setdefault("changes", [])
    if ln_ok:
        current = sorted(" <-> ".join(sorted((f"{nodes[l['a']]['name']} {l['a_port']}",
                                              f"{nodes[l['b']]['name']} {l['b_port']}"))) for l in links)
        if "links" in state:
            for what, items in (("new link", set(current) - set(state["links"])),
                                ("lost link", set(state["links"]) - set(current))):
                changes[:0] = [{"at": now, "kind": what, "detail": x} for x in sorted(items)]
            del changes[200:]
        state["links"] = current

    aps = [{"name": d["name"], "mac": d.get("ap_mac", ""), "switch": d.get("uplink_switch", ""),
            "building": d.get("building"), "floor": d.get("floor"), "nb_id": d.get("id"),
            "site_id": d.get("site_id"), "location_id": d.get("location_id")}
           for d in (nb or {}).get("devices", []) if d.get("role") == "access-point"]
    locations = (nb or {}).get("locations", [])
    parent_of = {x["id"]: x["parent"] for x in locations}
    placed = [{**x, "building_id": parent_of.get(x["location_id"]) or x["location_id"]}
              for x in devices + aps if x["building"]]
    by_switch = {d["name"]: d for d in devices}
    for x in devices + aps:
        if not x["building"] and x["nb_id"] is not None:
            near = by_switch.get(x["switch"]) if "switch" in x else nodes.get(x["parent"])
            x["suggested"] = suggest(x, placed, near)

    names = {n["id"]: n["name"] for n in devices}
    events = [{**e, "device": names.get(e["device_id"], "")} for e in ln["events"]]
    alerts = [{**a, "device": names.get(a["device_id"], a["hostname"])} for a in ln["alerts"]]

    detail = {}
    for d in devices:
        detail[d["id"]] = {
            "ports": sorted(({"name": p["ifName"], "alias": p["ifAlias"] if p["ifAlias"] != p["ifName"] else "",
                              "oper": p["ifOperStatus"], "admin": p["ifAdminStatus"],
                              "speed": p["ifSpeed"], "mac": p["ifPhysAddress"]}
                             for p in ports.values() if p["device_id"] == d["id"] and p["ifName"]),
                            key=lambda p: [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", p["name"])]),
            "events": [e for e in events if e["device_id"] == d["id"]][:30],
        }

    return {
        "devices": devices, "nodes": list(nodes.values()),
        "aps": aps, "locations": locations,
        "links": [{k: l[k] for k in ("a", "a_port", "b", "b_port")} for l in cabled],
        "drift": drift, "alerts": alerts, "rules": ln["rules"], "events": events,
        "changes": changes, "detail": detail,
        "trace": {"fdb": [{"device": names.get(f["device_id"]), "port": ports.get(f["port_id"], {}).get("ifName"),
                           "mac": mac_key(f["mac_address"]), "vlan": f["vlan"],
                           "uplink": any(f["port_id"] in (l["a_port_id"], l["b_port_id"]) for l in links)}
                          for f in ln["fdb"]],
                  "arp": [{"mac": mac_key(a["mac_address"]), "ip": a["ipv4_address"],
                           "device": names.get(a["device_id"])} for a in ln["arp"]],
                  "no_table": sorted(d["name"] for d in devices
                                     if not any(f["device_id"] == d["id"] for f in ln["fdb"]))},
    }


def trace(view, query):
    """MAC or IP -> the switch ports that have learnt it, access ports first."""
    q, data = query.strip().lower(), view["trace"]
    mac = mac_key(q) if re.fullmatch(r"([0-9a-f]{2}[:.-]?){5}[0-9a-f]{2}|([0-9a-f]{4}\.){2}[0-9a-f]{4}", q) else None
    if mac:
        macs = {mac}
    else:
        macs = {a["mac"] for a in data["arp"] if a["ip"] == q}
    hits = {(f["device"], f["port"], f["vlan"], f["mac"], f["uplink"]) for f in data["fdb"] if f["mac"] in macs}
    return {
        "query": query.strip(), "macs": sorted(macs),
        "ips": sorted({a["ip"] for a in data["arp"] if a["mac"] in macs}),
        "hits": [dict(zip(("device", "port", "vlan", "mac", "uplink"), h))
                 for h in sorted(hits, key=lambda h: (h[4], h[0] or "", h[1] or ""))],
        "no_table": data["no_table"],
    }
