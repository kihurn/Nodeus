import crypto from "node:crypto";
import type { Request, Response, Router } from "express";
import { CHANGE_VENDORS, checkChange, portsNamed } from "../src/shared/change-guard.js";
import { computeUndo } from "../src/shared/undo.js";
import { addDeviceEvent, listLiveDevices, type Collector, type LiveDevice } from "./collector.js";
import { diffLines, oxidizedConfigured, requestBackup } from "./configs.js";
import { db } from "./db.js";
import type { DeviceRouteDeps } from "./device-routes.js";
import { getSshHostKeyByIp } from "./discovery/tofu.js";
import { stripVendorSecrets } from "./scrubber/vendor-secrets.js";
import { recordAuditEvent } from "./security-audit.js";
import type { ChangeOutcome } from "./worker/apply.js";
import { NoAnswerError, type WorkerClient } from "./worker/worker-transport.js";

db.exec(`
  CREATE TABLE IF NOT EXISTS changes (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    hostname TEXT NOT NULL,
    title TEXT NOT NULL,
    request TEXT NOT NULL DEFAULT '',
    explanation TEXT NOT NULL DEFAULT '',
    commands_json TEXT NOT NULL,
    undo_json TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('ai', 'engineer')),
    status TEXT NOT NULL CHECK (status IN ('draft', 'applying', 'done', 'undone', 'failed', 'rejected')),
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    decided_by TEXT,
    decided_at TEXT,
    result TEXT,
    diff_json TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_changes_created_at ON changes (created_at DESC);
`);
// A process that stopped mid-change cannot know how it ended
db.prepare(
  `UPDATE changes SET status = 'failed', result = 'Nodeus stopped during this change. Check the switch before trying again.' WHERE status = 'applying'`,
).run();

interface ChangeRow {
  id: string;
  device_id: string;
  hostname: string;
  commands_json: string;
  undo_json: string;
  status: string;
  title: string;
}

export interface DraftInput {
  title: string;
  commands: string[];
  undo: string[];
  explanation?: string;
}

/** Ports that lead to a switch we know */
export function uplinkPorts(device: LiveDevice, all: LiveDevice[]): string[] {
  const names = new Set(all.map((d) => d.hostname.toLowerCase()));
  return (device.facts?.neighbors ?? []).filter((n) => names.has(n.name.toLowerCase())).map((n) => n.localPort);
}

export function problemsWith(device: LiveDevice, all: LiveDevice[], draft: Pick<DraftInput, "commands">): string[] {
  return checkChange({ vendor: device.vendor, uplinkPorts: uplinkPorts(device, all) }, draft.commands);
}

function saveDraft(device: LiveDevice, draft: DraftInput, source: "ai" | "engineer", request: string, by: string): string {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO changes (id, device_id, hostname, title, request, explanation, commands_json, undo_json, source, status, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
  ).run(
    id,
    device.id,
    device.hostname,
    draft.title.slice(0, 120) || "Change",
    request.slice(0, 1000),
    (draft.explanation ?? "").slice(0, 1000),
    JSON.stringify(draft.commands),
    JSON.stringify(draft.undo),
    source,
    by,
    new Date().toISOString(),
  );
  return id;
}

const lines = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split("\n") : [])
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.trim())
    .filter(Boolean);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export interface ChangeRouteDeps extends DeviceRouteDeps {
  worker?: WorkerClient;
  collector?: Collector;
  /** Asks the AI for a draft. It gets text only and never a login. */
  draftWithAi: (device: LiveDevice, all: LiveDevice[], request: string, actor: { userId: string; email: string; ipAddress: string }) => Promise<DraftInput>;
}

