import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { NextFunction, Request, Response, Router } from "express";
import type { NodeusRole } from "../src/shared/auth-roles.js";
import {
  addDeviceEvent,
  latencyHistory,
  listDeviceEvents,
  listLiveDevices,
  placeDevice,
  refreshUplinks,
  removeDevice,
  setAcknowledgement,
  setMaintenance,
  type Collector,
} from "./collector.js";
import { addSpot, fillSpot, listCampusSpots, moveSpot, removeSpot, spotHistory, SpotError } from "./campus-spots.js";
import { diffLines, listBackups, listVersions, oxidizedConfigured, readVersion, requestBackup } from "./configs.js";
import { createGroup, deleteGroup, GroupError, listGroups, moveToGroups, renameGroup } from "./groups.js";
import { netboxConfigured, netboxState, retireInNetbox, syncNetbox } from "./netbox.js";
import { getServerDataMode, listManagedDevices } from "./discovery/db.js";
import { listAuditEvents, recordAuditEvent } from "./security-audit.js";
import { exportSite, importSite } from "./site-list.js";

type User = { id: string; email: string; role: NodeusRole };
type Handler = (req: never, res: Response, next: NextFunction) => unknown;

export interface DeviceRouteDeps {
  requireAuth: Handler;
  requireRole: (allowed: NodeusRole[]) => Handler;
  requireMfaForMutations: Handler;
  getClientIp: (req: Request) => string;
  collector?: Collector;
}

