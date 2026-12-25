import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { parseIpv4Cidr, validateDeclaredCidrs, validateSeedIp } from "../discovery/cidr-guard.js";
import type { TransportNeighborRecord, TransportSshVerifyResult } from "../discovery/scan-engine.js";
import { asVendor, buildReadOnlyCommand, type SwitchVendor } from "../ssh-guard.js";
import { checkChange } from "../../src/shared/change-guard.js";
import { applyChange } from "./apply.js";
import { readConfig } from "./drivers.js";
import { connectSsh, SshHostKeyError, type SshLogin } from "./ssh.js";
import { LiveTransport } from "./live-transport.js";

/**
 * The only container that talks to switches. It has no database and no master key:
 * the gateway sends the login with each request, and nothing is kept here.
 */
export interface CreateProbeServerOptions {
  token: string;
  /** null = answer honestly that no collector is attached (used in tests). */
  transport?: LiveTransport | null;
  maxBodyBytes?: string;
}

const NOT_ATTACHED = "Live collector not attached.";

function bearerMatches(header: string | undefined, expected: string): boolean {
  const given = Buffer.from(header?.startsWith("Bearer ") ? header.slice(7).trim() : "", "utf8");
  const want = Buffer.from(expected, "utf8");
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

function badRequest(res: Response, error: string, message: string, extra: object = {}) {
  res.status(400).json({ error, message, ...extra });
}

function privateIps(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return [];
  const ips = raw.filter((v): v is string => typeof v === "string");
  return ips.every((ip) => validateSeedIp(ip).ok) ? ips : null;
}

function asLogin(raw: unknown): SshLogin | null {
  const l = raw as Partial<SshLogin> | undefined;
  return l && typeof l.username === "string" && l.username && (l.password || l.privateKey)
    ? { username: l.username, password: l.password ?? null, privateKey: l.privateKey ?? null }
    : null;
}

export function createProbeServer(options: CreateProbeServerOptions) {
  const expectedToken = (options.token || "").trim();
  if (expectedToken.length < 16) {
    throw new Error(
      "[worker] NODEUS_WORKER_TOKEN must be configured (minimum 16 characters) before starting discovery-worker.",
    );
  }
  const transport = options.transport ?? null;
  const about = { attached: Boolean(transport), transportKind: transport?.kind ?? "unattached_live" };

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: options.maxBodyBytes ?? "256kb" }));

  app.get("/internal/health", (_req, res) => {
    res.json({
      status: "ok",
      role: "discovery-worker",
      transportKind: about.transportKind,
      transportAttached: about.attached,
    });
  });

  app.use("/internal", (req, res, next) => {
    if (!bearerMatches(req.headers.authorization, expectedToken)) {
      res.status(401).json({
        error: "unauthorized_worker_request",
        message: "Valid NODEUS_WORKER_TOKEN Bearer header is required.",
      });
      return;
    }
    next();
  });

  app.post("/internal/ping", async (req, res) => {
    const ips = privateIps(req.body?.ips);
    if (!ips) return badRequest(res, "invalid_host_ip", "Only private IPv4 addresses are allowed.");
    if (!transport) return void res.status(503).json({ ...about, message: NOT_ATTACHED });
    res.json({ ...about, results: await transport.ping(ips) });
  });

  // Reads version, ports and neighbors from one switch
  app.post("/internal/facts", async (req, res) => {
    const ip = validateSeedIp(String(req.body?.hostIp ?? ""));
    if (!ip.ok) return badRequest(res, "invalid_host_ip", ip.error);
    const login = asLogin(req.body?.login);
    if (!login) return badRequest(res, "no_login", "No SSH login is saved.");
    if (!transport) return void res.status(503).json({ ...about, message: NOT_ATTACHED });
    const vendor = req.body?.vendor ? (String(req.body.vendor) as SwitchVendor) : undefined;
    res.json({
      ...about,
      ...(await transport.facts(ip.ip, login, req.body?.fingerprint ?? null, vendor)),
    });
  });

  app.post("/internal/config", async (req, res) => {
    const ip = validateSeedIp(String(req.body?.hostIp ?? ""));
    if (!ip.ok) return badRequest(res, "invalid_host_ip", ip.error);
    const login = asLogin(req.body?.login);
    if (!login) return badRequest(res, "no_login", "No SSH login is saved.");
    if (!transport) return void res.status(503).json({ ...about, message: NOT_ATTACHED });
    const ssh = await connectSsh({ hostIp: ip.ip, login, expectedFingerprint: req.body?.fingerprint ?? null });
    try {
      res.json({ config: await readConfig(ssh, String(req.body?.vendor) as SwitchVendor) });
    } finally {
      ssh.close();
    }
  });

  const changing = new Set<string>();
  // The only path that changes a switch. The rules are checked again here, so a fault or a break-in
  // in the gateway cannot push something they forbid.
  app.post("/internal/change", async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const ip = validateSeedIp(String(body.hostIp ?? ""));
    if (!ip.ok) return badRequest(res, "invalid_host_ip", ip.error);
    const login = asLogin(body.login);
    if (!login) return badRequest(res, "no_login", "A switch login is needed.");
    if (typeof body.fingerprint !== "string") return badRequest(res, "no_host_key", "The switch identity is unknown.");
    const vendor = String(body.vendor) as SwitchVendor;
    const commands = list(body.commands);
    const target = { vendor, uplinkPorts: list(body.uplinkPorts) };
    const problems = checkChange(target, commands);
    if (problems.length) return badRequest(res, "refused_by_rules", problems[0]);
    if (!transport) return void res.status(503).json({ ...about, message: NOT_ATTACHED });
    // The gateway may have given up waiting while this switch is still being typed to
    if (changing.has(ip.ip)) return badRequest(res, "busy", "Another change is still running on this switch.");
    changing.add(ip.ip);
    try {
      res.json(
        await applyChange({
          target: { hostIp: ip.ip, login, expectedFingerprint: body.fingerprint },
          vendor,
          commands,
          ports: list(body.ports),
        }),
      );
    } finally {
      changing.delete(ip.ip);
    }
  });

  app.post("/internal/preflight", async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ip = validateSeedIp(typeof body.hostIp === "string" ? body.hostIp : "");
    if (!ip.ok) return badRequest(res, "invalid_host_ip", ip.error);
    const action = typeof body.actionId === "string" ? body.actionId.trim() : "show_version";
    const cmd = buildReadOnlyCommand(asVendor(body.vendorHint), action);
    if (!cmd.ok) return badRequest(res, "disallowed_action", cmd.error);

    const login = asLogin(body.login);
    let result: TransportSshVerifyResult;
    if (!transport) result = { verified: false, error: NOT_ATTACHED };
    else if (!login) result = { verified: false, error: "No SSH login is saved. Enter one in step 2." };
    else {
      result = await transport.verifySshReadOnly(
        { hostIp: ip.ip },
        login,
        typeof body.fingerprint === "string" ? body.fingerprint : null,
      );
    }
    res.status(transport ? 200 : 503).json({ ...about, commandChecked: cmd.command, result });
  });

  app.post("/internal/scan-batch", async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const op = typeof body.operation === "string" ? body.operation : "probe_subnet";

    if (op === "probe_subnet") {
      const raw = Array.isArray(body.cidrs) ? body.cidrs : [body.cidr];
      const check = validateDeclaredCidrs(
        raw.filter((v): v is string => typeof v === "string"),
        { confirmLargeScope: body.confirmLargeScope === true, maxCidrs: 32 },
      );
      if (!check.ok || check.cidrs.length === 0) {
        return badRequest(res, "invalid_cidr", check.errors[0] ?? "Provide at least one private subnet.", {
          errors: check.errors,
        });
      }
      const results = [];
      for (const cidr of check.cidrs) {
        const parsed = parseIpv4Cidr(cidr);
        if (!parsed.ok) return badRequest(res, "invalid_cidr", parsed.error);
        results.push({
          cidr: parsed.cidr,
          ...(transport
            ? await transport.probeSubnet(parsed.cidr)
            : {
                hostsProbed: 0,
                aliveHosts: [],
                failed: true,
                diagnostic: "transport_not_configured",
                error: NOT_ATTACHED,
              }),
        });
      }
      res.status(transport ? 200 : 503).json({ ...about, results });
      return;
    }

    if (op === "crawl_neighbors") {
      const seeds = privateIps(body.seedIps);
      const alive = privateIps(body.aliveIps);
      if (!seeds || !alive) {
        return badRequest(res, "invalid_host_ip", "Only private IPv4 addresses are allowed.");
      }
      const login = asLogin(body.login);
      const neighbors: TransportNeighborRecord[] =
        transport && login
          ? await transport.crawlNeighbors(
              seeds,
              alive,
              login,
              (body.fingerprints ?? {}) as Record<string, string>,
            )
          : [];
      res.status(transport ? 200 : 503).json({ ...about, neighbors });
      return;
    }
    badRequest(res, "unknown_operation", `Unsupported scan-batch operation "${op}".`);
  });

  // Express 5 sends rejected handlers here
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const type = (err as { type?: string } | null)?.type;
    if (type === "entity.parse.failed") return badRequest(res, "bad_json", "Bad JSON.");
    if (type === "entity.too.large") return void res.status(413).json({ error: "payload_too_large" });
    res.status(502).json({
      error: "worker_probe_failed",
      message: err instanceof Error ? err.message : "Probe failed.",
      newFingerprint: err instanceof SshHostKeyError ? err.fingerprint : undefined,
    });
  });

  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.WORKER_PORT) || 3010;
  const host = (process.env.WORKER_HOST || "127.0.0.1").trim();
  createProbeServer({
    token: process.env.NODEUS_WORKER_TOKEN || "",
    transport: new LiveTransport(),
  }).listen(port, host, () => {
    console.log(`[worker] listening on http://${host}:${port} (internal only)`);
  });
}
