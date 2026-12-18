export interface LibreNMSDevice {
  device_id: number;
  hostname: string;
  sysName: string | null;
  ip: string;
  status: number | boolean;
  status_reason?: string | null;
  os: string | null;
  version: string | null;
  serial: string | null;
  hardware: string | null;
  uptime: number | null;
  last_polled: string | null;
  location?: string | null;
  disabled?: number | boolean;
}

export interface LibreNMSPort {
  port_id: number;
  device_id: number;
  ifName: string | null;
  ifAlias: string | null;
  ifOperStatus: string | null;
  ifAdminStatus: string | null;
  ifSpeed: number | null;
  ifPhysAddress: string | null;
  deleted?: number | boolean;
}

export interface LibreNMSLink {
  local_port_id: number;
  local_device_id: number;
  remote_port_id: number;
  remote_device_id: number;
  remote_hostname: string | null;
  remote_port: string | null;
  active?: number;
}

export interface LibreNMSIp {
  port_id: number;
  ipv4_address: string;
  ipv4_prefixlen?: number;
}

export interface LibreNMSEvent {
  event_id?: number;
  datetime: string;
  device_id: number;
  type?: string;
  severity: number;
  message: string;
}

export interface LibreNMSAlert {
  id: number;
  device_id: number;
  hostname: string;
  timestamp: string;
  severity: string;
  name: string;
  state: number;
}

export interface LibreNMSFdbEntry {
  port_id: number;
  device_id: number;
  mac_address: string;
  vlan: number | null;
}

export interface LibreNMSArpEntry {
  device_id: number;
  mac_address: string;
  ipv4_address: string;
}

export interface LibreNMSData {
  devices: LibreNMSDevice[];
  ports: LibreNMSPort[];
  links: LibreNMSLink[];
  ips: LibreNMSIp[];
  events: LibreNMSEvent[];
  alerts: LibreNMSAlert[];
  rules: number;
  fdb: LibreNMSFdbEntry[];
  arp: LibreNMSArpEntry[];
}

export interface NetBoxDevice {
  id: number;
  name: string;
  serial: string;
  os_version: string;
  role: string | null;
  vendor: string | null;
  site: string | null;
  site_id: number | null;
  location_id: number | null;
  building: string | null;
  floor: string | null;
  ap_mac: string;
  uplink_switch: string;
}

export interface NetBoxInterface {
  id: number;
  device_id: number;
  name: string;
  description: string;
}

export interface NetBoxCable {
  id: number;
  ends: number[];
}

export interface NetBoxLocation {
  id: number;
  name: string;
  parent: number | null;
  site_id: number | null;
}

export interface NetBoxData {
  devices: NetBoxDevice[];
  interfaces: NetBoxInterface[];
  cables: NetBoxCable[];
  locations: NetBoxLocation[];
}

export type NodeId = number | string;

export interface ModelNode {
  id: NodeId;
  name: string;
  ip?: string;
  mac?: string | null;
  status: string;
  since?: number | null;
  reason?: string;
  os?: string | null;
  version?: string;
  serial?: string;
  model?: string;
  uptime?: number | null;
  last_polled?: string | null;
  vendor?: string;
  role: string | null;
  building?: string | null;
  floor?: string | null;
  site?: string | null;
  nb_id?: number | null;
  site_id?: number | null;
  location_id?: number | null;
  parent?: NodeId | null;
  depth?: number;
  down_behind?: NodeId | null;
  suggested?: { id: number; why: string } | null;
}

export interface LinkRecord {
  a: NodeId;
  a_port: string | null;
  b: NodeId;
  b_port: string | null;
  a_port_id: number;
  b_port_id: number;
}

export interface DriftRecord {
  device: string;
  kind: string;
  subject: string;
  netbox: string | null;
  live: string | null;
  first_seen?: number;
}

export interface TopologyChange {
  at: number;
  kind: string;
  detail: string;
}

export interface AccessPointRecord {
  name: string;
  mac: string;
  switch: string;
  building: string | null;
  floor: string | null;
  nb_id: number;
  site_id: number | null;
  location_id: number | null;
  suggested?: { id: number; why: string } | null;
}

