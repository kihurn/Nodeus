import crypto from "node:crypto";
import { db } from "./db.js";
import { listManagedDevices, type ManagedDeviceRow } from "./discovery/db.js";
import { reloadBackupList } from "./configs.js";
import { UpstreamError } from "./hardening.js";
import { listLiveDevices, type LiveDevice } from "./collector.js";
import { validateSeedIp } from "./discovery/cidr-guard.js";

/**
 * NetBox is the record of what should exist. Nodeus imports devices from it, adds the ones an
 * engineer approved or prepared here, and reports differences. It never overwrites a NetBox value.
 */
const URL_BASE = (process.env.NETBOX_URL || "").trim().replace(/\/+$/, "");
const TOKEN = (process.env.NETBOX_TOKEN || "").trim();
const SITE = (process.env.NETBOX_SITE || "Lab").trim();

export const netboxConfigured = Boolean(URL_BASE && TOKEN);

if (!db.prepare(`SELECT 1 FROM pragma_table_info('managed_devices') WHERE name = 'netbox_id'`).get()) {
  db.exec(`ALTER TABLE managed_devices ADD COLUMN netbox_id INTEGER`);
}

// Set when Nodeus made the record. Undoing a batch leaves records alone that were there before.
if (!db.prepare(`SELECT 1 FROM pragma_table_info('managed_devices') WHERE name = 'netbox_added'`).get()) {
  db.exec(`ALTER TABLE managed_devices ADD COLUMN netbox_added INTEGER`);
}

export interface NbDevice {
  id: number;
  status?: { value: string };
  name: string | null;
  serial: string;
  role: { slug: string };
  device_type: { model: string };
  platform: { slug: string } | null;
  location: { id: number; name: string } | null;
  primary_ip4: { address: string } | null;
  custom_fields: Record<string, unknown>;
}

export interface RecordDifference {
  id: string;
  deviceId: string | null;
  hostname: string;
  title: string;
  recorded: string;
  found: string;
  at: string;
}

type Fetcher = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

