export const ROLE_RANK = {
    extranet: 0,
    dmz: 1,
    firewall: 2,
    "load-balancer": 3,
    core: 4,
    distribution: 5,
    access: 6,
    ap: 7,
};
export function macKey(s) {
    return (s || "").toLowerCase().replace(/[^0-9a-f]/g, "");
}
function isPrintable(s) {
    if (!s)
        return false;
    return /^[\x20-\x7e]+$/.test(s);
}
function pairKey(a, b) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
}
export function buildLinks(ln, ports, nodes) {
    const seen = new Set();
    const links = [];
    for (const l of ln.links) {
        if (l.active === 0)
            continue;
        const aDev = l.local_device_id;
        const aPort = ports.get(l.local_port_id)?.ifName ?? null;
        let bDev = l.remote_device_id;
        const rp = ports.get(l.remote_port_id);
        const bPort = rp ? rp.ifName : isPrintable(l.remote_port) ? l.remote_port : null;
        if (!nodes.has(bDev)) {
            bDev = "x:" + (l.remote_hostname || "unknown");
        }
        if (!nodes.has(aDev))
            continue;
        const endA = `${aDev}:${aPort ?? ""}`;
        const endB = `${bDev}:${bPort ?? ""}`;
        const key = pairKey(endA, endB);
        if (!seen.has(key)) {
            seen.add(key);
            links.push({
                a: aDev,
                a_port: aPort,
                b: bDev,
                b_port: bPort,
                a_port_id: l.local_port_id,
                b_port_id: l.remote_port_id,
            });
        }
    }
    return links;
}
export function isCable(link) {
    const isMgmt = (p) => /^(eth0|mgmt|management)/i.test(String(p || ""));
    return !(isMgmt(link.a_port) && isMgmt(link.b_port));
}
export function buildTree(nodes, links) {
    const near = new Map();
    for (const n of nodes.keys())
        near.set(n, new Set());
    for (const l of links) {
        near.get(l.a)?.add(l.b);
        near.get(l.b)?.add(l.a);
    }
    const topFirst = (a, b) => {
        const na = nodes.get(a);
        const nb = nodes.get(b);
        const rankA = ROLE_RANK[na.role || ""] ?? 99;
        const rankB = ROLE_RANK[nb.role || ""] ?? 99;
        if (rankA !== rankB)
            return rankA - rankB;
        const reachCount = (id, selfBldg) => {
            const set = new Set();
            for (const m of near.get(id) || []) {
                const mb = nodes.get(m)?.building;
                if (mb && mb !== selfBldg)
                    set.add(mb);
            }
            return set.size;
        };
        const reachA = reachCount(a, na.building);
        const reachB = reachCount(b, nb.building);
        if (reachA !== reachB)
            return reachB - reachA;
        const degA = near.get(a)?.size || 0;
        const degB = near.get(b)?.size || 0;
        if (degA !== degB)
            return degB - degA;
        return na.name.localeCompare(nb.name);
    };
    const done = new Set();
    for (const root of [...nodes.keys()].sort(topFirst)) {
        if (done.has(root))
            continue;
        const queue = [[root, null, 0]];
        done.add(root);
        for (let i = 0; i < queue.length; i++) {
            const [n, parent, depth] = queue[i];
            const node = nodes.get(n);
            node.parent = parent;
            node.depth = depth;
            const next = [...(near.get(n) || [])].filter((m) => !done.has(m)).sort(topFirst);
            for (const m of next) {
                done.add(m);
                queue.push([m, n, depth + 1]);
            }
        }
    }
}
export function groupDown(nodes) {
    for (const node of nodes.values()) {
        node.down_behind = null;
        if (node.status !== "down")
            continue;
        let p = node.parent ?? null;
        while (p !== null) {
            const parentNode = nodes.get(p);
            if (parentNode && parentNode.status === "down") {
                node.down_behind = p;
            }
            p = parentNode?.parent ?? null;
        }
    }
}
export function buildDrift(devices, ports, links, nb) {
    const out = [];
    const add = (device, kind, netboxValue, liveValue, subject = "") => {
        out.push({ device, kind, subject, netbox: netboxValue, live: liveValue });
    };
    const byName = new Map(nb.devices.map((d) => [d.name, d]));
    const nbIfs = new Map();
    for (const i of nb.interfaces) {
        let map = nbIfs.get(i.device_id);
        if (!map) {
            map = new Map();
            nbIfs.set(i.device_id, map);
        }
        map.set(i.name, i);
    }
    const portMap = new Map();
    for (const d of devices) {
        const n = byName.get(d.name);
        if (!n) {
            add(d.name, "new device", null, d.ip || null);
            continue;
        }
        if (n.os_version !== (d.version || "")) {
            add(d.name, "OS version", n.os_version, d.version || "");
        }
        if (n.serial !== (d.serial || "")) {
            add(d.name, "serial", n.serial, d.serial || "");
        }
        const have = nbIfs.get(n.id) || new Map();
        const liveNames = new Set();
        for (const p of ports.values()) {
            if (p.device_id !== d.id || !p.ifName)
                continue;
            const ifname = p.ifName;
            const alias = p.ifAlias || "";
            liveNames.add(ifname);
            const iface = have.get(ifname);
            if (!iface) {
                add(d.name, "interface not in NetBox", null, ifname, ifname);
                continue;
            }
            portMap.set(p.port_id, iface.id);
            if (iface.description !== alias) {
                add(d.name, "description", iface.description, alias, ifname);
            }
        }
        for (const ifname of [...have.keys()].filter((k) => !liveNames.has(k)).sort()) {
            add(d.name, "interface not live", ifname, null, ifname);
        }
    }
    const liveNamesAll = new Set(devices.map((d) => d.name));
    for (const name of [...byName.keys()]
        .filter((n) => !liveNamesAll.has(n) && byName.get(n)?.role !== "access-point")
        .sort()) {
        add(name, "device not monitored", name, null);
    }
    const cabled = new Set(nb.cables.map((c) => {
        const [x, y] = c.ends;
        return x < y ? `${x}|${y}` : `${y}|${x}`;
    }));
    const label = new Map(nb.interfaces.map((i) => [i.id, [i.device_id, i.name]]));
    const devName = new Map(nb.devices.map((d) => [d.id, d.name]));
    const end = (iid) => {
        const [dev, ifname] = label.get(iid);
        return `${devName.get(dev) || "?"} ${ifname}`;
    };
    const live = new Set();
    for (const l of links) {
        const a = portMap.get(l.a_port_id);
        const b = portMap.get(l.b_port_id);
        if (a && b) {
            live.add(a < b ? `${a}|${b}` : `${b}|${a}`);
        }
    }
    const parsePair = (k) => k.split("|").map(Number);
    for (const key of live) {
        if (!cabled.has(key)) {
            const [x, y] = parsePair(key);
            const [a, b] = [end(x), end(y)].sort();
            add(a.split(" ")[0], "cable not in NetBox", null, `${a} <-> ${b}`, `${a} <-> ${b}`);
        }
    }
    const mapped = new Set(portMap.values());
    for (const key of cabled) {
        if (!live.has(key)) {
            const [x, y] = parsePair(key);
            if (mapped.has(x) && mapped.has(y)) {
                const [a, b] = [end(x), end(y)].sort();
                add(a.split(" ")[0], "cable not seen", `${a} <-> ${b}`, null, `${a} <-> ${b}`);
            }
        }
    }
    return out.sort((a, b) => a.device.localeCompare(b.device) ||
        a.kind.localeCompare(b.kind) ||
        a.subject.localeCompare(b.subject));
}
export function suggest(item, placed, neighbour) {
    const parts = (name) => name.toLowerCase().split(/[-_]/);
    const mine = parts(item.name);
    const sameSite = placed.filter((p) => p.site_id === item.site_id);
    for (const [n, field] of [
        [3, "location_id"],
        [1, "building_id"],
    ]) {
        const hits = [];
        for (const p of sameSite) {
            const val = p[field];
            const pParts = parts(p.name);
            if (val != null &&
                mine.length > n &&
                pParts.slice(0, n).every((seg, idx) => seg === mine[idx])) {
                hits.push(val);
            }
        }
        if (hits.length) {
            const counts = new Map();
            let best = hits[0];
            let bestCount = 0;
            for (const h of hits) {
                const c = (counts.get(h) || 0) + 1;
                counts.set(h, c);
                if (c > bestCount) {
                    best = h;
                    bestCount = c;
                }
            }
            return { id: best, why: "name" };
        }
    }
    if (neighbour && neighbour.location_id != null && neighbour.site_id === item.site_id) {
        return { id: neighbour.location_id, why: "the switch it connects to" };
    }
    return null;
}
function naturalPortCompare(a, b) {
    const ta = a.split(/(\d+)/);
    const tb = b.split(/(\d+)/);
    const len = Math.min(ta.length, tb.length);
    for (let i = 0; i < len; i++) {
        if (ta[i] === tb[i])
            continue;
        const na = /^\d+$/.test(ta[i]);
        const nb = /^\d+$/.test(tb[i]);
        if (na && nb)
            return Number(ta[i]) - Number(tb[i]);
        return ta[i].localeCompare(tb[i]);
    }
    return ta.length - tb.length;
}
export function build(lnInput, nb, state, now) {
    const ts = now ?? Date.now() / 1000;
    const lnOk = lnInput !== null;
    const ln = lnInput ?? {
        devices: [],
        ports: [],
        links: [],
        ips: [],
        events: [],
        alerts: [],
        rules: 0,
        fdb: [],
        arp: [],
    };
    const ports = new Map();
    for (const p of ln.ports) {
        if (!p.deleted)
            ports.set(p.port_id, p);
    }
    const nbByName = new Map((nb?.devices ?? []).map((d) => [d.name, d]));
    const mgmtIpPort = new Map(ln.ips.map((i) => [i.ipv4_address, i.port_id]));
    if (!state.down_since)
        state.down_since = {};
    const downSince = state.down_since;
    const nodes = new Map();
    for (const d of ln.devices) {
        if (d.disabled)
            continue;
        const name = d.sysName || d.hostname;
        const n = nbByName.get(name);
        const status = d.status === 1 || d.status === true ? "up" : "down";
        if (status === "down") {
            if (downSince[name] === undefined)
                downSince[name] = ts;
        }
        else {
            delete downSince[name];
        }
        const mgmtPortId = mgmtIpPort.get(d.ip);
        const mgmt = mgmtPortId !== undefined ? ports.get(mgmtPortId) : undefined;
        nodes.set(d.device_id, {
            id: d.device_id,
            name,
            ip: d.ip,
            mac: mgmt?.ifPhysAddress ?? null,
            status,
            since: downSince[name] ?? null,
            reason: d.status_reason || "",
            os: d.os,
            version: d.version || "",
            serial: d.serial || "",
            model: d.hardware || "",
            uptime: d.uptime,
            last_polled: d.last_polled,
            vendor: n?.vendor || d.os || "unknown",
            role: n?.role ?? null,
            building: n?.building ?? null,
            floor: n?.floor ?? null,
            site: n?.site ?? null,
            nb_id: n?.id ?? null,
            site_id: n?.site_id ?? null,
            location_id: n?.location_id ?? null,
        });
    }
    const devices = [...nodes.values()];
    const links = buildLinks(ln, ports, nodes);
    for (const l of links) {
        if (!nodes.has(l.b)) {
            nodes.set(l.b, {
                id: l.b,
                name: String(l.b).slice(2),
                status: "unmonitored",
                role: null,
            });
        }
    }
    const cabled = links.filter(isCable);
    buildTree(nodes, cabled);
    groupDown(nodes);
    let drift = null;
    if (lnOk && nb !== null) {
        drift = buildDrift(devices, ports, links, nb);
        if (!state.drift_seen)
            state.drift_seen = {};
        const first = state.drift_seen;
        const keys = new Set();
        for (const r of drift) {
            const key = `${r.device}|${r.kind}|${r.subject}`;
            keys.add(key);
            if (first[key] === undefined)
                first[key] = ts;
            r.first_seen = first[key];
        }
        for (const k of Object.keys(first)) {
            if (!keys.has(k))
                delete first[k];
        }
    }
    if (!state.changes)
        state.changes = [];
    const changes = state.changes;
    if (lnOk) {
        const current = links
            .map((l) => {
            const a = `${nodes.get(l.a)?.name} ${l.a_port}`;
            const b = `${nodes.get(l.b)?.name} ${l.b_port}`;
            return a < b ? `${a} <-> ${b}` : `${b} <-> ${a}`;
        })
            .sort();
        if (state.links) {
            const prevSet = new Set(state.links);
            const currSet = new Set(current);
            const added = [];
            for (const x of current) {
                if (!prevSet.has(x))
                    added.push({ at: ts, kind: "new link", detail: x });
            }
            for (const x of state.links) {
                if (!currSet.has(x))
                    added.push({ at: ts, kind: "lost link", detail: x });
            }
            if (added.length) {
                changes.unshift(...added);
                if (changes.length > 200)
                    changes.length = 200;
            }
        }
        state.links = current;
    }
    const aps = (nb?.devices ?? [])
        .filter((d) => d.role === "access-point")
        .map((d) => ({
        name: d.name,
        mac: d.ap_mac || "",
        switch: d.uplink_switch || "",
        building: d.building,
        floor: d.floor,
        nb_id: d.id,
        site_id: d.site_id,
        location_id: d.location_id,
    }));
    const locations = nb?.locations ?? [];
    const parentOf = new Map(locations.map((x) => [x.id, x.parent]));
    const placed = [...devices, ...aps]
        .filter((x) => x.building)
        .map((x) => ({
        name: x.name,
        site_id: x.site_id,
        location_id: x.location_id,
        building_id: (x.location_id != null ? parentOf.get(x.location_id) : null) ?? x.location_id,
    }));
    const bySwitch = new Map(devices.map((d) => [d.name, d]));
    for (const x of [...devices, ...aps]) {
        if (!x.building && x.nb_id != null) {
            const near = "switch" in x ? bySwitch.get(x.switch) : x.parent != null ? nodes.get(x.parent) : null;
            x.suggested = suggest(x, placed, near);
        }
    }
    const names = new Map(devices.map((n) => [Number(n.id), n.name]));
    const events = ln.events.map((e) => ({ ...e, device: names.get(e.device_id) || "" }));
    const alerts = ln.alerts.map((a) => ({
        ...a,
        device: names.get(a.device_id) || a.hostname,
    }));
    const detail = {};
    for (const d of devices) {
        const devId = Number(d.id);
        const devPorts = [...ports.values()]
            .filter((p) => p.device_id === devId && p.ifName)
            .map((p) => ({
            name: p.ifName,
            alias: p.ifAlias && p.ifAlias !== p.ifName ? p.ifAlias : "",
            oper: p.ifOperStatus,
            admin: p.ifAdminStatus,
            speed: p.ifSpeed,
            mac: p.ifPhysAddress,
        }))
            .sort((a, b) => naturalPortCompare(a.name, b.name));
        detail[devId] = {
            ports: devPorts,
            events: events.filter((e) => e.device_id === devId).slice(0, 30),
        };
    }
    const linkPortIds = new Set();
    for (const l of links) {
        linkPortIds.add(l.a_port_id);
        linkPortIds.add(l.b_port_id);
    }
    const fdbDeviceIds = new Set(ln.fdb.map((f) => f.device_id));
    return {
        devices,
        nodes: [...nodes.values()],
        aps,
        locations,
        links: cabled.map((l) => ({
            a: l.a,
            a_port: l.a_port,
            b: l.b,
            b_port: l.b_port,
        })),
        drift,
        alerts,
        rules: ln.rules,
        events,
        changes,
        detail,
        trace: {
            fdb: ln.fdb.map((f) => ({
                device: names.get(f.device_id),
                port: ports.get(f.port_id)?.ifName,
                mac: macKey(f.mac_address),
                vlan: f.vlan,
                uplink: linkPortIds.has(f.port_id),
            })),
            arp: ln.arp.map((a) => ({
                mac: macKey(a.mac_address),
                ip: a.ipv4_address,
                device: names.get(a.device_id),
            })),
            no_table: devices
                .filter((d) => !fdbDeviceIds.has(Number(d.id)))
                .map((d) => d.name)
                .sort(),
        },
    };
}
export function trace(view, query) {
    const q = query.trim().toLowerCase();
    const data = view.trace;
    const macMatch = /^([0-9a-f]{2}[:.-]?){5}[0-9a-f]{2}$|^([0-9a-f]{4}\.){2}[0-9a-f]{4}$/.test(q);
    const macs = new Set(macMatch ? [macKey(q)] : data.arp.filter((a) => a.ip === q).map((a) => a.mac));
    const seenHits = new Set();
    const hits = [];
    for (const f of data.fdb) {
        if (!macs.has(f.mac))
            continue;
        const key = `${f.device ?? ""}|${f.port ?? ""}|${f.vlan ?? ""}|${f.mac}|${f.uplink}`;
        if (!seenHits.has(key)) {
            seenHits.add(key);
            hits.push({
                device: f.device,
                port: f.port,
                vlan: f.vlan,
                mac: f.mac,
                uplink: f.uplink,
            });
        }
    }
    hits.sort((a, b) => Number(a.uplink) - Number(b.uplink) ||
        (a.device || "").localeCompare(b.device || "") ||
        (a.port || "").localeCompare(b.port || ""));
    const ips = [...new Set(data.arp.filter((a) => macs.has(a.mac)).map((a) => a.ip))].sort();
    return {
        query: query.trim(),
        macs: [...macs].sort(),
        ips,
        hits,
        no_table: data.no_table,
    };
}
