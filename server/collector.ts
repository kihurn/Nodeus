import crypto from "node:crypto";
import { db } from "./db.js";
import { recordAccessPointPings, watchedAccessPointIps } from "./campus-spots.js";
import { validateSeedIp } from "./discovery/cidr-guard.js";
import { listManagedDevices, type ManagedDeviceRow } from "./discovery/db.js";
import { leavingGroups } from "./groups.js";
import { planUplinks } from "./uplinks.js";
import { verifyOrPinSshHostKey } from "./discovery/tofu.js";
import type { DeviceFacts } from "./worker/drivers.js";
import type { WorkerClient } from "./worker/worker-transport.js";

const DOWN_AFTER = 3; // failed pings in a row
const SLOW_MS = 100;
const HISTORY = 24; // samples sent to the UI per device
const KEEP_MS = 24 * 3_600_000;

db.exec(`
  CREATE TABLE IF NOT EXISTS device_health (
    device_id TEXT PRIMARY KEY,
    last_ping_at TEXT,
    latency_ms REAL,
    fails INTEGER NOT NULL DEFAULT 0,
    since TEXT,
    last_ssh_at TEXT,
    ssh_error TEXT,
    facts_json TEXT,
    ack_by TEXT, ack_note TEXT, ack_at TEXT,
    maint_until TEXT, maint_reason TEXT
  );
  CREATE TABLE IF NOT EXISTS ping_samples (
    device_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    ms REAL,
    PRIMARY KEY (device_id, at)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS ping_rounds (at INTEGER PRIMARY KEY, avg_ms REAL, p95_ms REAL, loss_pct REAL);
  CREATE TABLE IF NOT EXISTS device_events (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    device_id TEXT NOT NULL,
    severity TEXT NOT NULL,
    message TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_device_events_at ON device_events (at DESC);
`);

export interface DeviceHealthRow {
  device_id: string;
  last_ping_at: string | null;
  latency_ms: number | null;
  fails: number;
  since: string | null;
  last_ssh_at: string | null;
  ssh_error: string | null;
  facts_json: string | null;
  ack_by: string | null;
  ack_note: string | null;
  ack_at: string | null;
  maint_until: string | null;
  maint_reason: string | null;
}

export type Reachability = "up" | "degraded" | "down";

/** What one ping result means, given what we knew before. */
export function nextStatus(
  current: string,
  fails: number,
  ms: number | null,
): { status: string; fails: number } {
  // Set up at a desk and not deployed yet: silence is normal
  if (ms === null && current === "prepared") return { status: current, fails: 0 };
  if (ms === null) {
    const n = fails + 1;
    return { status: n >= DOWN_AFTER ? "down" : current, fails: n };
  }
  return { status: ms > SLOW_MS ? "degraded" : "up", fails: 0 };
}

export function addDeviceEvent(deviceId: string, severity: string, message: string): void {
  db.prepare(`INSERT INTO device_events VALUES (?, ?, ?, ?, ?)`).run(
    crypto.randomUUID(),
    new Date().toISOString(),
    deviceId,
    severity,
    message,
  );
}

const ensureRow = db.prepare(`INSERT OR IGNORE INTO device_health (device_id) VALUES (?)`);
const readFails = db.prepare(`SELECT h.fails FROM managed_devices d JOIN device_health h ON h.device_id = d.id WHERE d.id = ?`);
const writePing = db.prepare(`UPDATE device_health SET last_ping_at = ?, latency_ms = ?, fails = ? WHERE device_id = ?`);
const addSample = db.prepare(`INSERT OR REPLACE INTO ping_samples VALUES (?, ?, ?)`);
// By device, so it uses the primary key: by time alone it would read the whole table every round
const dropOldSamples = db.prepare(`DELETE FROM ping_samples WHERE device_id = ? AND at < ?`);

