import crypto from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import { db } from "../db.js";
import { resolveAiConfig } from "../ai-gateway.js";
import { isVaultPersistent } from "../crypto-vault.js";
import { recordAuditEvent } from "../security-audit.js";
import { asVendor } from "../ssh-guard.js";
import type { NodeusRole } from "../../src/shared/auth-roles.js";
import {
  commitApprovalBatch,
  getBatchCommitPreview,
  listDiscoveryBatches,
  undoApprovalBatch,
} from "./batch-service.js";
import { keptInNetbox, netboxConfigured, retireBatchInNetbox } from "../netbox.js";
import { validateDeclaredCidrs, validateSeedIp } from "./cidr-guard.js";
import {
  addIgnoreRule,
  countManagedDevices,
  countPendingCandidates,
  deleteDiscoverySecret,
  deleteIgnoreRule,
  getDiscoveryCredentialStatus,
  getServerDataMode,
  getSiteProfile,
  listIgnoreRules,
  listManagedDevices,
  listManagedLinks,
  updateSiteProfile,
  writeDiscoverySecret,
  type AiDefaultMode,
  type ApprovalPolicy,
  type DiscoveryCandidateRow,
  type HostnamePatternMode,
  type IgnoreRuleType,
  type MapPack,
} from "./db.js";
import { previewHostnamePattern, validateSafeRegex } from "./hostname-parser.js";
import {
  executeDiscoveryScan,
  getScanJob,
  listScanJobs,
  preflightSeedHost,
  setScanJobStatus,
  UnattachedLiveScanTransport,
  type ScanTransport,
} from "./scan-engine.js";
import { importAccessPoints } from "../campus-spots.js";
import { importSwitchList } from "./switch-list.js";
import { listSshHostKeys, reTrustSshHostKey } from "./tofu.js";

export interface DiscoveryAuthedUser {
  id: string;
  name: string;
  email: string;
  role: NodeusRole;
  mfaRequired: boolean;
  mfaEnrolled: boolean;
}

export interface DiscoveryAuthedRequest extends Request {
  nodeusUser?: DiscoveryAuthedUser;
}

export interface RegisterDiscoveryRoutesDeps<
  TReq extends DiscoveryAuthedRequest = DiscoveryAuthedRequest,
> {
  requireAuth: (req: TReq, res: Response, next: NextFunction) => unknown;
  requireRole: (
    allowed: NodeusRole[],
  ) => (req: TReq, res: Response, next: NextFunction) => unknown;
  requireMfaForMutations: (req: TReq, res: Response, next: NextFunction) => unknown;
  getClientIp: (req: Request) => string;
  liveTransport?: ScanTransport;
  /** Called after devices were added, so they are checked right away. */
  onDevicesChanged?: () => void;
}

function paramStr(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return raw[0] ?? "";
  return typeof raw === "string" ? raw : "";
}

export function isSandboxRequest(req: Request): boolean {
  const header = req.headers["x-nodeus-sandbox"];
  if (typeof header === "string" && (header === "true" || header === "1")) {
    return true;
  }
  const query = req.query as Record<string, unknown> | undefined;
  if (query && (query.sandbox === "true" || query.sandbox === "1")) {
    return true;
  }
  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body === "object" && body.sandbox === true) {
    return true;
  }
  return false;
}

export function rejectInSandboxMode(getClientIp: (req: Request) => string) {
  return (req: DiscoveryAuthedRequest, res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
      next();
      return;
    }
    if (isSandboxRequest(req)) {
      // This runs before sign-in is checked: without a user it would let anyone fill the audit log
      if (req.nodeusUser) {
        recordAuditEvent({
          actorUserId: req.nodeusUser.id,
          actorEmail: req.nodeusUser.email,
          action: "sandbox_mutation_blocked",
          target: req.path,
          ipAddress: getClientIp(req),
          outcome: "denied",
        });
      }
      res.status(403).json({
        error: "sandbox_read_only",
        message: "Sample Sandbox is strictly read-only. Exit to Live Setup to save changes.",
      });
      return;
    }
    next();
  };
}

export function registerDiscoveryRoutes<
  TReq extends DiscoveryAuthedRequest = DiscoveryAuthedRequest,
