import crypto from "node:crypto";
import { db } from "../db.js";
import { validateSeedIp } from "./cidr-guard.js";
import type { ManagedDeviceRow } from "./db.js";

/**
 * Loads an existing switch list, so the site is on screen before the first scan.
 * Imported switches are not contacted and raise no alarm until a scan gets an answer from their address.
 */
export interface SwitchListResult {
  added: number;
  known: number;
  problems: string[];
}

const text = (v: unknown, max: number): string | null =>
  (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "") || null;

const ROLES = new Set(["router", "firewall", "load_balancer", "core", "distribution", "access", "wlc", "ap"]);

export function importSwitchList(list: unknown): SwitchListResult {
  if (!Array.isArray(list) || !list.length) throw new Error('The file has no "switches" list.');
  const result: SwitchListResult = { added: 0, known: 0, problems: [] };
  const exists = db.prepare(`SELECT 1 FROM managed_devices WHERE mgmt_ip = ?`);
  const insert = db.prepare(
    `INSERT INTO managed_devices
       (id, hostname, mgmt_ip, model, role, building, floor, polling_enabled, source, imported_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'import', ?, ?, ?)`,
  );
  const now = new Date().toISOString();
  db.transaction(() => {
    list.forEach((raw: unknown, i) => {
      const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const ip = validateSeedIp(text(r.ip, 64) ?? "");
      if (!ip.ok) {
        result.problems.push(`Row ${i + 1}: ${ip.error}`);
        return;
      }
      if (exists.get(ip.ip)) {
        result.known++;
        return;
      }
      const role = text(r.role, 32) ?? "access";
      const row = {
        hostname: text(r.hostname, 128) ?? ip.ip,
        mgmt_ip: ip.ip,
        model: text(r.model, 64),
        role: ROLES.has(role) ? role : "access",
        building: text(r.building, 48),
        floor: text(r.floor, 16),
      };
      insert.run(
        `dev-${crypto.randomUUID()}`,
        row.hostname, row.mgmt_ip, row.model, row.role, row.building, row.floor,
        JSON.stringify(row), now, now,
      );
      result.added++;
    });
  })();
  return result;
}

/** The imported switch a scan has found: by address first, because names on old lists are often out of date. */
export function findImported(devices: ManagedDeviceRow[], ip: string, hostname: string): ManagedDeviceRow | undefined {
  const waiting = devices.filter((d) => d.source === "import");
  return (
    waiting.find((d) => d.mgmt_ip === ip) ??
    waiting.find((d) => d.hostname.toLowerCase() === hostname.toLowerCase())
  );
}

/** An address that answered is watched from now on, also when its login is refused. */
export function watchImported(aliveIps: string[]): void {
  const watch = db.prepare(`UPDATE managed_devices SET polling_enabled = 1 WHERE source = 'import' AND mgmt_ip = ?`);
  db.transaction(() => aliveIps.forEach((ip) => watch.run(ip)))();
}

/** Undoing a batch puts imported switches back as they were on the list. */
export function restoreImported(batchId: string): void {
  const rows = db
    .prepare(`SELECT id, imported_json FROM managed_devices WHERE approved_batch_id = ? AND imported_json IS NOT NULL`)
    .all(batchId) as Array<{ id: string; imported_json: string }>;
  for (const { id, imported_json } of rows) {
    db.prepare(
      `UPDATE managed_devices SET hostname = @hostname, mgmt_ip = @mgmt_ip, model = @model, role = @role,
         building = @building, floor = @floor, chassis_serial = NULL, vendor = 'unknown', os_version = NULL,
         status = 'unknown', parent_device_id = NULL, approved_batch_id = NULL, polling_enabled = 0,
         source = 'import', netbox_id = NULL, netbox_added = NULL, updated_at = @now
       WHERE id = @id`,
    ).run({ ...JSON.parse(imported_json), id, now: new Date().toISOString() });
  }
}
