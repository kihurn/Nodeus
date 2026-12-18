import type { LibreNMSData, NetBoxData } from "./model.js";

const SECRET_FIELDS = ["community", "authname", "authpass", "cryptopass"] as const;

export class SourceConfigError extends Error {
  missingKey: string;
  constructor(missingKey: string) {
    super(`not configured (${missingKey} missing)`);
    this.missingKey = missingKey;
  }
}

export class SourceHttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

function pick<T extends Record<string, unknown>, K extends keyof T>(
  rows: T[],
  fields: readonly K[],
): Array<Pick<T, K>> {
  return rows.map((r) => {
    const out = {} as Pick<T, K>;
    for (const k of fields) out[k] = r[k];
    return out;
  });
}

async function getJson(
  url: string,
  headers: Record<string, string>,
  optional = false,
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { ...headers, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) {
      if (optional && (res.status === 400 || res.status === 404)) {
        return {};
      }
      throw new SourceHttpError(res.status);
    }
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLibreNMS(): Promise<LibreNMSData> {
  const token = process.env.LIBRENMS_API_TOKEN;
  if (!token) throw new SourceConfigError("LIBRENMS_API_TOKEN");
  const base = (process.env.LIBRENMS_URL || "http://127.0.0.1:8000").replace(/\/+$/, "") + "/api/v0/";
  const auth = { "X-Auth-Token": token };

  const api = async <T>(path: string, key: string, optional = true): Promise<T[]> => {
    const data = await getJson(base + path, auth, optional);
    return (Array.isArray(data[key]) ? data[key] : []) as T[];
  };

  const rawDevices = await api<Record<string, unknown>>("devices", "devices", false);
  const secrets = new Set<string>();
  for (const d of rawDevices) {
    for (const k of SECRET_FIELDS) {
      const val = d[k];
      if (val && String(val).length > 3) secrets.add(String(val));
    }
  }
  const scrub = (text: unknown): string => {
    let s = typeof text === "string" ? text : String(text || "");
    for (const sec of secrets) s = s.split(sec).join("***");
    return s;
  };

  const rawEvents = await api<Record<string, unknown>>("logs/eventlog?limit=300&sortorder=DESC", "logs");
  const events = pick(rawEvents, ["event_id", "datetime", "device_id", "type", "severity", "message"]).map((e) => ({
    ...e,
    message: scrub(e.message),
  })) as LibreNMSData["events"];

  const portCols = [
    "port_id",
    "device_id",
    "ifName",
    "ifAlias",
    "ifOperStatus",
    "ifAdminStatus",
    "ifSpeed",
    "ifPhysAddress",
    "deleted",
  ] as const;

  const [ports, links, ips, alerts, rules, fdb, arp] = await Promise.all([
    api<Record<string, unknown>>("ports?columns=" + portCols.join(","), "ports", false),
    api<Record<string, unknown>>("resources/links", "links"),
    api<Record<string, unknown>>("resources/ip/addresses", "ip_addresses"),
    api<Record<string, unknown>>("alerts?state=1", "alerts"),
    api<Record<string, unknown>>("rules", "rules"),
    api<Record<string, unknown>>("resources/fdb", "ports_fdb"),
    api<Record<string, unknown>>("resources/ip/arp/all", "arp"),
  ]);

  return {
    devices: pick(rawDevices, [
      "device_id",
      "hostname",
      "sysName",
      "ip",
      "status",
      "status_reason",
      "os",
      "version",
      "serial",
      "hardware",
      "uptime",
      "last_polled",
      "location",
      "disabled",
    ]) as unknown as LibreNMSData["devices"],
    ports: pick(ports, portCols) as unknown as LibreNMSData["ports"],
    links: pick(links, [
      "local_port_id",
      "local_device_id",
      "remote_port_id",
      "remote_device_id",
      "remote_hostname",
      "remote_port",
      "active",
    ]) as unknown as LibreNMSData["links"],
    ips: pick(ips, ["port_id", "ipv4_address", "ipv4_prefixlen"]) as unknown as LibreNMSData["ips"],
    events,
    alerts: pick(alerts, [
      "id",
      "device_id",
      "hostname",
      "timestamp",
      "severity",
      "name",
      "state",
    ]) as unknown as LibreNMSData["alerts"],
    rules: rules.length,
    fdb: pick(fdb, ["port_id", "device_id", "mac_address", "vlan"]) as unknown as LibreNMSData["fdb"],
    arp: pick(arp, ["device_id", "mac_address", "ipv4_address"]) as unknown as LibreNMSData["arp"],
  };
}

export async function fetchNetBox(): Promise<NetBoxData> {
  const key = process.env.NETBOX_SUPERUSER_API_KEY;
  const tok = process.env.NETBOX_SUPERUSER_API_TOKEN;
  if (!key) throw new SourceConfigError("NETBOX_SUPERUSER_API_KEY");
  if (!tok) throw new SourceConfigError("NETBOX_SUPERUSER_API_TOKEN");

  const base = (process.env.NETBOX_URL || "http://127.0.0.1:8001").replace(/\/+$/, "") + "/api/";
  const auth = { Authorization: `Bearer nbt_${key}.${tok}` };

  const allOf = async (path: string): Promise<Array<Record<string, unknown>>> => {
    const out: Array<Record<string, unknown>> = [];
    let offset = 0;
    while (true) {
      const page = await getJson(`${base}${path}?limit=1000&offset=${offset}`, auth);
      const results = (Array.isArray(page.results) ? page.results : []) as Array<Record<string, unknown>>;
      out.push(...results);
      offset += results.length;
      if (!page.next || results.length === 0) return out;
    }
  };

  const getField = <T = string>(obj: unknown, field = "name"): T | null => {
    if (obj && typeof obj === "object" && field in obj) {
      return (obj as Record<string, unknown>)[field] as T;
    }
    return null;
  };

  const [places, rawDevices, rawInterfaces, rawCables] = await Promise.all([
    allOf("dcim/locations/"),
    allOf("dcim/devices/"),
    allOf("dcim/interfaces/"),
    allOf("dcim/cables/"),
  ]);

  const locMap = new Map<number, [string, string | null]>();
  for (const x of places) {
    locMap.set(Number(x.id), [String(x.name), getField<string>(x.parent)]);
  }

  const devices: NetBoxData["devices"] = rawDevices.map((d) => {
    const locId = getField<number>(d.location, "id");
    const [loc, parent] = (locId != null ? locMap.get(locId) : undefined) ?? [null, null];
    const cf = (d.custom_fields as Record<string, unknown> | undefined) || {};
    const dt = d.device_type as Record<string, unknown> | undefined;
    return {
      id: Number(d.id),
      name: String(d.name),
      serial: String(d.serial || ""),
      os_version: String(cf.os_version || ""),
      role: getField<string>(d.role, "slug"),
      vendor: getField<string>(dt?.manufacturer),
      site: getField<string>(d.site),
      site_id: getField<number>(d.site, "id"),
      location_id: locId,
      building: parent || loc,
      floor: parent ? loc : null,
      ap_mac: String(cf.ap_mac || ""),
      uplink_switch: String(cf.uplink_switch || ""),
    };
  });

  const interfaces: NetBoxData["interfaces"] = rawInterfaces.map((i) => ({
    id: Number(i.id),
    device_id: Number((i.device as Record<string, unknown>).id),
    name: String(i.name),
    description: String(i.description || ""),
  }));

  const cables: NetBoxData["cables"] = [];
  for (const c of rawCables) {
    const terms = [
      ...((c.a_terminations as Array<Record<string, unknown>>) || []),
      ...((c.b_terminations as Array<Record<string, unknown>>) || []),
    ];
    const ends = terms
      .filter((t) => t.object_type === "dcim.interface")
      .map((t) => Number(t.object_id));
    if (ends.length === 2) cables.push({ id: Number(c.id), ends });
  }

  return {
    devices,
    interfaces,
    cables,
    locations: places.map((x) => ({
      id: Number(x.id),
      name: String(x.name),
      parent: getField<number>(x.parent, "id"),
      site_id: getField<number>(x.site, "id"),
    })),
  };
}