export function recordPings(
  devices: ManagedDeviceRow[],
  results: Array<{ ip: string; ms: number | null }>,
  now = Date.now(),
): void {
  const byIp = new Map(results.map((r) => [r.ip, r.ms]));
  const iso = new Date(now).toISOString();
  db.transaction(() => {
    for (const d of devices) {
      if (!byIp.has(d.mgmt_ip)) continue;
      const ms = byIp.get(d.mgmt_ip) ?? null;
      ensureRow.run(d.id);
      const h = readFails.get(d.id) as { fails: number } | undefined;
      if (!h) {
        // Retired while this round was running
        db.prepare(`DELETE FROM device_health WHERE device_id = ?`).run(d.id);
        continue;
      }
      const next = nextStatus(d.status, h.fails, ms);
      writePing.run(iso, ms, next.fails, d.id);
      addSample.run(d.id, now, ms);
      dropOldSamples.run(d.id, now - KEEP_MS);
      if (next.status !== d.status) {
        db.prepare(`UPDATE managed_devices SET status = ?, updated_at = ? WHERE id = ?`).run(
          next.status,
          iso,
          d.id,
        );
        db.prepare(`UPDATE device_health SET since = ? WHERE device_id = ?`).run(iso, d.id);
        if (next.status === "up") {
          // The problem is over, so the acknowledgement is too
          db.prepare(
            `UPDATE device_health SET ack_by = NULL, ack_note = NULL, ack_at = NULL WHERE device_id = ?`,
          ).run(d.id);
        }
        addDeviceEvent(
          d.id,
          d.status === "prepared" ? "info" : next.status === "down" ? "critical" : next.status === "degraded" ? "warning" : "info",
          d.status === "prepared"
            ? `Deployed: answered for the first time (${ms} ms)`
            : next.status === "down"
            ? `No answer to ${DOWN_AFTER} pings in a row`
            : next.status === "degraded"
              ? `Answers slowly (${ms} ms)`
              : `Answers ping (${ms} ms)`,
        );
      }
    }
    const answered = results.map((r) => r.ms).filter((m): m is number => m !== null).sort((a, b) => a - b);
    if (results.length) {
      db.prepare(`INSERT OR REPLACE INTO ping_rounds VALUES (?, ?, ?, ?)`).run(
        now,
        answered.length ? answered.reduce((a, b) => a + b, 0) / answered.length : null,
        answered.length ? answered[Math.floor((answered.length - 1) * 0.95)] : null,
        (100 * (results.length - answered.length)) / results.length,
      );
    }
    db.prepare(`DELETE FROM ping_rounds WHERE at < ?`).run(now - KEEP_MS);
    db.prepare(`DELETE FROM device_events WHERE at < ?`).run(new Date(now - 30 * KEEP_MS).toISOString());
  })();
}

export function recordFacts(deviceId: string, facts: DeviceFacts): void {
  const now = new Date().toISOString();
  db.transaction(() => {
    ensureRow.run(deviceId);
    const before = db
      .prepare(`SELECT facts_json FROM device_health WHERE device_id = ?`)
      .get(deviceId) as { facts_json: string | null };
    const old = before.facts_json ? (JSON.parse(before.facts_json) as DeviceFacts) : null;
    if (old) {
      if (old.osVersion !== facts.osVersion) {
        addDeviceEvent(deviceId, "warning", `Software changed from ${old.osVersion} to ${facts.osVersion}`);
      }
      const was = new Map(old.interfaces.map((i) => [i.name, i.up]));
      for (const i of facts.interfaces) {
        if (was.has(i.name) && was.get(i.name) !== i.up) {
          addDeviceEvent(deviceId, i.up ? "info" : "warning", `Port ${i.name} went ${i.up ? "up" : "down"}`);
        }
      }
    }
    db.prepare(
      `UPDATE device_health SET last_ssh_at = ?, ssh_error = NULL, facts_json = ? WHERE device_id = ?`,
    ).run(now, JSON.stringify(facts), deviceId);
    db.prepare(
      `UPDATE managed_devices SET vendor = ?, model = COALESCE(?, model), os_version = COALESCE(?, os_version) WHERE id = ?`,
    ).run(facts.vendor, facts.model, facts.osVersion, deviceId);
  })();
}

/** Brings the uplinks on record in line with what the switches last said about their neighbours. */
export function refreshUplinks(): void {
  db.transaction(() => {
    const rows = listManagedDevices();
    const facts = new Map(
      (db.prepare(`SELECT device_id, facts_json FROM device_health WHERE facts_json IS NOT NULL`).all() as Array<{
        device_id: string;
        facts_json: string;
      }>).map((h) => [h.device_id, JSON.parse(h.facts_json) as DeviceFacts]),
    );
    const uplinks = planUplinks(
      rows.map((d) => ({
        id: d.id,
        names: [d.hostname, facts.get(d.id)?.hostname ?? ""],
        ip: d.mgmt_ip,
        role: d.role,
        parent: d.parent_device_id,
        byHand: d.uplink_by_hand ?? null,
        neighbors: facts.get(d.id)?.neighbors ?? [],
      })),
    );
    const nameOf = new Map(rows.map((d) => [d.id, d.hostname]));
    const put = db.prepare(`UPDATE managed_devices SET parent_device_id = ? WHERE id = ?`);
    for (const d of rows) {
      const uplink = uplinks.get(d.id) ?? null;
      if (uplink === d.parent_device_id) continue;
      put.run(uplink, d.id);
      const old = d.parent_device_id && nameOf.get(d.parent_device_id);
      addDeviceEvent(
        d.id,
        "info",
        !uplink ? `No longer connected to ${old}` : old ? `Uplink moved from ${old} to ${nameOf.get(uplink)}` : `Connected to ${nameOf.get(uplink)}`,
      );
    }
  })();
}

