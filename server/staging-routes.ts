import crypto from "node:crypto";
import type { Request, Response, Router } from "express";
import { reservedFor } from "./addresses.js";
import { validateSeedIp } from "./discovery/cidr-guard.js";
import { buildStagingPlan, checkStaging, vrpAcceptsPassword, type StagingInput } from "../src/shared/staging.js";
import { addDeviceEvent } from "./collector.js";
import { db } from "./db.js";
import type { DeviceRouteDeps } from "./device-routes.js";
import { listManagedDevices, readDiscoverySecret } from "./discovery/db.js";
import { recordAuditEvent } from "./security-audit.js";

const text = (v: unknown, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function readInput(raw: unknown): StagingInput {
  const b = (raw ?? {}) as Record<string, unknown>;
  return {
    hostname: text(b.hostname),
    building: text(b.building, 48),
    floor: text(b.floor, 16),
    mgmtVlan: Number(b.mgmtVlan),
    mgmtIp: text(b.mgmtIp),
    mgmtMask: text(b.mgmtMask),
    gateway: text(b.gateway),
    uplinkPort: text(b.uplinkPort),
    accessFrom: Number(b.accessFrom),
    accessTo: Number(b.accessTo),
    preset: text(b.preset),
    accessVlan: Number(b.accessVlan),
    adminUser: text(b.adminUser),
    adminPassword: typeof b.adminPassword === "string" ? b.adminPassword : "",
  };
}

/** What only the server knows: names and addresses in use, and that Nodeus checks private addresses only. */
export function conflicts(s: Pick<StagingInput, "hostname" | "mgmtIp">): string[] {
  const address = validateSeedIp(s.mgmtIp);
  const kept = reservedFor(s.mgmtIp);
  return [
    ...(address.ok ? [] : ["Management address must be a private one (10.x, 172.16-31.x or 192.168.x)."]),
    ...(kept && kept.toLowerCase() !== s.hostname.toLowerCase() ? [`${s.mgmtIp} is reserved for ${kept}.`] : []),
    ...listManagedDevices().flatMap((d) => [
      ...(d.hostname.toLowerCase() === s.hostname.toLowerCase() ? [`The name ${s.hostname} is already used.`] : []),
      ...(d.mgmt_ip === s.mgmtIp ? [`${s.mgmtIp} already belongs to ${d.hostname}.`] : []),
    ]),
  ];
}

/** Console setup: the browser holds the cable, the server holds the template and the record. */
export function registerStagingRoutes(app: Router, deps: DeviceRouteDeps & { onPrepared: () => void; ping?: (ip: string) => Promise<number | null> }): void {
  const engineer = [
    deps.requireAuth,
    deps.requireRole(["operator", "admin"]),
    deps.requireMfaForMutations,
  ] as never[];
  const audit = (req: Request, action: string, target: string, metadata: Record<string, unknown>) => {
    const user = (req as Request & { nodeusUser: { id: string; email: string } }).nodeusUser;
    recordAuditEvent({
      actorUserId: user.id,
      actorEmail: user.email,
      action,
      target,
      ipAddress: deps.getClientIp(req),
      outcome: "success",
      metadata,
    });
    return user;
  };

  // Contains the logins to type into the switch, so it is only made when the engineer presses Apply
  app.post("/api/staging/plan", ...engineer, async (req: Request, res: Response) => {
    const input = readInput(req.body);
    const problems = [...checkStaging(input), ...conflicts(input)];
    const username = readDiscoverySecret("sshUser");
    const password = readDiscoverySecret("sshPassword");
    if (password && !vrpAcceptsPassword(password)) {
      problems.push("The saved collector password does not meet the switch's rules. Change it in Discovery, step 2.");
    }
    if (!problems.length && (await deps.ping?.(input.mgmtIp).catch(() => null)) != null) {
      problems.push(`Something on the network already answers at ${input.mgmtIp}. Choose a free address.`);
    }
    if (problems.length) return void res.status(400).json({ error: problems[0], problems });
    audit(req, "switch_setup_started", input.hostname, { preset: input.preset, address: input.mgmtIp });
    res.json({
      ...buildStagingPlan(input, username && password ? { username, password } : null),
      collectorLogin: Boolean(username && password),
    });
  });

  app.post("/api/staging/complete", ...engineer, (req: Request, res: Response) => {
    const input = readInput((req.body as { input?: unknown })?.input);
    const id = ((req.body as { identity?: unknown })?.identity ?? {}) as Record<string, unknown>;
    // The admin password is not sent back, so do not judge it here
    const problems = [...checkStaging({ ...input, adminPassword: "Not-Checked-1234" }), ...conflicts(input)];
    if (problems.length) return void res.status(400).json({ error: problems[0], problems });
    const serial = text(id.serial, 64) || null;
    const twin = serial && listManagedDevices().find((d) => d.chassis_serial === serial);
    if (twin) return void res.status(409).json({ error: `This switch is already recorded as ${twin.hostname}.` });

    const deviceId = `dev-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO managed_devices
         (id, hostname, mgmt_ip, chassis_serial, vendor, model, os_version, role, building, floor,
          status, manual_notes, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'huawei_vrp', ?, ?, 'access', ?, ?, 'prepared', ?, 'console', ?, ?)`,
    ).run(
      deviceId,
      input.hostname,
      input.mgmtIp,
      serial,
      text(id.model, 64) || null,
      text(id.osVersion, 64) || null,
      input.building || null,
      input.floor || null,
      `Set up by console. Preset: ${input.preset}, ports in VLAN ${input.accessVlan}, management VLAN ${input.mgmtVlan}.`,
      now,
      now,
    );
    const user = audit(req, "switch_setup_finished", input.hostname, { address: input.mgmtIp, serial });
    addDeviceEvent(deviceId, "info", `Set up by console (${input.preset}) by ${user.email}`);
    deps.onPrepared();
    res.status(201).json({ ok: true, deviceId });
  });
}