export interface CacheState {
  down_since?: Record<string, number>;
  drift_seen?: Record<string, number>;
  changes?: TopologyChange[];
  links?: string[];
}

export interface SourceStatus {
  ok: boolean;
  updated: number | null;
  error: string | null;
}

export interface BuiltView {
  devices: ModelNode[];
  nodes: ModelNode[];
  aps: AccessPointRecord[];
  locations: NetBoxLocation[];
  links: Array<{ a: NodeId; a_port: string | null; b: NodeId; b_port: string | null }>;
  drift: DriftRecord[] | null;
  alerts: Array<LibreNMSAlert & { device: string }>;
  rules: number;
  events: Array<LibreNMSEvent & { device: string }>;
  changes: TopologyChange[];
  detail: Record<
    number,
    {
      ports: Array<{
        name: string;
        alias: string;
        oper: string | null;
        admin: string | null;
        speed: number | null;
        mac: string | null;
      }>;
      events: Array<LibreNMSEvent & { device: string }>;
    }
  >;
  trace: {
    fdb: Array<{
      device: string | undefined;
      port: string | null | undefined;
      mac: string;
      vlan: number | null;
      uplink: boolean;
    }>;
    arp: Array<{
      mac: string;
      ip: string;
      device: string | undefined;
    }>;
    no_table: string[];
  };
  sources?: Record<string, SourceStatus>;
}

export const ROLE_RANK: Record<string, number> = {
  extranet: 0,
  dmz: 1,
  firewall: 2,
  "load-balancer": 3,
  core: 4,
  distribution: 5,
  access: 6,
  ap: 7,
};

export function macKey(s: string | null | undefined): string {
  return (s || "").toLowerCase().replace(/[^0-9a-f]/g, "");
}