export function registerChangeRoutes(app: Router, deps: ChangeRouteDeps): void {
  const reader = [deps.requireAuth, deps.requireRole(["operator", "admin"])] as never[];
  const engineer = [...reader, deps.requireMfaForMutations] as never[];
  const who = (req: Request) => (req as Request & { nodeusUser: { id: string; email: string } }).nodeusUser;
  const audit = (req: Request, action: string, target: string, outcome: "success" | "failure", metadata = {}) =>
    recordAuditEvent({
      actorUserId: who(req).id,
      actorEmail: who(req).email,
      action,
      target,
      ipAddress: deps.getClientIp(req),
      outcome,
      metadata,
    });
  const findDevice = (id: unknown, res: Response) => {
    const all = listLiveDevices();
    const device = all.find((d) => d.id === id);
    if (!device) res.status(404).json({ error: "No such device." });
    else if (!CHANGE_VENDORS.includes(device.vendor)) {
      res.status(400).json({ error: "Nodeus cannot change this switch brand yet." });
    } else return { device, all };
    return null;
  };

  app.get("/api/changes", ...reader, (_req: Request, res: Response) => {
    const rows = db.prepare(`SELECT * FROM changes ORDER BY created_at DESC LIMIT 100`).all() as Array<Record<string, string | null>>;
    res.json({
      changes: rows.map(({ commands_json, undo_json, diff_json, ...row }) => ({
        ...row,
        commands: JSON.parse(commands_json!),
        undo: JSON.parse(undo_json!),
        diff: diff_json ? JSON.parse(diff_json) : null,
      })),
    });
  });

  app.post("/api/changes", ...engineer, async (req: Request, res: Response) => {
    const found = findDevice(req.body?.deviceId, res);
    if (!found) return;
    const draft = { title: text(req.body.title, 120), commands: lines(req.body.commands), undo: [] as string[] };
    const problems = problemsWith(found.device, found.all, draft);
    if (problems.length) return void res.status(400).json({ error: problems[0], problems });
    if (!deps.worker) return void res.status(503).json({ error: "No collector is attached." });
    try {
      const config = await deps.worker.config(found.device.mgmt_ip, found.device.vendor);
      draft.undo = computeUndo(found.device.vendor, draft.commands, config);
    } catch (err) {
      const why = err instanceof Error ? err.message : "";
      return void res.status(502).json({ error: `Nodeus could not read the switch's current config, so it cannot work out an undo. ${why}` });
    }
    const id = saveDraft(found.device, draft, "engineer", "", who(req).email);
    audit(req, "change_drafted", found.device.hostname, "success", { source: "engineer" });
    res.status(201).json({ id });
  });

  app.post("/api/changes/ask", ...engineer, async (req: Request, res: Response) => {
    const found = findDevice(req.body?.deviceId, res);
    if (!found) return;
    const request = text(req.body.request, 1000);
    if (!request) return void res.status(400).json({ error: "Say what you want to change." });
    const user = who(req);
    const actor = { userId: user.id, email: user.email, ipAddress: deps.getClientIp(req) };
    let draft = await deps.draftWithAi(found.device, found.all, request, actor);
    let problems = problemsWith(found.device, found.all, draft);
    if (problems.length) {
      // One more try, told what was wrong. The same rules judge the second answer.
      const hint = `${request}\n\nYour last draft was refused: ${problems.slice(0, 5).join(" ")}`;
      draft = await deps.draftWithAi(found.device, found.all, hint, actor);
      problems = problemsWith(found.device, found.all, draft);
    }
    audit(req, "change_drafted", found.device.hostname, problems.length ? "failure" : "success", { source: "ai", refused: problems.length });
    if (problems.length) {
      // Shown so the engineer can see what the AI tried; it cannot be applied
      return void res.status(422).json({ error: "The AI's suggestion breaks the safety rules, so it was not kept.", problems, draft });
    }
    res.status(201).json({ id: saveDraft(found.device, draft, "ai", request, user.email) });
  });

  app.post("/api/changes/:id/reject", ...engineer, (req: Request, res: Response) => {
    const done = db
      .prepare(`UPDATE changes SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'draft'`)
      .run(who(req).email, new Date().toISOString(), String(req.params.id));
    if (!done.changes) return void res.status(409).json({ error: "This change is no longer waiting." });
    audit(req, "change_rejected", String(req.params.id), "success");
    res.json({ ok: true });
  });

  app.post("/api/changes/:id/apply", ...engineer, async (req: Request, res: Response) => {
    const { worker, collector } = deps;
    if (!worker) return void res.status(503).json({ error: "No collector is attached." });
    // The engineer's own switch login, used once and never stored or logged
    const username = text(req.body?.username, 64);
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!username || !password) return void res.status(400).json({ error: "Enter your own login for this switch." });

    const row = db.prepare(`SELECT * FROM changes WHERE id = ?`).get(String(req.params.id)) as ChangeRow | undefined;
    if (!row) return void res.status(404).json({ error: "No such change." });
    const found = findDevice(row.device_id, res);
    if (!found) return;
    const { device, all } = found;
    const draft = { commands: JSON.parse(row.commands_json) as string[] };
    // The network may have changed since the draft: this port may be an uplink now
    const problems = problemsWith(device, all, draft);
    if (problems.length) return void res.status(400).json({ error: problems[0], problems });
    const fingerprint = getSshHostKeyByIp(device.mgmt_ip);
    if (fingerprint?.status !== "pinned") {
      return void res.status(409).json({ error: "The switch identity (SSH key) is not confirmed. See Settings, Switch access." });
    }

    const claimed = db
      .prepare(
        `UPDATE changes SET status = 'applying', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'draft'
         AND NOT EXISTS (SELECT 1 FROM changes WHERE device_id = ? AND status = 'applying')`,
      )
      .run(who(req).email, new Date().toISOString(), row.id, device.id);
    if (!claimed.changes) return void res.status(409).json({ error: "This change was already decided, or another one is running on this switch." });

    let outcome: ChangeOutcome;
    try {
      outcome = await worker.post<ChangeOutcome>(
        "/internal/change",
        {
          hostIp: device.mgmt_ip,
          vendor: device.vendor,
          login: { username, password },
          fingerprint: fingerprint.fingerprint_sha256,
          commands: draft.commands,
          uplinkPorts: uplinkPorts(device, all),
          ports: portsNamed(draft.commands),
        },
        180_000,
      );
    } catch (err) {
      const why = err instanceof Error ? err.message : "The change failed.";
      const message = err instanceof NoAnswerError ? `${why} The change may have been made: check the switch before trying again.` : why;
      outcome = { status: "failed", message, before: [], after: [] };
    }
    const clean = (config: string[]) => stripVendorSecrets(config.join("\n")).text.split("\n");
    const diff = diffLines(clean(outcome.before), clean(outcome.after)).filter((l) => l.kind !== "context");
    db.prepare(`UPDATE changes SET status = ?, result = ?, diff_json = ? WHERE id = ?`).run(
      outcome.status,
      outcome.message,
      JSON.stringify(diff.slice(0, 400)),
      row.id,
    );
    const ok = outcome.status === "done";
    audit(req, "change_applied", device.hostname, ok ? "success" : "failure", { change: row.title, status: outcome.status });
    addDeviceEvent(device.id, ok ? "info" : "warning", `Change "${row.title}" by ${who(req).email}: ${outcome.message}`);
    if (ok && oxidizedConfigured) void requestBackup(device.hostname).catch(() => {});
    void collector?.pollOne(device);
    res.json({ status: outcome.status, message: outcome.message });
  });
}