const userOf = (req: Request) => (req as Request & { nodeusUser: User }).nodeusUser;
const DEVICE_ROLES = new Set(["router", "firewall", "load_balancer", "core", "distribution", "access", "wlc", "ap"]);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function registerDeviceRoutes(app: Router, deps: DeviceRouteDeps): void {
  const auth = deps.requireAuth as never;
  const engineer = [auth, deps.requireRole(["operator", "admin"]), deps.requireMfaForMutations] as never[];
  const { collector } = deps;

  app.get("/api/managed/devices", auth, async (req: Request, res: Response) => {
    const body = JSON.stringify({
      dataMode: getServerDataMode(),
      devices: listLiveDevices(),
      groups: listGroups(),
      latency: latencyHistory(),
      collector: collector
        ? { pingSeconds: collector.pingSeconds, sshSeconds: collector.sshSeconds, error: collector.lastError }
        : null,
    });
    // Every open browser asks for this twice a minute; 160 switches are about 2 MB of text
    res.type("json").vary("Accept-Encoding");
    if (!req.acceptsEncodings("gzip")) return void res.send(body);
    res.set("Content-Encoding", "gzip").send(await promisify(gzip)(body));
  });

  app.get("/api/managed/logs", auth, (req: Request, res: Response) => {
    const showIdentity = userOf(req).role !== "viewer";
    res.json({
      dataMode: getServerDataMode(),
      deviceEvents: listDeviceEvents(),
      events: listAuditEvents(50, 0).items.map((row) => ({
        id: row.id,
        timestamp: row.created_at,
        action: row.action,
        actorEmail: showIdentity ? row.actor_email : null,
        target: showIdentity ? row.target : null,
        outcome: row.outcome,
      })),
    });
  });

  // --- NetBox record ---
  app.get("/api/netbox", auth, (_req: Request, res: Response) => {
    res.json(netboxState);
  });
  app.post("/api/netbox/sync", ...engineer, async (_req: Request, res: Response) => {
    if (!netboxState.configured) return void res.status(503).json({ error: "NetBox is not connected." });
    await syncNetbox();
    res.json(netboxState);
  });

  // --- Config history (configs can name users and addresses: engineers only) ---
  const reader = [auth, deps.requireRole(["operator", "admin"])] as never[];
  const knownName = (req: Request, res: Response): string | null => {
    const name = String(req.params.name);
    if (listManagedDevices().some((d) => d.hostname === name)) return name;
    res.status(404).json({ error: "No such device." });
    return null;
  };
  app.get("/api/configs", ...reader, async (_req: Request, res: Response) => {
    if (!oxidizedConfigured) return void res.json({ configured: false, backups: [] });
    const known = new Set(listManagedDevices().map((d) => d.hostname));
    res.json({
      configured: true,
      backups: (await listBackups()).filter((b) => known.has(b.name)),
    });
  });
  app.get("/api/configs/:name", ...reader, async (req: Request, res: Response) => {
    const name = knownName(req, res);
    if (name) res.json({ versions: await listVersions(name) });
  });
  app.get("/api/configs/:name/diff", ...reader, async (req: Request, res: Response) => {
    const name = knownName(req, res);
    if (!name) return;
    const [from, to] = [String(req.query.from ?? ""), String(req.query.to ?? "")];
    const after = await readVersion(name, to);
    const before = from ? await readVersion(name, from) : after;
    res.json({ before, after, diff: diffLines(before, after) });
  });
  app.post("/api/configs/:name/backup", ...engineer, async (req: Request, res: Response) => {
    const name = knownName(req, res);
    if (!name) return;
    await requestBackup(name);
    res.json({ ok: true });
  });

  // --- Changes that name their target for the audit log ---
  const audited =
    (missing: string, action: string, change: (req: Request) => string | null) => (req: Request, res: Response) => {
      let target: string | null;
      try {
        target = change(req);
      } catch (err) {
        if (err instanceof GroupError || err instanceof SpotError) return void res.status(400).json({ error: err.message });
        throw err;
      }
      if (target === null) return void res.status(404).json({ error: missing });
      const user = userOf(req);
      recordAuditEvent({
        actorUserId: user.id,
        actorEmail: user.email,
        action,
        target,
        ipAddress: deps.getClientIp(req),
        outcome: "success",
      });
      res.json({ ok: true });
    };

  // --- Switch groups ---
  const groupChange = audited.bind(null, "No such group.");
  app.post("/api/managed/groups", ...engineer, groupChange("group_created", (req) => createGroup(req.body?.name, req.body?.deviceIds)));
  app.post("/api/managed/groups/move", ...engineer, groupChange("group_switches_moved", (req) => {
    const moved = moveToGroups(req.body?.moves);
    const [first, ...more] = req.body.moves as Array<{ group: string | null }>;
    return `${moved} to ${more.length ? `${more.length + 1} groups` : (first.group ?? "no group")}`;
  }));
  app.patch("/api/managed/groups/:id", ...engineer, groupChange("group_renamed", (req) => renameGroup(String(req.params.id), req.body?.name)));
  app.delete("/api/managed/groups/:id", ...engineer, groupChange("group_deleted", (req) => deleteGroup(String(req.params.id))));

  // --- Places on the campus map ---
  const spotChange = audited.bind(null, "That place is no longer on the map.");
  const spotId = (req: Request) => String(req.params.id);
  app.get("/api/map", auth, (_req: Request, res: Response) => void res.json(listCampusSpots()));
  app.get("/api/map/spots/:id/history", auth, (req: Request, res: Response) => {
    const showIdentity = userOf(req).role !== "viewer";
    res.json({ history: spotHistory(spotId(req)).map((h) => (showIdentity ? h : { ...h, by: null })) });
  });
  app.post("/api/map/spots", ...engineer, spotChange("map_spot_added", (req) => addSpot(req.body ?? {}, userOf(req).email)));
  app.post("/api/map/spots/:id/device", ...engineer, spotChange("map_spot_device_changed", (req) => fillSpot(spotId(req), req.body ?? {}, userOf(req).email)));
  app.patch("/api/map/spots/:id", ...engineer, spotChange("map_spot_moved", (req) => moveSpot(spotId(req), req.body ?? {}, userOf(req).email)));
  app.delete("/api/map/spots/:id", ...engineer, spotChange("map_spot_removed", (req) => removeSpot(spotId(req))));
  app.get("/api/map/export", ...engineer, (_req: Request, res: Response) => void res.json(exportSite()));
  app.post("/api/map/import", ...engineer, (req: Request, res: Response) => {
    const user = userOf(req);
    let result: ReturnType<typeof importSite>;
    try {
      result = importSite(req.body, user.email, { addSwitches: user.role === "admin", overwrite: true });
    } catch (err) {
      return void res.status(400).json({ error: (err as Error).message });
    }
    recordAuditEvent({
      actorUserId: user.id,
      actorEmail: user.email,
      action: "site_list_imported",
      target: `${result.switches.added} switches, ${result.accessPoints.added} access points, ${result.placed + result.moved} places`,
      ipAddress: deps.getClientIp(req),
      outcome: "success",
    });
    res.json({ ok: true, ...result });
  });

  app.post("/api/managed/devices/:id/:action", ...engineer, async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const action = String(req.params.action);
    const device = listManagedDevices().find((d) => d.id === id);
    if (!device) return void res.status(404).json({ error: "No such device." });
    const user = userOf(req);
    const body = (req.body ?? {}) as Record<string, unknown>;

    if (action === "acknowledge") {
      const note = text(body.note, 300);
      const off = body.clear === true;
      setAcknowledgement(id, off ? null : text(body.owner, 80) || user.email, off ? null : note);
      addDeviceEvent(id, "info", off ? "Acknowledgement removed" : `Acknowledged: ${note || "no note"}`);
    } else if (action === "maintenance") {
      const hours = Math.min(72, Math.max(0, Number(body.hours) || 0));
      const reason = text(body.reason, 200) || "maintenance";
      setMaintenance(id, hours ? new Date(Date.now() + hours * 3_600_000).toISOString() : null, hours ? reason : null);
      addDeviceEvent(id, "info", hours ? `Maintenance for ${hours} h: ${reason}` : "Maintenance ended");
    } else if (action === "check") {
      if (!collector) return void res.status(503).json({ error: "No collector is attached." });
      await collector.pingAll();
      await collector.pollOne(device);
      refreshUplinks();
    } else if (action === "place") {
      if (!DEVICE_ROLES.has(text(body.role, 32))) return void res.status(400).json({ error: "Unknown role." });
      const problem = placeDevice(device, text(body.role, 32), text(body.uplink, 80) || null);
      if (problem) return void res.status(400).json({ error: problem });
    } else if (action === "retire") {
      // NetBox first: if that fails, the next sync would bring the device straight back
      const { netbox_id } = device as typeof device & { netbox_id: number | null };
      if (netboxConfigured && netbox_id) await retireInNetbox(netbox_id);
      removeDevice(id);
    } else {
      return void res.status(404).json({ error: "Unknown action." });
    }
    recordAuditEvent({
      actorUserId: user.id,
      actorEmail: user.email,
      action: `device_${action}`.slice(0, 40),
      target: device.hostname,
      ipAddress: deps.getClientIp(req),
      outcome: "success",
    });
    res.json({ ok: true });
  });
}