const netboxFetch: Fetcher = async (path, method = "GET", body) => {
  let res: Response;
  try {
    res = await fetch(path.startsWith("http") ? path : `${URL_BASE}/api/${path}`, {
      method,
      headers: {
        authorization: `${TOKEN.startsWith("nbt_") ? "Bearer" : "Token"} ${TOKEN}`,
        accept: "application/json",
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new UpstreamError("NetBox does not answer.");
  }
  if (!res.ok) {
    throw new UpstreamError(`NetBox refused ${method} (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  return (await res.json()) as never;
};

export const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown";

async function ensure(
  nb: Fetcher,
  path: string,
  match: Record<string, string | number>,
  create: object,
): Promise<number> {
  const query = new URLSearchParams(Object.entries(match).map(([k, v]) => [k, String(v)]));
  const found = await nb<{ results: Array<{ id: number }> }>(`${path}?${query}`);
  return found.results[0]?.id ?? (await nb<{ id: number }>(path, "POST", create)).id;
}

const floorName = (floor: string) =>
  floor === "G" ? "Ground" : floor === "LG" ? "Lower Ground" : `Level ${floor}`;

/** Adds one device with its management address. Same building and floor layout as sync/. */
export async function addToNetbox(d: LiveDevice, nb: Fetcher = netboxFetch): Promise<number> {
  const site = await ensure(nb, "dcim/sites/", { slug: slug(SITE) }, { name: SITE, slug: slug(SITE) });
  const maker = d.vendor.split("_")[0];
  const manufacturer = await ensure(nb, "dcim/manufacturers/", { slug: slug(maker) }, {
    name: maker[0].toUpperCase() + maker.slice(1),
    slug: slug(maker),
  });
  const model = d.model || `${maker} switch`;
  const device_type = await ensure(nb, "dcim/device-types/", { slug: slug(model) }, {
    manufacturer,
    model,
    slug: slug(model),
  });
  const role = await ensure(nb, "dcim/device-roles/", { slug: slug(d.role) }, {
    name: d.role[0].toUpperCase() + d.role.slice(1),
    slug: slug(d.role),
    color: "2196f3",
  });
  const platform = await ensure(nb, "dcim/platforms/", { slug: slug(d.vendor) }, {
    name: d.vendor,
    slug: slug(d.vendor),
  });
  let location: number | undefined;
  if (d.building) {
    const b = d.building;
    location = await ensure(nb, "dcim/locations/", { site_id: site, slug: slug(b) }, {
      site,
      name: b,
      slug: slug(b),
    });
    if (d.floor) {
      const f = floorName(d.floor);
      location = await ensure(nb, "dcim/locations/", { site_id: site, slug: slug(`${b} ${f}`) }, {
        site,
        parent: location,
        name: f,
        slug: slug(`${b} ${f}`),
      });
    }
  }
  // The same name was retired earlier: this is its replacement, so the record comes back to life
  const retired = await nb<{ results: Array<{ id: number }> }>(
    `dcim/devices/?${new URLSearchParams({ name: d.hostname, site: slug(SITE), status: "decommissioning" })}`,
  );
  const old = retired.results[0]?.id;
  const { id } = await nb<{ id: number }>(old ? `dcim/devices/${old}/` : "dcim/devices/", old ? "PATCH" : "POST", {
    status: "active",
    name: d.hostname,
    site,
    role,
    device_type,
    platform,
    location,
    serial: d.chassis_serial ?? "",
    comments: d.manual_notes ?? "",
  });
  const iface = await ensure(nb, "dcim/interfaces/", { device_id: id, name: "management" }, {
    device: id,
    name: "management",
    type: "virtual",
  });
  const address = `${d.mgmt_ip}/32`;
  const ip = await ensure(nb, "ipam/ip-addresses/", { address, interface_id: iface }, {
    address,
    assigned_object_type: "dcim.interface",
    assigned_object_id: iface,
  });
  await nb(`dcim/devices/${id}/`, "PATCH", { primary_ip4: ip });
  return id;
}

/** Differences between the record and what SSH reads from the switch. */
export function compareRecord(record: NbDevice, live: LiveDevice): RecordDifference[] {
  const out: RecordDifference[] = [];
  const at = live.health?.last_ssh_at ?? "";
  const check = (field: string, title: string, recorded: string | null | undefined, found: string | null | undefined) => {
    if (recorded && found && recorded.trim().toLowerCase() !== found.trim().toLowerCase()) {
      out.push({ id: `${live.id}-${field}`, deviceId: live.id, hostname: live.hostname, title, recorded, found, at });
    }
  };
  check("name", "Name is different on the switch", record.name, live.facts?.hostname ?? null);
  check("serial", "Serial number is different (was the switch replaced?)", record.serial, live.facts?.serial ?? null);
  check("model", "Model is different", record.device_type.model, live.facts?.model ?? null);
  check("ip", "Management address is different", record.primary_ip4?.address.split("/")[0], live.mgmt_ip);
  return out;
}

export interface NetboxSyncState {
  configured: boolean;
  site: string;
  at: string | null;
  error: string | null;
  differences: RecordDifference[];
}

export const netboxState: NetboxSyncState = {
  configured: netboxConfigured,
  site: SITE,
  at: null,
  error: null,
  differences: [],
};

const ROLES = new Set(["router", "firewall", "load_balancer", "core", "distribution", "access", "wlc", "ap"]);
const PLATFORM_VENDOR: Record<string, string> = {
  srlinux: "nokia_srl",
  "nokia-srl": "nokia_srl",
  linux: "linux",
  vrp: "huawei_vrp",
  "huawei-vrp": "huawei_vrp",
  "dell-os10": "dell_os10",
  os10: "dell_os10",
  "aruba-aoscx": "aruba_aoscx",
  "cisco-iosxe": "cisco_iosxe",
  iosxe: "cisco_iosxe",
};

function importDevice(r: NbDevice): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO managed_devices
       (id, hostname, mgmt_ip, chassis_serial, vendor, model, role, status, source, netbox_id, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, 'unknown', 'netbox', ?, ?, ?)`,
  ).run(
    `dev-${crypto.randomUUID()}`,
    r.name,
    r.primary_ip4!.address.split("/")[0],
    PLATFORM_VENDOR[r.platform?.slug ?? ""] ?? "unknown",
    r.device_type.model,
    ROLES.has(r.role.slug.replace("-", "_")) ? r.role.slug.replace("-", "_") : "access",
    r.id,
    now,
    now,
  );
}

/** Marks the record as no longer in use. The record itself stays, for history. */
export async function retireInNetbox(netboxId: number, nb: Fetcher = netboxFetch): Promise<void> {
  try {
    await nb(`dcim/devices/${netboxId}/`, "PATCH", { status: "decommissioning" });
  } catch (err) {
    // Already deleted in NetBox: nothing left to mark
    if (!(err instanceof UpstreamError && err.message.includes("(HTTP 404)"))) throw err;
  }
}

/** Switches of this batch whose NetBox record was not made by Nodeus: the next sync imports them again. */
export function keptInNetbox(batchId: string): string[] {
  return (
    db
      .prepare(
        `SELECT hostname FROM managed_devices WHERE approved_batch_id = ? AND netbox_id IS NOT NULL AND netbox_added IS NOT 1`,
      )
      .all(batchId) as Array<{ hostname: string }>
  ).map((d) => d.hostname);
}

/** Before a batch is undone: without this the next sync would import the records Nodeus made for it. */
export async function retireBatchInNetbox(batchId: string, nb: Fetcher = netboxFetch): Promise<void> {
  // A sync already under way could still add these switches back
  await running;
  const rows = db
    .prepare(
      `SELECT d.netbox_id FROM managed_devices d JOIN discovery_batches b ON b.id = d.approved_batch_id
       WHERE b.id = ? AND b.status = 'committed' AND d.netbox_added = 1`,
    )
    .all(batchId) as Array<{ netbox_id: number }>;
  for (const row of rows) await retireInNetbox(row.netbox_id, nb);
}

let running: Promise<void> | null = null;

export function syncNetbox(nb: Fetcher = netboxFetch): Promise<void> {
  running ??= doSync(nb).finally(() => {
    running = null;
  });
  return running;
}

async function doSync(nb: Fetcher): Promise<void> {
  try {
    const records: NbDevice[] = [];
    let next: string | null = `dcim/devices/?site=${slug(SITE)}&limit=200`;
    while (next) {
      const page: { results: NbDevice[]; next: string | null } = await nb(next);
      records.push(...page.results);
      // NetBox builds "next" from its own idea of its address; keep only the query
      next = page.next ? `dcim/devices/?${page.next.split("?")[1]}` : null;
    }
    // Only active records are imported and compared. The others still count as "already recorded".
    const usable = records.filter(
      (r) => (r.status?.value ?? "active") === "active" && r.name && r.primary_ip4,
    );
    const address = (r: NbDevice) => r.primary_ip4?.address.split("/")[0];
    const match = (r: NbDevice, rows: ManagedDeviceRow[]) =>
      rows.find((d) => (d as ManagedDeviceRow & { netbox_id: number | null }).netbox_id === r.id) ??
      // A retired record is free for a replacement of the same name or address
      (r.status?.value === "decommissioning"
        ? undefined
        : (rows.find((d) => d.hostname.toLowerCase() === r.name?.toLowerCase()) ??
          // An inactive record must not claim another switch that took over its address
          ((r.status?.value ?? "active") === "active"
            ? rows.find((d) => d.mgmt_ip === address(r))
            : undefined)));

    const problems: string[] = [];
    let rows = listManagedDevices();
    for (const r of usable) {
      const hit = match(r, rows);
      if (hit) db.prepare(`UPDATE managed_devices SET netbox_id = ? WHERE id = ?`).run(r.id, hit.id);
      else if (validateSeedIp(address(r)!).ok) importDevice(r);
      else problems.push(`${r.name} was not imported: ${address(r)} is not a private address.`);
    }
    rows = listManagedDevices();
    const linked = new Set(records.map((r) => match(r, rows)?.id));
    const live = listLiveDevices();
    const missing = live.filter((d) => !linked.has(d.id));
    let added = 0;
    for (const d of missing) {
      // One record NetBox refuses must not hold back the others
      try {
        const id = await addToNetbox(d, nb);
        db.prepare(`UPDATE managed_devices SET netbox_id = ?, netbox_added = 1 WHERE id = ?`).run(id, d.id);
        added++;
      } catch (err) {
        problems.push(`${d.hostname}: ${err instanceof Error ? err.message : "not added."}`);
      }
    }
    if (added) await reloadBackupList().catch(() => {});
    netboxState.differences = usable.flatMap((r) => {
      const d = live.find((x) => x.id === match(r, rows)?.id);
      return d ? compareRecord(r, d) : [];
    });
    netboxState.at = new Date().toISOString();
    netboxState.error = problems.length ? problems.slice(0, 3).join(" ") : null;
    if (problems.length) console.error("[netbox]", netboxState.error);
  } catch (err) {
    netboxState.error = err instanceof Error ? err.message : "NetBox sync failed.";
    console.error("[netbox]", netboxState.error);
  }
}