function isPrintable(s: string | null | undefined): boolean {
  if (!s) return false;
  return /^[\x20-\x7e]+$/.test(s);
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function buildLinks(
  ln: LibreNMSData,
  ports: Map<number, LibreNMSPort>,
  nodes: Map<NodeId, ModelNode>,
): LinkRecord[] {
  const seen = new Set<string>();
  const links: LinkRecord[] = [];
  for (const l of ln.links) {
    if (l.active === 0) continue;
    const aDev = l.local_device_id;
    const aPort = ports.get(l.local_port_id)?.ifName ?? null;
    let bDev: NodeId = l.remote_device_id;
    const rp = ports.get(l.remote_port_id);
    const bPort = rp ? rp.ifName : isPrintable(l.remote_port) ? l.remote_port : null;
    if (!nodes.has(bDev)) {
      bDev = "x:" + (l.remote_hostname || "unknown");
    }
    if (!nodes.has(aDev)) continue;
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

export function isCable(link: { a_port: string | null; b_port: string | null }): boolean {
  const isMgmt = (p: string | null) => /^(eth0|mgmt|management)/i.test(String(p || ""));
  return !(isMgmt(link.a_port) && isMgmt(link.b_port));
}

export function buildTree(
  nodes: Map<NodeId, ModelNode>,
  links: Array<{ a: NodeId; b: NodeId }>,
): void {
  const near = new Map<NodeId, Set<NodeId>>();
  for (const n of nodes.keys()) near.set(n, new Set());
  for (const l of links) {
    near.get(l.a)?.add(l.b);
    near.get(l.b)?.add(l.a);
  }

  const topFirst = (a: NodeId, b: NodeId): number => {
    const na = nodes.get(a)!;
    const nb = nodes.get(b)!;
    const rankA = ROLE_RANK[na.role || ""] ?? 99;
    const rankB = ROLE_RANK[nb.role || ""] ?? 99;
    if (rankA !== rankB) return rankA - rankB;

    const reachCount = (id: NodeId, selfBldg: string | null | undefined) => {
      const set = new Set<string>();
      for (const m of near.get(id) || []) {
        const mb = nodes.get(m)?.building;
        if (mb && mb !== selfBldg) set.add(mb);
      }
      return set.size;
    };
    const reachA = reachCount(a, na.building);
    const reachB = reachCount(b, nb.building);
    if (reachA !== reachB) return reachB - reachA;

    const degA = near.get(a)?.size || 0;
    const degB = near.get(b)?.size || 0;
    if (degA !== degB) return degB - degA;

    return na.name.localeCompare(nb.name);
  };

  const done = new Set<NodeId>();
  for (const root of [...nodes.keys()].sort(topFirst)) {
    if (done.has(root)) continue;
    const queue: Array<[NodeId, NodeId | null, number]> = [[root, null, 0]];
    done.add(root);
    for (let i = 0; i < queue.length; i++) {
      const [n, parent, depth] = queue[i];
      const node = nodes.get(n)!;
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

export function groupDown(nodes: Map<NodeId, ModelNode>): void {
  for (const node of nodes.values()) {
    node.down_behind = null;
    if (node.status !== "down") continue;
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

export function buildDrift(
  devices: ModelNode[],
  ports: Map<number, LibreNMSPort>,
  links: LinkRecord[],
  nb: NetBoxData,
): DriftRecord[] {
  const out: DriftRecord[] = [];
  const add = (
    device: string,
    kind: string,
    netboxValue: string | null,
    liveValue: string | null,
    subject = "",
  ) => {
    out.push({ device, kind, subject, netbox: netboxValue, live: liveValue });
  };

  const byName = new Map(nb.devices.map((d) => [d.name, d]));
  const nbIfs = new Map<number, Map<string, NetBoxInterface>>();
  for (const i of nb.interfaces) {
    let map = nbIfs.get(i.device_id);
    if (!map) {
      map = new Map();
      nbIfs.set(i.device_id, map);
    }
    map.set(i.name, i);
  }

  const portMap = new Map<number, number>();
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
    const have = nbIfs.get(n.id) || new Map<string, NetBoxInterface>();
    const liveNames = new Set<string>();
    for (const p of ports.values()) {
      if (p.device_id !== d.id || !p.ifName) continue;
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

  const cabled = new Set(
    nb.cables.map((c) => {
      const [x, y] = c.ends;
      return x < y ? `${x}|${y}` : `${y}|${x}`;
    }),
  );
  const label = new Map(nb.interfaces.map((i) => [i.id, [i.device_id, i.name] as const]));
  const devName = new Map(nb.devices.map((d) => [d.id, d.name]));
  const end = (iid: number) => {
    const [dev, ifname] = label.get(iid)!;
    return `${devName.get(dev) || "?"} ${ifname}`;
  };

  const live = new Set<string>();
  for (const l of links) {
    const a = portMap.get(l.a_port_id);
    const b = portMap.get(l.b_port_id);
    if (a && b) {
      live.add(a < b ? `${a}|${b}` : `${b}|${a}`);
    }
  }

  const parsePair = (k: string) => k.split("|").map(Number) as [number, number];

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

  return out.sort(
    (a, b) =>
      a.device.localeCompare(b.device) ||
      a.kind.localeCompare(b.kind) ||
      a.subject.localeCompare(b.subject),
  );
}

export function suggest(
  item: { name: string; site_id?: number | null },
  placed: Array<{ name: string; site_id?: number | null; location_id?: number | null; building_id?: number | null }>,
  neighbour: { location_id?: number | null; site_id?: number | null } | null | undefined,
): { id: number; why: string } | null {
  const parts = (name: string) => name.toLowerCase().split(/[-_]/);
  const mine = parts(item.name);
  const sameSite = placed.filter((p) => p.site_id === item.site_id);

  for (const [n, field] of [
    [3, "location_id"],
    [1, "building_id"],
  ] as const) {
    const hits: number[] = [];
    for (const p of sameSite) {
      const val = p[field];
      const pParts = parts(p.name);
      if (
        val != null &&
        mine.length > n &&
        pParts.slice(0, n).every((seg, idx) => seg === mine[idx])
      ) {
        hits.push(val);
      }
    }
    if (hits.length) {
      const counts = new Map<number, number>();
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

function naturalPortCompare(a: string, b: string): number {
  const ta = a.split(/(\d+)/);
  const tb = b.split(/(\d+)/);
  const len = Math.min(ta.length, tb.length);
  for (let i = 0; i < len; i++) {
    if (ta[i] === tb[i]) continue;
    const na = /^\d+$/.test(ta[i]);
    const nb = /^\d+$/.test(tb[i]);
    if (na && nb) return Number(ta[i]) - Number(tb[i]);
    return ta[i].localeCompare(tb[i]);
  }
  return ta.length - tb.length;
}

export function build(
  lnInput: LibreNMSData | null,
  nb: NetBoxData | null,
  state: CacheState,
  now?: number,
): BuiltView {
  const ts = now ?? Date.now() / 1000;
  const lnOk = lnInput !== null;
  const ln: LibreNMSData = lnInput ?? {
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

  const ports = new Map<number, LibreNMSPort>();
  for (const p of ln.ports) {
    if (!p.deleted) ports.set(p.port_id, p);
  }
  const nbByName = new Map((nb?.devices ?? []).map((d) => [d.name, d]));
  const mgmtIpPort = new Map(ln.ips.map((i) => [i.ipv4_address, i.port_id]));

  if (!state.down_since) state.down_since = {};
  const downSince = state.down_since;
  const nodes = new Map<NodeId, ModelNode>();

  for (const d of ln.devices) {
    if (d.disabled) continue;
    const name = d.sysName || d.hostname;
    const n = nbByName.get(name);
    const status = d.status === 1 || d.status === true ? "up" : "down";
    if (status === "down") {
      if (downSince[name] === undefined) downSince[name] = ts;
    } else {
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

  let drift: DriftRecord[] | null = null;
  if (lnOk && nb !== null) {
    drift = buildDrift(devices, ports, links, nb);
    if (!state.drift_seen) state.drift_seen = {};
    const first = state.drift_seen;
    const keys = new Set<string>();
    for (const r of drift) {
      const key = `${r.device}|${r.kind}|${r.subject}`;
      keys.add(key);
      if (first[key] === undefined) first[key] = ts;
      r.first_seen = first[key];
    }
    for (const k of Object.keys(first)) {
      if (!keys.has(k)) delete first[k];
    }
  }

  if (!state.changes) state.changes = [];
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
      const added: TopologyChange[] = [];
      for (const x of current) {
        if (!prevSet.has(x)) added.push({ at: ts, kind: "new link", detail: x });
      }
      for (const x of state.links) {
        if (!currSet.has(x)) added.push({ at: ts, kind: "lost link", detail: x });
      }
      if (added.length) {
        changes.unshift(...added);
        if (changes.length > 200) changes.length = 200;
      }
    }
    state.links = current;
  }

  const aps: AccessPointRecord[] = (nb?.devices ?? [])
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
      building_id:
        (x.location_id != null ? parentOf.get(x.location_id) : null) ?? x.location_id,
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

  const detail: BuiltView["detail"] = {};
  for (const d of devices) {
    const devId = Number(d.id);
    const devPorts = [...ports.values()]
      .filter((p) => p.device_id === devId && p.ifName)
      .map((p) => ({
        name: p.ifName!,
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

  const linkPortIds = new Set<number>();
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

export function trace(view: BuiltView, query: string) {
  const q = query.trim().toLowerCase();
  const data = view.trace;
  const macMatch = /^([0-9a-f]{2}[:.-]?){5}[0-9a-f]{2}$|^([0-9a-f]{4}\.){2}[0-9a-f]{4}$/.test(q);
  const macs = new Set<string>(
    macMatch ? [macKey(q)] : data.arp.filter((a) => a.ip === q).map((a) => a.mac),
  );

  const seenHits = new Set<string>();
  const hits: Array<{
    device: string | undefined;
    port: string | null | undefined;
    vlan: number | null;
    mac: string;
    uplink: boolean;
  }> = [];

  for (const f of data.fdb) {
    if (!macs.has(f.mac)) continue;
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

  hits.sort(
    (a, b) =>
      Number(a.uplink) - Number(b.uplink) ||
      (a.device || "").localeCompare(b.device || "") ||
      (a.port || "").localeCompare(b.port || ""),
  );

  const ips = [...new Set(data.arp.filter((a) => macs.has(a.mac)).map((a) => a.ip))].sort();

  return {
    query: query.trim(),
    macs: [...macs].sort(),
    ips,
    hits,
    no_table: data.no_table,
  };
}
