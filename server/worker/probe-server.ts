import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { parseIpv4Cidr, validateDeclaredCidrs, validateSeedIp } from "../discovery/cidr-guard.js";
import { buildReadOnlyCommand, type SwitchVendor } from "../ssh-guard.js";
import type {
  TransportHostProbe,
  TransportNeighborRecord,
  TransportSshVerifyResult,
  ZeroResultDiagnosticCode,
} from "../discovery/scan-engine.js";

/**
 * Pure worker-side transport contract.
 * Intentionally does NOT import server/db.ts or server/crypto-vault.ts
 * so discovery-worker never mounts SQLite or NODEUS_MASTER_KEY.
 */
export interface WorkerScanTransport {
  readonly kind: "unattached_live" | "simulated" | "real_ssh";
  readonly attached: boolean;
  probeSubnet(
    cidr: string,
    signal?: AbortSignal,
  ): Promise<{
    hostsProbed: number;
    aliveHosts: TransportHostProbe[];
    failed?: boolean;
    diagnostic?: Exclude<ZeroResultDiagnosticCode, "none">;
    error?: string;
  }>;
  crawlNeighbors(
    seedIps: string[],
    aliveIps: string[],
    signal?: AbortSignal,
  ): Promise<TransportNeighborRecord[]>;
  verifySshReadOnly(
    input: {
      hostIp: string;
      knownHostname?: string | null;
      vendorHint?: SwitchVendor;
      actionId?: string;
      actionParams?: Record<string, unknown>;
    },
    signal?: AbortSignal,
  ): Promise<TransportSshVerifyResult>;
}

export class UnattachedWorkerTransport implements WorkerScanTransport {
  readonly kind = "unattached_live" as const;
  readonly attached = false;

  async probeSubnet(_cidr: string) {
    return {
      hostsProbed: 0,
      aliveHosts: [],
      failed: true,
      diagnostic: "transport_not_configured" as const,
      error:
        "Live transport not attached — attach a read-only SSH/ICMP collector worker to scan real subnets.",
    };
  }

  async crawlNeighbors() {
    return [];
  }

  async verifySshReadOnly() {
    return {
      verified: false,
      error:
        "Live transport not attached — real SSH socket verification requires the attached collector worker.",
    };
  }
}

export interface CreateProbeServerOptions {
  token: string;
  transport?: WorkerScanTransport;
  maxBodyBytes?: string;
}

const VALID_VENDORS = new Set<SwitchVendor>(["cisco_iosxe", "huawei_vrp", "aruba_aoscx"]);