/** A person says what a switch is and what it hangs from. uplink null: as LLDP shows it. */
export function placeDevice(device: ManagedDeviceRow, role: string, uplink: string | null): string | null {
  const byId = new Map(listManagedDevices().map((d) => [d.id, d]));
  if (uplink !== null) {
    if (!byId.has(uplink)) return "That uplink is not in Nodeus.";
    for (let p: string | null | undefined = uplink; p; p = byId.get(p)?.uplink_by_hand) {
      if (p === device.id) return "That would make a loop: the uplink already hangs from this switch.";
    }
  }
  db.transaction(() => {
    if (role !== device.role) db.prepare(`UPDATE managed_devices SET role = ?, role_by_hand = 1 WHERE id = ?`).run(role, device.id);
    // Back to automatic: forget the chosen one, or it would stay where LLDP says nothing
    db.prepare(
      `UPDATE managed_devices SET uplink_by_hand = ?, parent_device_id = CASE WHEN ? IS NULL AND uplink_by_hand IS NOT NULL THEN NULL ELSE parent_device_id END WHERE id = ?`,
    ).run(uplink, uplink, device.id);
    refreshUplinks();
  })();
  return null;
}

export interface LiveDevice extends ManagedDeviceRow {
  /** Status after parents and maintenance are taken into account */
  effective: string;
  down_behind: string | null;
  health: DeviceHealthRow | null;
  samples: Array<{ at: number; ms: number | null }>;
  facts: DeviceFacts | null;
}

export function listLiveDevices(now = Date.now()): LiveDevice[] {
  const rows = listManagedDevices();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const health = new Map(
    (db.prepare(`SELECT * FROM device_health`).all() as DeviceHealthRow[]).map((h) => [h.device_id, h]),
  );
  const samples = db.prepare(
    `SELECT at, ms FROM ping_samples WHERE device_id = ? ORDER BY at DESC LIMIT ${HISTORY}`,
  );
  return rows.map((row) => {
    const h = health.get(row.id) ?? null;
    // Highest parent that is down explains everything below it
    let behind: string | null = null;
    const seen = new Set([row.id]);
    for (let p = row.parent_device_id; p && !seen.has(p); p = byId.get(p)?.parent_device_id ?? null) {
      seen.add(p);
      if (byId.get(p)?.status === "down") behind = byId.get(p)!.hostname;
    }
    const maintenance = Boolean(h?.maint_until && Date.parse(h.maint_until) > now);
    return {
      ...row,
      effective: maintenance ? "maintenance" : row.status === "down" && behind ? "unreachable" : row.status,
      down_behind: row.status === "down" ? behind : null,
      health: h,
      samples: (samples.all(row.id) as Array<{ at: number; ms: number | null }>).reverse(),
      facts: h?.facts_json ? (JSON.parse(h.facts_json) as DeviceFacts) : null,
    };
  });
}

export function listDeviceEvents(limit = 200) {
  return db
    .prepare(
      `SELECT e.*, d.hostname, d.mgmt_ip, d.building, d.floor
       FROM device_events e JOIN managed_devices d ON d.id = e.device_id
       ORDER BY e.at DESC LIMIT ?`,
    )
    .all(limit) as Array<{
    id: string;
    at: string;
    device_id: string;
    severity: string;
    message: string;
    hostname: string;
    mgmt_ip: string;
    building: string | null;
    floor: string | null;
  }>;
}

/** Last 24 hours of response times, one point per 10 minutes. */
export function latencyHistory() {
  return db
    .prepare(
      `SELECT (at / 600000) * 600000 AS at, avg(avg_ms) AS avg_ms, avg(p95_ms) AS p95_ms, avg(loss_pct) AS loss_pct
       FROM ping_rounds GROUP BY 1 ORDER BY 1`,
    )
    .all() as Array<{ at: number; avg_ms: number | null; p95_ms: number | null; loss_pct: number }>;
}

export function setAcknowledgement(deviceId: string, by: string | null, note: string | null): void {
  ensureRow.run(deviceId);
  db.prepare(`UPDATE device_health SET ack_by = ?, ack_note = ?, ack_at = ? WHERE device_id = ?`).run(
    by,
    note,
    by ? new Date().toISOString() : null,
    deviceId,
  );
}

export function setMaintenance(deviceId: string, untilIso: string | null, reason: string | null): void {
  ensureRow.run(deviceId);
  db.prepare(`UPDATE device_health SET maint_until = ?, maint_reason = ? WHERE device_id = ?`).run(
    untilIso,
    reason,
    deviceId,
  );
}