>(app: Router, deps: RegisterDiscoveryRoutesDeps<TReq>): void {
  const requireAuth = deps.requireAuth as unknown as RequestHandler;
  const requireRole = (allowed: NodeusRole[]) =>
    deps.requireRole(allowed) as unknown as RequestHandler;
  const requireMfaForMutations = deps.requireMfaForMutations as unknown as RequestHandler;
  const { getClientIp } = deps;
  const liveTransport: ScanTransport = deps.liveTransport ?? new UnattachedLiveScanTransport();
  const sandboxGuard = rejectInSandboxMode(getClientIp);

  // Enforce server-side read-only guard on all mutating /api requests carrying sandbox context
  app.use("/api", sandboxGuard);

  // A process that stopped mid-scan leaves its job "running" forever
  db.prepare(
    `UPDATE discovery_scan_jobs SET status = 'failed', error_summary = 'Nodeus restarted during this scan.' WHERE status = 'running'`,
  ).run();

  // A paused scan keeps running until its current step ends; its job must not be started again before then
  const activeScans = new Set<string>();

  /** Starts the scan and answers at once; the UI follows it through GET /scans/:id. */
  const startScan = (
    res: Response,
    scan: { existingJobId?: string; cidrs: string[]; seedIps: string[] },
    user: DiscoveryAuthedUser,
    ipAddress: string,
  ) => {
    const jobId = scan.existingJobId ?? crypto.randomUUID();
    if (activeScans.has(jobId)) {
      res.status(409).json({ error: "This scan is still running. Try again in a moment." });
      return;
    }
    activeScans.add(jobId);
    void executeDiscoveryScan({
      ...scan,
      newJobId: jobId,
      transport: liveTransport,
      actor: { userId: user.id, email: user.email, ipAddress },
    }).catch((err: unknown) => {
      console.error("[scan]", err);
      db.prepare(
        `UPDATE discovery_scan_jobs SET status = 'failed', finished_at = ?, error_summary = ? WHERE id = ?`,
      ).run(new Date().toISOString(), err instanceof Error ? err.message : "Scan failed.", jobId);
    }).finally(() => activeScans.delete(jobId));
    res.status(202).json(describeJob(getScanJob(jobId)!));
  };

  const describeJob = (job: NonNullable<ReturnType<typeof getScanJob>>) => ({
    job,
    progress: JSON.parse(job.progress_json || "{}"),
    failedSubnets: JSON.parse(job.failed_subnets_json || "[]"),
    diagnostics: JSON.parse(job.diagnostics_json || "{}"),
  });

  // 1. Onboarding status
  app.get("/api/onboarding/status", requireAuth, (_req, res) => {
    const ai = resolveAiConfig();
    const profile = getSiteProfile();
    const creds = getDiscoveryCredentialStatus();
    const dataMode = getServerDataMode();
    const managedDeviceCount = countManagedDevices();
    const pendingCandidateCount = countPendingCandidates();
    const hasSeedPreflightPassed = Boolean(profile.seedPreflightPassedAt);
    const hasAnyScan =
      (db.prepare(`SELECT COUNT(*) AS count FROM discovery_scan_jobs`).get() as { count: number })
        .count > 0;

    res.json({
      dataMode,
      mapPack: profile.mapPack,
      vaultPersistent: isVaultPersistent(),
      liveTransportAttached: liveTransport.attached,
      ai: { mode: ai.mode, model: ai.model },
      profile,
      credentials: creds,
      managedDeviceCount,
      pendingCandidateCount,
      hasSeedPreflightPassed,
      hasAnyScan,
      needsOnboarding: dataMode === "live" && managedDeviceCount === 0,
    });
  });

  // 2. Update site profile (Admin, MFA required)
  app.put(
    "/api/onboarding/profile",
    requireAuth,
    requireRole(["admin"]),
    requireMfaForMutations,
    (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      const body = (req.body ?? {}) as {
        siteName?: unknown;
        mapPack?: unknown;
        aiDefaultMode?: unknown;
        hostnamePatternMode?: unknown;
        hostnamePatternRegex?: unknown;
        approvalPolicy?: unknown;
        onboardingStep?: unknown;
        declaredCidrs?: unknown;
        seedIps?: unknown;
        confirmLargeScope?: unknown;
      };

      const patch: Parameters<typeof updateSiteProfile>[0] = {};

      if (typeof body.siteName === "string") {
        patch.siteName = body.siteName;
      }
      if (body.mapPack === "none" || body.mapPack === "sunway_campus") {
        patch.mapPack = body.mapPack as MapPack;
      }
      if (
        body.aiDefaultMode === "disabled" ||
        body.aiDefaultMode === "local" ||
        body.aiDefaultMode === "remote"
      ) {
        patch.aiDefaultMode = body.aiDefaultMode as AiDefaultMode;
      }
      if (
        body.approvalPolicy === "auto_high_confidence" ||
        body.approvalPolicy === "manual_all"
      ) {
        patch.approvalPolicy = body.approvalPolicy as ApprovalPolicy;
      }
      if (typeof body.onboardingStep === "number" && Number.isFinite(body.onboardingStep)) {
        patch.onboardingStep = Math.max(1, Math.min(4, Math.floor(body.onboardingStep)));
      }

      if (
        body.hostnamePatternMode === "standard" ||
        body.hostnamePatternMode === "custom" ||
        body.hostnamePatternMode === "manual"
      ) {
        patch.hostnamePatternMode = body.hostnamePatternMode as HostnamePatternMode;
      }
      if (typeof body.hostnamePatternRegex === "string") {
        const nextMode = patch.hostnamePatternMode ?? getSiteProfile().hostnamePatternMode;
        if (nextMode === "custom" && body.hostnamePatternRegex.trim()) {
          const check = validateSafeRegex(body.hostnamePatternRegex);
          if (!check.ok) {
            res.status(400).json({ error: check.error ?? "Invalid custom hostname regex." });
            return;
          }
        }
        patch.hostnamePatternRegex = body.hostnamePatternRegex.trim();
      }

      if (Array.isArray(body.declaredCidrs)) {
        const raw = body.declaredCidrs
          .filter((v): v is string => typeof v === "string")
          .map((s) => s.trim())
          .filter(Boolean);
        const validation = validateDeclaredCidrs(raw, {
          confirmLargeScope: body.confirmLargeScope === true,
        });
        if (!validation.ok) {
          res.status(400).json({
            error: validation.errors[0] ?? "Invalid CIDR scope.",
            errors: validation.errors,
            largeCidrs: validation.largeCidrs,
            requiresLargeScopeConfirm: validation.requiresLargeScopeConfirm,
          });
          return;
        }
        patch.declaredCidrs = validation.cidrs;
      }

      if (Array.isArray(body.seedIps)) {
        const validatedSeeds: string[] = [];
        for (const item of body.seedIps.slice(0, 16)) {
          if (typeof item !== "string" || !item.trim()) continue;
          const check = validateSeedIp(item);
          if (!check.ok) {
            res.status(400).json({ error: check.error });
            return;
          }
          if (!validatedSeeds.includes(check.ip)) validatedSeeds.push(check.ip);
        }
        patch.seedIps = validatedSeeds;
      }

      const updated = updateSiteProfile(patch, user.email);
      recordAuditEvent({
        actorUserId: user.id,
        actorEmail: user.email,
        action: "site_profile_updated",
        target: "nodeus_site_profile",
        ipAddress: getClientIp(req),
        outcome: "success",
        metadata: {
          onboardingStep: updated.onboardingStep,
          mapPack: updated.mapPack,
          approvalPolicy: updated.approvalPolicy,
          aiDefaultMode: updated.aiDefaultMode,
          hostnamePatternMode: updated.hostnamePatternMode,
          cidrCount: updated.declaredCidrs.length,
        },
      });

      res.json({ ok: true, profile: updated });
    },
  );

  // 3. Live hostname pattern preview tester
  app.post(
    "/api/onboarding/hostname-preview",
    requireAuth,
    requireRole(["operator", "admin"]),
    (req, res) => {
      const body = (req.body ?? {}) as {
        mode?: unknown;
        regex?: unknown;
        samples?: unknown;
      };
      const mode: HostnamePatternMode =
        body.mode === "custom" || body.mode === "manual" ? body.mode : "standard";
      const regex = typeof body.regex === "string" ? body.regex : "";
      const samples = Array.isArray(body.samples)
        ? body.samples.filter((v): v is string => typeof v === "string").slice(0, 25)
        : [];
      const preview = previewHostnamePattern(mode, regex, samples);
      if (!preview.ok) {
        res.status(400).json(preview);
        return;
      }
      res.json(preview);
    },
  );

  // 4. Write-only encrypted discovery credentials (Admin, MFA required)
  app.post(
    "/api/onboarding/credentials",
    requireAuth,
    requireRole(["admin"]),
    requireMfaForMutations,
    (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      const body = (req.body ?? {}) as {
        sshUser?: unknown;
        sshPassword?: unknown;
        sshKey?: unknown;
        clearSshPassword?: unknown;
        clearSshKey?: unknown;
        snmpv3User?: unknown;
        snmpv3Auth?: unknown;
        snmpv3Priv?: unknown;
        clearSnmpv3?: unknown;
      };

      const changedFields: string[] = [];

      if (typeof body.sshUser === "string" && body.sshUser.trim()) {
        writeDiscoverySecret("sshUser", body.sshUser.trim().slice(0, 64), user.email);
        changedFields.push("sshUser");
      }
      if (body.clearSshPassword === true) {
        deleteDiscoverySecret("sshPassword");
        changedFields.push("clearSshPassword");
      } else if (typeof body.sshPassword === "string" && body.sshPassword.trim()) {
        writeDiscoverySecret("sshPassword", body.sshPassword, user.email);
        changedFields.push("sshPassword");
      }
      if (body.clearSshKey === true) {
        deleteDiscoverySecret("sshKey");
        changedFields.push("clearSshKey");
      } else if (typeof body.sshKey === "string" && body.sshKey.trim()) {
        writeDiscoverySecret("sshKey", body.sshKey.trim(), user.email);
        changedFields.push("sshKey");
      }

      if (body.clearSnmpv3 === true) {
        deleteDiscoverySecret("snmpv3User");
        deleteDiscoverySecret("snmpv3Auth");
        deleteDiscoverySecret("snmpv3Priv");
        changedFields.push("clearSnmpv3");
      } else {
        if (typeof body.snmpv3User === "string" && body.snmpv3User.trim()) {
          writeDiscoverySecret("snmpv3User", body.snmpv3User.trim().slice(0, 64), user.email);
          changedFields.push("snmpv3User");
        }
        if (typeof body.snmpv3Auth === "string" && body.snmpv3Auth.trim()) {
          writeDiscoverySecret("snmpv3Auth", body.snmpv3Auth.trim(), user.email);
          changedFields.push("snmpv3Auth");
        }
        if (typeof body.snmpv3Priv === "string" && body.snmpv3Priv.trim()) {
          writeDiscoverySecret("snmpv3Priv", body.snmpv3Priv.trim(), user.email);
          changedFields.push("snmpv3Priv");
        }
      }

      recordAuditEvent({
        actorUserId: user.id,
        actorEmail: user.email,
        action: "discovery_credentials_updated",
        target: "nodeus_secrets",
        ipAddress: getClientIp(req),
        outcome: "success",
        metadata: { changedFields },
      });

      res.json({ ok: true, credentials: getDiscoveryCredentialStatus() });
    },
  );

  // 5. Mandatory 1-host seed preflight test (Operator/Admin, MFA required)
  app.post(
    "/api/onboarding/seed-preflight",
    requireAuth,
    requireRole(["operator", "admin"]),
    requireMfaForMutations,
    async (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      const body = (req.body ?? {}) as { seedIp?: unknown; vendorHint?: unknown };
      const rawSeed = typeof body.seedIp === "string" ? body.seedIp.trim() : "";
      const fallbackSeed = getSiteProfile().seedIps[0] ?? "";
      const seedIp = rawSeed || fallbackSeed;

      const check = validateSeedIp(seedIp);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }

      const result = await preflightSeedHost({
        seedIp: check.ip,
        transport: liveTransport,
        vendorHint: asVendor(body.vendorHint),
        actor: {
          userId: user.id,
          email: user.email,
          ipAddress: getClientIp(req),
        },
      });

      res.status(result.transportAttached ? 200 : 503).json(result);
    },
  );

  // 6. Discovery Scans
  app.get(
    "/api/discovery/scans",
    requireAuth,
    requireRole(["operator", "admin"]),
    (_req, res) => {
      res.json({ scans: listScanJobs(20) });
    },
  );

  app.get(
    "/api/discovery/scans/:id",
    requireAuth,
    requireRole(["operator", "admin"]),
    (req, res) => {
      const job = getScanJob(paramStr(req.params.id));
      if (!job) {
        res.status(404).json({ error: "Scan job not found." });
        return;
      }
      res.json(describeJob(job));
    },
  );

  app.post(
    "/api/discovery/scans",
    requireAuth,
    requireRole(["operator", "admin"]),
    requireMfaForMutations,
    async (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      const profile = getSiteProfile();
      const body = (req.body ?? {}) as {
        cidrs?: unknown;
        seedIps?: unknown;
        confirmLargeScope?: unknown;
      };

      const rawCidrs = Array.isArray(body.cidrs)
        ? body.cidrs.filter((v): v is string => typeof v === "string")
        : profile.declaredCidrs;

      const cidrCheck = validateDeclaredCidrs(rawCidrs, {
        confirmLargeScope: body.confirmLargeScope === true,
      });
      if (!cidrCheck.ok || cidrCheck.cidrs.length === 0) {
        res.status(400).json({
          error:
            cidrCheck.errors[0] ?? "Declare at least one private RFC1918 subnet before scanning.",
          errors: cidrCheck.errors,
          requiresLargeScopeConfirm: cidrCheck.requiresLargeScopeConfirm,
        });
        return;
      }

      const rawSeeds = Array.isArray(body.seedIps)
        ? body.seedIps.filter((v): v is string => typeof v === "string")
        : profile.seedIps;

      // Enforce 1-host seed preflight before bulk credentials fire
      if (liveTransport.attached && !profile.seedPreflightPassedAt) {
        res.status(409).json({
          error: "preflight_required",
          message:
            "Run the 1-Host Seed Preflight check in Step 2 before launching a full subnet scan.",
        });
        return;
      }

      startScan(res, { cidrs: cidrCheck.cidrs, seedIps: rawSeeds }, user, getClientIp(req));
    },
  );

  app.post(
    "/api/discovery/scans/:id/pause",
    requireAuth,
    requireRole(["operator", "admin"]),
    requireMfaForMutations,
    (req, res) => {
      const updated = setScanJobStatus(paramStr(req.params.id), "paused");
      if (!updated) {
        res.status(404).json({ error: "Scan job not found." });
        return;
      }
      res.json({ ok: true, job: updated });
    },
  );

  app.post(
    "/api/discovery/scans/:id/cancel",
    requireAuth,
    requireRole(["operator", "admin"]),
    requireMfaForMutations,
    (req, res) => {
      const updated = setScanJobStatus(paramStr(req.params.id), "cancelled");
      if (!updated) {
        res.status(404).json({ error: "Scan job not found." });
        return;
      }
      res.json({ ok: true, job: updated });
    },
  );

  app.post(
    "/api/discovery/scans/:id/resume",
    requireAuth,
    requireRole(["operator", "admin"]),
    requireMfaForMutations,
    async (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      const job = getScanJob(paramStr(req.params.id));
      if (!job) {
        res.status(404).json({ error: "Scan job not found." });
        return;
      }
      const cidrs = JSON.parse(job.cidrs_json || "[]") as string[];
      const seedIps = JSON.parse(job.seed_ips_json || "[]") as string[];
      startScan(res, { existingJobId: job.id, cidrs, seedIps }, user, getClientIp(req));
    },
  );

  app.post(
    "/api/discovery/scans/:id/retry-failed",
    requireAuth,
    requireRole(["operator", "admin"]),
    requireMfaForMutations,
    async (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      const job = getScanJob(paramStr(req.params.id));
      if (!job) {
        res.status(404).json({ error: "Scan job not found." });
        return;
      }
      const failedSubnets = JSON.parse(job.failed_subnets_json || "[]") as string[];
      if (failedSubnets.length === 0) {
        res.status(400).json({ error: "No failed subnets recorded on this scan job." });
        return;
      }
      const seedIps = JSON.parse(job.seed_ips_json || "[]") as string[];
      startScan(res, { cidrs: failedSubnets, seedIps }, user, getClientIp(req));
    },
  );

  // 7. Candidates & Triage
  app.get(
    "/api/discovery/candidates",
    requireAuth,
    requireRole(["operator", "admin"]),
    (req, res) => {
      const status = typeof req.query.status === "string" ? req.query.status : "";
      const rows = status
        ? (db
            .prepare(
              `SELECT * FROM discovery_candidates
               WHERE triage_status = ?
               ORDER BY confidence_score DESC, hostname ASC`,
            )
            .all(status) as DiscoveryCandidateRow[])
        : (db
            .prepare(
              `SELECT * FROM discovery_candidates
               ORDER BY confidence_score DESC, hostname ASC`,
            )
            .all() as DiscoveryCandidateRow[]);

      res.json({
        candidates: rows.map((row) => ({
          ...row,
          confidenceSignals: JSON.parse(row.confidence_signals_json || "[]"),
        })),
      });
    },
  );

  app.post(
    "/api/discovery/candidates/triage",
    requireAuth,
    requireRole(["operator", "admin"]),
    requireMfaForMutations,
    (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      const body = (req.body ?? {}) as {
        action?: unknown;
        candidateIds?: unknown;
        patch?: {
          building?: unknown;
          floor?: unknown;
          role?: unknown;
          manualNotes?: unknown;
        };
        ignoreRule?: {
          ruleType?: unknown;
          pattern?: unknown;
          reason?: unknown;
        };
        batchType?: unknown;
      };

      const action = typeof body.action === "string" ? body.action : "";
      const ids = Array.isArray(body.candidateIds)
        ? body.candidateIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        : [];

      if (action === "update" && ids.length > 0 && body.patch) {
        const now = new Date().toISOString();
        const building =
          typeof body.patch.building === "string" ? body.patch.building.trim().slice(0, 48) : undefined;
        const floor =
          typeof body.patch.floor === "string" ? body.patch.floor.trim().slice(0, 16) : undefined;
        const role =
          typeof body.patch.role === "string" ? body.patch.role.trim().slice(0, 32) : undefined;
        const notes =
          typeof body.patch.manualNotes === "string"
            ? body.patch.manualNotes.trim().slice(0, 400)
            : undefined;

        const tx = db.transaction(() => {
          for (const id of ids) {
            db.prepare(
              `UPDATE discovery_candidates
               SET building = COALESCE(?, building),
                   floor = COALESCE(?, floor),
                   role = COALESCE(?, role),
                   manual_notes = COALESCE(?, manual_notes),
                   updated_at = ?
               WHERE id = ?`,
            ).run(building ?? null, floor ?? null, role ?? null, notes ?? null, now, id);
          }
        });
        tx();
        res.json({ ok: true, updatedCount: ids.length });
        return;
      }

      if (action === "approve" && ids.length > 0) {
        try {
          const batchType =
            body.batchType === "auto_approved" ? "auto_approved" : "manual_approved";
          const result = commitApprovalBatch({
            candidateIds: ids,
            batchType,
            actor: {
              userId: user.id,
              email: user.email,
              ipAddress: getClientIp(req),
            },
          });
          deps.onDevicesChanged?.();
          res.json({ ok: true, ...result });
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : "Could not approve selected candidates.",
          });
        }
        return;
      }

      if (action === "dismiss" && ids.length > 0) {
        const now = new Date().toISOString();
        const tx = db.transaction(() => {
          for (const id of ids) {
            db.prepare(
              `UPDATE discovery_candidates SET triage_status = 'dismissed', updated_at = ? WHERE id = ?`,
            ).run(now, id);
          }
          if (body.ignoreRule && typeof body.ignoreRule.pattern === "string" && body.ignoreRule.pattern.trim()) {
            const ruleType: IgnoreRuleType =
              body.ignoreRule.ruleType === "cidr" ||
              body.ignoreRule.ruleType === "hostname_prefix" ||
              body.ignoreRule.ruleType === "chassis_serial"
                ? body.ignoreRule.ruleType
                : "ip";
            addIgnoreRule({
              ruleType,
              pattern: body.ignoreRule.pattern,
              reason: typeof body.ignoreRule.reason === "string" ? body.ignoreRule.reason : undefined,
              createdBy: user.email,
            });
          }
        });
        tx();
        recordAuditEvent({
          actorUserId: user.id,
          actorEmail: user.email,
          action: "discovery_candidates_dismissed",
          target: `${ids.length} candidates`,
          ipAddress: getClientIp(req),
          outcome: "success",
          metadata: { count: ids.length, ignoreRuleAdded: Boolean(body.ignoreRule?.pattern) },
        });
        res.json({ ok: true, dismissedCount: ids.length });
        return;
      }

      if (action === "restore" && ids.length > 0) {
        const now = new Date().toISOString();
        const tx = db.transaction(() => {
          for (const id of ids) {
            db.prepare(
              `UPDATE discovery_candidates SET triage_status = 'pending', updated_at = ? WHERE id = ? AND triage_status = 'dismissed'`,
            ).run(now, id);
          }
        });
        tx();
        res.json({ ok: true, restoredCount: ids.length });
        return;
      }

      res.status(400).json({ error: "Invalid triage action or empty candidate list." });
    },
  );

  // An existing switch list, loaded before the first scan
  app.post(
    "/api/discovery/import",
    requireAuth,
    requireRole(["admin"]),
    requireMfaForMutations,
    (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      try {
        const body = (req.body ?? {}) as { switches?: unknown; aps?: unknown };
        const result = importSwitchList(body.switches);
        const aps = body.aps ? importAccessPoints(body.aps) : null;
        recordAuditEvent({
          actorUserId: user.id,
          actorEmail: user.email,
          action: "switch_list_imported",
          target: `${result.added} switches`,
          ipAddress: getClientIp(req),
          outcome: "success",
          metadata: { added: result.added, known: result.known, refused: result.problems.length },
        });
        res.json({ ok: true, ...result, accessPoints: aps?.added ?? 0, problems: [...result.problems, ...(aps?.problems ?? [])] });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : "Could not read the switch list." });
      }
    },
  );

  // Ignore Rules
  app.get(
    "/api/discovery/ignore-rules",
    requireAuth,
    requireRole(["operator", "admin"]),
    (_req, res) => {
      res.json({ rules: listIgnoreRules() });
    },
  );

  app.delete(
    "/api/discovery/ignore-rules/:id",
    requireAuth,
    requireRole(["admin"]),
    requireMfaForMutations,
    (req, res) => {
      const deleted = deleteIgnoreRule(paramStr(req.params.id));
      res.status(deleted ? 200 : 404).json({ ok: deleted });
    },
  );

  // 8. Batches & Dry-run Commit Preview & Undo
  app.get(
    "/api/discovery/batches",
    requireAuth,
    requireRole(["operator", "admin"]),
    (_req, res) => {
      res.json({ batches: listDiscoveryBatches(50) });
    },
  );

  app.post(
    "/api/discovery/batches/:id/commit-preview",
    requireAuth,
    requireRole(["operator", "admin"]),
    (req, res) => {
      const preview = getBatchCommitPreview(paramStr(req.params.id));
      res.json(preview);
    },
  );

  app.post(
    "/api/discovery/batches/:id/undo",
    requireAuth,
    requireRole(["admin", "operator"]),
    requireMfaForMutations,
    async (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      // NetBox first: if it does not answer, nothing changes here and undo can be tried again
      if (netboxConfigured) await retireBatchInNetbox(paramStr(req.params.id));
      const keptIn = netboxConfigured ? keptInNetbox(paramStr(req.params.id)) : [];
      try {
        const result = undoApprovalBatch(paramStr(req.params.id), {
          userId: user.id,
          email: user.email,
          ipAddress: getClientIp(req),
        });
        res.json({ ok: true, ...result, keptInNetbox: keptIn });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Could not undo approval batch.",
        });
      }
    },
  );

  // 9. SSH Host Keys (TOFU)
  app.get(
    "/api/security/ssh-host-keys",
    requireAuth,
    requireRole(["admin", "operator"]),
    (_req, res) => {
      res.json({ hostKeys: listSshHostKeys() });
    },
  );

  app.post(
    "/api/security/ssh-host-keys/:id/trust",
    requireAuth,
    requireRole(["admin"]),
    requireMfaForMutations,
    (req: DiscoveryAuthedRequest, res) => {
      const user = req.nodeusUser!;
      const updated = reTrustSshHostKey(paramStr(req.params.id), {
        userId: user.id,
        email: user.email,
        ipAddress: getClientIp(req),
      });
      if (!updated) {
        res.status(404).json({ error: "SSH host key record not found." });
        return;
      }
      res.json({ ok: true, hostKey: updated });
    },
  );

  // 10. Managed Live Inventory & Topology (honest empty arrays when none approved)
  app.get("/api/managed/topology", requireAuth, (_req, res) => {
    res.json({
      dataMode: getServerDataMode(),
      devices: listManagedDevices(),
      links: listManagedLinks(),
    });
  });
}