function timingSafeBearerMatch(authHeader: string | undefined, expectedToken: string): boolean {
  if (!expectedToken || !authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const provided = authHeader.slice("Bearer ".length).trim();
  if (!provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function asVendor(raw: unknown): SwitchVendor {
  if (typeof raw === "string" && VALID_VENDORS.has(raw as SwitchVendor)) {
    return raw as SwitchVendor;
  }
  return "cisco_iosxe";
}

function attachAbortOnClose(req: Request, res: Response): AbortController {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  req.on("close", onClose);
  res.on("finish", () => req.off("close", onClose));
  return controller;
}

export function createProbeServer(options: CreateProbeServerOptions) {
  const transport: WorkerScanTransport = options.transport ?? new UnattachedWorkerTransport();
  const expectedToken = (options.token || "").trim();

  if (!expectedToken || expectedToken.length < 16) {
    throw new Error(
      "[worker] NODEUS_WORKER_TOKEN must be configured (minimum 16 characters) before starting discovery-worker.",
    );
  }

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: options.maxBodyBytes ?? "64kb" }));

  // Minimal security headers for internal RPC traffic
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Unauthenticated liveness probe for Docker healthcheck (zero secrets or config leaked)
  app.get("/internal/health", (_req, res) => {
    res.json({
      status: "ok",
      role: "discovery-worker",
      transportKind: transport.kind,
      transportAttached: transport.attached,
    });
  });

  // Strict Bearer token verification for every RPC endpoint
  const requireWorkerAuth = (req: Request, res: Response, next: NextFunction) => {
    if (!timingSafeBearerMatch(req.headers.authorization, expectedToken)) {
      res.status(401).json({
        error: "unauthorized_worker_request",
        message: "Valid NODEUS_WORKER_TOKEN Bearer header is required.",
      });
      return;
    }
    next();
  };

  // Validate read-only SSH action + private RFC1918 seed IP, then run preflight
  app.post("/internal/preflight", requireWorkerAuth, async (req, res) => {
    const controller = attachAbortOnClose(req, res);
    const body = (req.body ?? {}) as {
      hostIp?: unknown;
      knownHostname?: unknown;
      vendorHint?: unknown;
      actionId?: unknown;
      actionParams?: unknown;
    };

    const seedCheck = validateSeedIp(typeof body.hostIp === "string" ? body.hostIp : "");
    if (!seedCheck.ok) {
      res.status(400).json({ error: "invalid_host_ip", message: seedCheck.error });
      return;
    }

    const vendorHint = asVendor(body.vendorHint);
    const actionId = typeof body.actionId === "string" ? body.actionId.trim() : "show_version";
    const actionParams =
      body.actionParams && typeof body.actionParams === "object" && !Array.isArray(body.actionParams)
        ? (body.actionParams as Record<string, unknown>)
        : {};

    const cmdCheck = buildReadOnlyCommand(vendorHint, actionId, actionParams);
    if (!cmdCheck.ok) {
      res.status(400).json({
        error: "disallowed_action",
        message: cmdCheck.error,
      });
      return;
    }

    try {
      const result = await transport.verifySshReadOnly(
        {
          hostIp: seedCheck.ip,
          knownHostname: typeof body.knownHostname === "string" ? body.knownHostname.slice(0, 128) : null,
          vendorHint,
          actionId: cmdCheck.action,
          actionParams,
        },
        controller.signal,
      );

      if (controller.signal.aborted) return;

      res.status(transport.attached ? 200 : 503).json({
        attached: transport.attached,
        transportKind: transport.kind,
        diagnostic: transport.attached ? "none" : "transport_not_configured",
        commandChecked: cmdCheck.command,
        result,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        res.status(499).json({ error: "aborted" });
        return;
      }
      res.status(502).json({
        error: "worker_probe_failed",
        message: err instanceof Error ? err.message : "Probe execution failed.",
      });
    }
  });

  // Scan batch endpoint: supports subnet reachability sweep, neighbor crawl, or ssh verify batch
  app.post("/internal/scan-batch", requireWorkerAuth, async (req, res) => {
    const controller = attachAbortOnClose(req, res);
    const body = (req.body ?? {}) as {
      operation?: unknown;
      cidr?: unknown;
      cidrs?: unknown;
      confirmLargeScope?: unknown;
      seedIps?: unknown;
      aliveIps?: unknown;
      hostIp?: unknown;
      knownHostname?: unknown;
      vendorHint?: unknown;
      actionId?: unknown;
      actionParams?: unknown;
    };

    const op = typeof body.operation === "string" ? body.operation : "probe_subnet";

    try {
      if (op === "probe_subnet") {
        const rawCidrs = Array.isArray(body.cidrs)
          ? body.cidrs.filter((v): v is string => typeof v === "string")
          : typeof body.cidr === "string"
            ? [body.cidr]
            : [];

        if (rawCidrs.length === 0) {
          res.status(400).json({ error: "missing_cidr", message: "Provide at least one RFC1918 CIDR." });
          return;
        }

        // Defensive RFC1918 validation inside the isolated worker
        const cidrCheck = validateDeclaredCidrs(rawCidrs, {
          confirmLargeScope: body.confirmLargeScope === true,
          maxCidrs: 32,
        });
        if (!cidrCheck.ok) {
          res.status(400).json({
            error: "invalid_cidr",
            message: cidrCheck.errors[0] ?? "CIDR validation failed.",
            errors: cidrCheck.errors,
          });
          return;
        }

        const results = [];
        for (const cidr of cidrCheck.cidrs) {
          if (controller.signal.aborted) {
            res.status(499).json({ error: "aborted" });
            return;
          }
          const parsed = parseIpv4Cidr(cidr);
          if (!parsed.ok) {
            res.status(400).json({ error: "invalid_cidr", message: parsed.error });
            return;
          }
          const probeRes = await transport.probeSubnet(parsed.cidr, controller.signal);
          results.push({ cidr: parsed.cidr, ...probeRes });
        }

        res.status(transport.attached ? 200 : 503).json({
          attached: transport.attached,
          transportKind: transport.kind,
          results,
        });
        return;
      }

      if (op === "crawl_neighbors") {
        const seedIps = Array.isArray(body.seedIps)
          ? body.seedIps.filter((v): v is string => typeof v === "string")
          : [];
        const aliveIps = Array.isArray(body.aliveIps)
          ? body.aliveIps.filter((v): v is string => typeof v === "string")
          : [];

        for (const ip of [...seedIps, ...aliveIps]) {
          const check = validateSeedIp(ip);
          if (!check.ok) {
            res.status(400).json({ error: "invalid_host_ip", message: check.error });
            return;
          }
        }

        const neighbors = await transport.crawlNeighbors(seedIps, aliveIps, controller.signal);
        res.status(transport.attached ? 200 : 503).json({
          attached: transport.attached,
          transportKind: transport.kind,
          neighbors,
        });
        return;
      }

      if (op === "verify_ssh") {
        const seedCheck = validateSeedIp(typeof body.hostIp === "string" ? body.hostIp : "");
        if (!seedCheck.ok) {
          res.status(400).json({ error: "invalid_host_ip", message: seedCheck.error });
          return;
        }
        const vendorHint = asVendor(body.vendorHint);
        const actionId = typeof body.actionId === "string" ? body.actionId.trim() : "show_version";
        const actionParams =
          body.actionParams && typeof body.actionParams === "object" && !Array.isArray(body.actionParams)
            ? (body.actionParams as Record<string, unknown>)
            : {};

        const cmdCheck = buildReadOnlyCommand(vendorHint, actionId, actionParams);
        if (!cmdCheck.ok) {
          res.status(400).json({ error: "disallowed_action", message: cmdCheck.error });
          return;
        }

        const result = await transport.verifySshReadOnly(
          {
            hostIp: seedCheck.ip,
            knownHostname: typeof body.knownHostname === "string" ? body.knownHostname.slice(0, 128) : null,
            vendorHint,
            actionId: cmdCheck.action,
            actionParams,
          },
          controller.signal,
        );

        res.status(transport.attached ? 200 : 503).json({
          attached: transport.attached,
          transportKind: transport.kind,
          commandChecked: cmdCheck.command,
          result,
        });
        return;
      }

      res.status(400).json({
        error: "unknown_operation",
        message: `Unsupported scan-batch operation "${op}".`,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        res.status(499).json({ error: "aborted" });
        return;
      }
      res.status(502).json({
        error: "worker_batch_failed",
        message: err instanceof Error ? err.message : "Scan batch execution failed.",
      });
    }
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === "object" && "type" in err && err.type === "entity.parse.failed") {
      res.status(400).json({ error: "bad_json" });
      return;
    }
    if (err && typeof err === "object" && "type" in err && err.type === "entity.too.large") {
      res.status(413).json({ error: "payload_too_large" });
      return;
    }
    next(err);
  });

  return app;
}

const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const port = Number(process.env.WORKER_PORT) || 3010;
  const host = (process.env.WORKER_HOST || "0.0.0.0").trim();
  const token = (process.env.NODEUS_WORKER_TOKEN || "").trim();
  const app = createProbeServer({ token });
  app.listen(port, host, () => {
    console.log(`[worker] discovery-worker listening on http://${host}:${port} (internal only)`);
  });
}