export function removeDevice(deviceId: string): void {
  leavingGroups([deviceId], () => {
    db.prepare(`UPDATE managed_devices SET parent_device_id = NULL WHERE parent_device_id = ?`).run(deviceId);
    db.prepare(`UPDATE managed_devices SET uplink_by_hand = NULL WHERE uplink_by_hand = ?`).run(deviceId);
    db.prepare(`DELETE FROM managed_links WHERE source_device_id = ? OR target_device_id = ?`).run(deviceId, deviceId);
    for (const table of ["device_health", "ping_samples", "device_events"]) {
      db.prepare(`DELETE FROM ${table} WHERE device_id = ?`).run(deviceId);
    }
    // A new switch at this address will have a new SSH key
    db.prepare(`DELETE FROM ssh_host_keys WHERE host_ip = (SELECT mgmt_ip FROM managed_devices WHERE id = ?)`).run(deviceId);
    db.prepare(`DELETE FROM managed_devices WHERE id = ?`).run(deviceId);
  });
}

export class Collector {
  readonly pingSeconds: number;
  readonly sshSeconds: number;
  lastError: string | null = null;
  private readonly worker: WorkerClient;
  private pinging = false;
  private polling = false;

  constructor(worker: WorkerClient, pingSeconds = 30, sshSeconds = 300) {
    this.worker = worker;
    this.pingSeconds = pingSeconds;
    this.sshSeconds = sshSeconds;
  }

  start(): void {
    for (const d of listManagedDevices()) {
      if (d.polling_enabled && !validateSeedIp(d.mgmt_ip).ok) {
        addDeviceEvent(d.id, "warning", `Not checked: ${d.mgmt_ip} is not a private address`);
      }
    }
    const run = (fn: () => Promise<void>) => void fn().catch((e) => console.error("[collector]", e));
    setInterval(() => run(() => this.pingAll()), this.pingSeconds * 1000).unref();
    setInterval(() => run(() => this.pollAll()), this.sshSeconds * 1000).unref();
    run(async () => {
      await this.pingAll();
      await this.pollAll();
    });
  }

  /** A prepared switch that just came online is read at once, not at the next SSH round. */
  private async readNewArrivals(before: ManagedDeviceRow[]): Promise<void> {
    const waiting = new Set(before.filter((d) => d.status === "prepared").map((d) => d.id));
    const arrived = listManagedDevices().filter((d) => waiting.has(d.id) && d.status !== "prepared");
    for (const d of arrived) await this.pollOne(d);
    if (arrived.length) refreshUplinks();
  }

  async pingAll(): Promise<void> {
    if (this.pinging) return; // the last round is still running
    this.pinging = true;
    try {
      // The worker refuses a whole round if one address in it is not private
      const accessPoints = watchedAccessPointIps();
      if (accessPoints.length) recordAccessPointPings(await this.worker.ping(accessPoints));
      const devices = listManagedDevices().filter((d) => d.polling_enabled && validateSeedIp(d.mgmt_ip).ok);
      if (!devices.length) return;
      recordPings(devices, await this.worker.ping([...new Set(devices.map((d) => d.mgmt_ip))]));
      this.lastError = null;
      await this.readNewArrivals(devices);
    } catch (err) {
      // The collector is broken, not the switches: keep their last known status
      this.lastError = err instanceof Error ? err.message : "Collector error.";
    } finally {
      this.pinging = false;
    }
  }

  async pollAll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const queue = listManagedDevices().filter((d) => d.polling_enabled && d.status !== "down" && d.status !== "prepared");
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          for (let d = queue.shift(); d; d = queue.shift()) await this.pollOne(d);
        }),
      );
      // Once a round, when every switch has spoken
      refreshUplinks();
    } finally {
      this.polling = false;
    }
  }

  async pollOne(device: ManagedDeviceRow): Promise<void> {
    try {
      const { facts, fingerprint } = await this.worker.facts(
        device.mgmt_ip,
        device.vendor === "unknown" ? undefined : device.vendor,
      );
      const key = verifyOrPinSshHostKey({
        hostIp: device.mgmt_ip,
        hostname: facts.hostname,
        fingerprintSha256: fingerprint,
      });
      if (!key.allowed) throw new Error(key.message);
      recordFacts(device.id, facts);
    } catch (err) {
      ensureRow.run(device.id);
      db.prepare(`UPDATE device_health SET ssh_error = ? WHERE device_id = ?`).run(
        err instanceof Error ? err.message.slice(0, 300) : "SSH failed.",
        device.id,
      );
    }
  }
}
