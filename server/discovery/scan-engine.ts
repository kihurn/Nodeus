import crypto from "node:crypto";
import { db } from "../db.js";
import { recordAuditEvent } from "../security-audit.js";
import { buildReadOnlyCommand, type SwitchVendor } from "../ssh-guard.js";
import { evaluateDiscoveryConfidence } from "./confidence.js";
import {
  getSiteProfile,
  listIgnoreRules,
  listManagedDevices,
  updateSiteProfile,
  type DiscoveryCandidateRow,
  type ScanJobRow,
  type ScanJobStatus,
  type ScanStage,
} from "./db.js";
import { parseHostnameByMode } from "./hostname-parser.js";
import { verifyOrPinSshHostKey } from "./tofu.js";
import { accessPointIps, watchAccessPoints } from "../campus-spots.js";
import { findImported, watchImported } from "./switch-list.js";

export type ZeroResultDiagnosticCode =
  | "none"
  | "no_route"
  | "firewall_or_icmp_blocked"
  | "ssh_auth_rejected"
  | "transport_not_configured";

export interface TransportHostProbe {
  ip: string;
  reachable: boolean;
  diagnostic?: Exclude<ZeroResultDiagnosticCode, "none">;
}

export interface TransportNeighborRecord {
  hostname: string;
  mgmtIp: string;
  parentRef: string | null;
  localPort?: string | null;
  parentPort?: string | null;
  sysLocation?: string | null;
}

export interface TransportSshVerifyResult {
  verified: boolean;
  authRejected?: boolean;
  /** The SSH key differs from the pinned one; the login was not sent. */
  hostKeyChanged?: boolean;
  hostname?: string;
  chassisSerial?: string | null;
  vendor?: string;
  model?: string | null;
  osVersion?: string | null;
  sysLocation?: string | null;
  readOnlyLikely?: boolean;
  privilegeHint?: string | null;
  commandExecuted?: string;
  hostKeyType?: string;
  hostKeyFingerprintSha256?: string;
  error?: string;
}

/**
 * Clean abstraction separating discovery orchestration from raw ICMP/SSH sockets.
 * Never fabricate live network responses in production live mode.
 */
export interface ScanTransport {
  readonly kind: "unattached_live" | "simulated" | "real_ssh";
  readonly attached: boolean;
  probeSubnet(cidr: string): Promise<{
    hostsProbed: number;
    aliveHosts: TransportHostProbe[];
    failed?: boolean;
    diagnostic?: Exclude<ZeroResultDiagnosticCode, "none">;
    error?: string;
  }>;
  crawlNeighbors(seedIps: string[], aliveIps: string[]): Promise<TransportNeighborRecord[]>;
  verifySshReadOnly(input: {
    hostIp: string;
    knownHostname?: string | null;
    vendorHint?: SwitchVendor;
  }): Promise<TransportSshVerifyResult>;
}

/**
 * Honest default transport for live mode when OS-level ICMP/SSH sockets
 * are not attached to this container/process yet.
 */
export class UnattachedLiveScanTransport implements ScanTransport {
  readonly kind = "unattached_live" as const;
  readonly attached = false;

  async probeSubnet(_cidr: string) {
    return {
      hostsProbed: 0,
      aliveHosts: [],
      failed: true,
      diagnostic: "transport_not_configured" as const,
      error: "Live transport not attached — attach a read-only SSH/ICMP collector worker to scan real subnets.",
    };
  }

  async crawlNeighbors() {
    return [];
  }

  async verifySshReadOnly() {
    return {
      verified: false,
      error: "Live transport not attached — real SSH socket verification requires the attached collector worker.",
    };
  }
}

export interface SimulatedFixtureHost {
  hostname: string;
  mgmtIp: string;
  cidr: string;
  chassisSerial: string;
  vendor: SwitchVendor;
  model: string;
  osVersion: string;
  parentRef: string | null;
  localPort?: string;
  parentPort?: string;
  sysLocation?: string;
  sshVerified: boolean;
  authRejected?: boolean;
  readOnlyLikely?: boolean;
  privilegeHint?: string;
  hostKeyFingerprintSha256: string;
}

/**
 * Deterministic simulated transport used strictly in automated tests
 * and explicit demo/sandbox checks — never auto-selected in live mode.
 */
export class SimulatedScanTransport implements ScanTransport {
  readonly kind = "simulated" as const;
  readonly attached = true;
  private readonly hosts: SimulatedFixtureHost[];
  private readonly failCidrs: Set<string>;
  private readonly diagnosticByCidr: Map<string, Exclude<ZeroResultDiagnosticCode, "none">>;

  constructor(options: {
    hosts: SimulatedFixtureHost[];
    failCidrs?: string[];
    diagnosticByCidr?: Record<string, Exclude<ZeroResultDiagnosticCode, "none">>;
  }) {
    this.hosts = options.hosts;
    this.failCidrs = new Set(options.failCidrs ?? []);
    this.diagnosticByCidr = new Map(Object.entries(options.diagnosticByCidr ?? {}));
  }

  async probeSubnet(cidr: string) {
    if (this.failCidrs.has(cidr)) {
      return {
        hostsProbed: 0,
        aliveHosts: [],
        failed: true,
        diagnostic: this.diagnosticByCidr.get(cidr) ?? "firewall_or_icmp_blocked",
        error: `No reachable hosts on ${cidr}`,
      };
    }
    const matching = this.hosts.filter((h) => h.cidr === cidr);
    return {
      hostsProbed: Math.max(matching.length * 4, matching.length),
      aliveHosts: matching.map((h) => ({ ip: h.mgmtIp, reachable: true })),
    };
  }

  async crawlNeighbors(_seedIps: string[], aliveIps: string[]) {
    const alive = new Set(aliveIps);
    return this.hosts
      .filter((h) => alive.has(h.mgmtIp))
      .map((h) => ({
        hostname: h.hostname,
        mgmtIp: h.mgmtIp,
        parentRef: h.parentRef,
        localPort: h.localPort ?? "Gi1/0/48",
        parentPort: h.parentPort ?? "Te1/1/1",
        sysLocation: h.sysLocation ?? null,
      }));
  }

  async verifySshReadOnly(input: {
    hostIp: string;
    knownHostname?: string | null;
    vendorHint?: SwitchVendor;
  }): Promise<TransportSshVerifyResult> {
    const host = this.hosts.find((h) => h.mgmtIp === input.hostIp);
    const built = buildReadOnlyCommand(host?.vendor ?? input.vendorHint ?? "cisco_iosxe", "show_version");
    if (!host) {
      return {
        verified: false,
        error: `Host ${input.hostIp} unreachable during SSH preflight.`,
      };
    }
    if (host.authRejected) {
      return {
        verified: false,
        authRejected: true,
        error: `SSH authentication rejected by ${host.mgmtIp}. Check read-only username/key.`,
      };
    }
    if (!host.sshVerified) {
      return {
        verified: false,
        error: `SSH verification unavailable on ${host.mgmtIp}.`,
      };
    }
    return {
      verified: true,
      hostname: host.hostname,
      chassisSerial: host.chassisSerial,
      vendor: host.vendor,
      model: host.model,
      osVersion: host.osVersion,
      sysLocation: host.sysLocation ?? null,
      readOnlyLikely: host.readOnlyLikely ?? true,
      privilegeHint: host.privilegeHint ?? "privilege 1 (read-only)",
      commandExecuted: built.ok ? built.command : "show version",
      hostKeyType: "ssh-ed25519",
      hostKeyFingerprintSha256: host.hostKeyFingerprintSha256,
    };
  }
}

export interface RateLimitPolicy {
  maxConcurrency: number;
  minDelayMs: number;
}

const DEFAULT_RATE_LIMIT: RateLimitPolicy = {
  maxConcurrency: 4,
  minDelayMs: 0,
};

async function runWithConcurrency<T, R>(
  items: T[],
  policy: RateLimitPolicy,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  const count = Math.max(1, Math.min(policy.maxConcurrency, items.length || 1));

  async function loop() {
    while (cursor < items.length) {
      const idx = cursor++;
      if (policy.minDelayMs > 0) {
        await new Promise((r) => setTimeout(r, policy.minDelayMs));
      }
      results[idx] = await worker(items[idx]);
    }
  }

  await Promise.all(Array.from({ length: count }, () => loop()));
  return results;
}

export interface SeedPreflightOutcome {
  ok: boolean;
  hostIp: string;
  transportAttached: boolean;
  diagnostic: ZeroResultDiagnosticCode;
  commandChecked: string;
  hostname: string | null;
  vendor: string | null;
  model: string | null;
  osVersion: string | null;
  readOnlyLikely: boolean;
  privilegeHint: string | null;
  tofu: {
    status: "pinned" | "drift_alert" | "skipped";
    firstSeen: boolean;
    changed: boolean;
    fingerprintSha256: string | null;
    message: string;
  };
  message: string;
}

/**
 * 1-Host Seed Preflight: always validates ONE seed IP before a bulk scan
 * can fire credentials across a full subnet.
 */
export async function preflightSeedHost(input: {
  seedIp: string;
  transport: ScanTransport;
  vendorHint?: SwitchVendor;
  actor: { userId?: string | null; email?: string | null; ipAddress?: string | null };
}): Promise<SeedPreflightOutcome> {
  const cmdCheck = buildReadOnlyCommand(input.vendorHint ?? "cisco_iosxe", "show_version");
  const commandChecked = cmdCheck.ok ? cmdCheck.command : "show version";

  if (!input.transport.attached) {
    recordAuditEvent({
      actorUserId: input.actor.userId,
      actorEmail: input.actor.email,
      action: "seed_preflight_unattached",
      target: input.seedIp,
      ipAddress: input.actor.ipAddress,
      outcome: "denied",
    });
    return {
      ok: false,
      hostIp: input.seedIp,
      transportAttached: false,
      diagnostic: "transport_not_configured",
      commandChecked,
      hostname: null,
      vendor: null,
      model: null,
      osVersion: null,
      readOnlyLikely: false,
      privilegeHint: null,
      tofu: {
        status: "skipped",
        firstSeen: false,
        changed: false,
        fingerprintSha256: null,
        message: "Live transport not attached — no SSH handshake attempted.",
      },
      message: "Live transport not attached — attach the real SSH/ICMP collector worker to verify a live seed host.",
    };
  }

  const verify = await input.transport.verifySshReadOnly({
    hostIp: input.seedIp,
    vendorHint: input.vendorHint,
  });

  if (verify.verified && !verify.hostKeyFingerprintSha256) {
    verify.verified = false;
    verify.error = "The switch returned no SSH host key, so its identity cannot be checked.";
  }

  if (!verify.verified) {
    if (verify.hostKeyChanged && verify.hostKeyFingerprintSha256) {
      verifyOrPinSshHostKey({
        hostIp: input.seedIp,
        fingerprintSha256: verify.hostKeyFingerprintSha256,
        actor: input.actor,
      });
    }
    const diagnostic: ZeroResultDiagnosticCode = verify.authRejected
      ? "ssh_auth_rejected"
      : "no_route";
    recordAuditEvent({
      actorUserId: input.actor.userId,
      actorEmail: input.actor.email,
      action: "seed_preflight_failed",
      target: input.seedIp,
      ipAddress: input.actor.ipAddress,
      outcome: "failure",
      metadata: { diagnostic },
    });
    return {
      ok: false,
      hostIp: input.seedIp,
      transportAttached: true,
      diagnostic,
      commandChecked,
      hostname: null,
      vendor: null,
      model: null,
      osVersion: null,
      readOnlyLikely: false,
      privilegeHint: null,
      tofu: {
        status: "skipped",
        firstSeen: false,
        changed: false,
        fingerprintSha256: null,
        message: "Host key check skipped because SSH verification failed.",
      },
      message: verify.error ?? "Seed host preflight failed.",
    };
  }

  const tofuRes = verifyOrPinSshHostKey({
    hostIp: input.seedIp,
    hostname: verify.hostname ?? null,
    keyType: verify.hostKeyType ?? "ssh-ed25519",
    fingerprintSha256: verify.hostKeyFingerprintSha256!,
    actor: input.actor,
  });

  if (!tofuRes.allowed) {
    return {
      ok: false,
      hostIp: input.seedIp,
      transportAttached: true,
      diagnostic: "ssh_auth_rejected",
      commandChecked: verify.commandExecuted ?? commandChecked,
      hostname: verify.hostname ?? null,
      vendor: verify.vendor ?? null,
      model: verify.model ?? null,
      osVersion: verify.osVersion ?? null,
      readOnlyLikely: verify.readOnlyLikely ?? true,
      privilegeHint: verify.privilegeHint ?? null,
      tofu: {
        status: tofuRes.status,
        firstSeen: tofuRes.firstSeen,
        changed: tofuRes.changed,
        fingerprintSha256: tofuRes.row.fingerprint_sha256,
        message: tofuRes.message,
      },
      message: tofuRes.message,
    };
  }

  // Persist preflight verification timestamp (never stores credentials)
  updateSiteProfile(
    {
      seedPreflightPassedAt: new Date().toISOString(),
      seedPreflightHost: input.seedIp,
    },
    input.actor.email ?? null,
  );

  recordAuditEvent({
    actorUserId: input.actor.userId,
    actorEmail: input.actor.email,
    action: "seed_preflight_passed",
    target: input.seedIp,
    ipAddress: input.actor.ipAddress,
    outcome: "success",
    metadata: { vendor: verify.vendor ?? "unknown", readOnlyLikely: verify.readOnlyLikely ?? true },
  });

  return {
    ok: true,
    hostIp: input.seedIp,
    transportAttached: true,
    diagnostic: "none",
    commandChecked: verify.commandExecuted ?? commandChecked,
    hostname: verify.hostname ?? null,
    vendor: verify.vendor ?? null,
    model: verify.model ?? null,
    osVersion: verify.osVersion ?? null,
    readOnlyLikely: verify.readOnlyLikely ?? true,
    privilegeHint: verify.privilegeHint ?? "privilege 1 (read-only)",
    tofu: {
      status: tofuRes.status,
      firstSeen: tofuRes.firstSeen,
      changed: tofuRes.changed,
      fingerprintSha256: tofuRes.row.fingerprint_sha256,
      message: tofuRes.message,
    },
    message: verify.readOnlyLikely === false
      ? "Seed host reachable, but account appears to have elevated privileges. Switch to a read-only account before bulk scanning."
      : "Seed host verified with read-only allowlisted command and pinned TOFU fingerprint.",
  };
}

export interface ScanProgressState {
  hostsProbed: number;
  aliveCount: number;
  lldpNeighborsFound: number;
  sshVerifiedCount: number;
  candidatesSaved: number;
  highConfidenceCount: number;
  reviewQueueCount: number;
  ignoredCount: number;
  tofuBlockedCount: number;
  completedSubnets: string[];
  stages: Array<{
    stage: ScanStage;
    label: string;
    status: "pending" | "running" | "done" | "failed" | "skipped";
    detail: string;
  }>;
}

export interface ScanDiagnosticsState {
  code: ZeroResultDiagnosticCode;
  message: string;
  suggestions: string[];
}

export function getScanJob(id: string): ScanJobRow | null {
  const row = db
    .prepare(`SELECT * FROM discovery_scan_jobs WHERE id = ?`)
    .get(id) as ScanJobRow | undefined;
  return row ?? null;
}

export function listScanJobs(limit = 20): ScanJobRow[] {
  return db
    .prepare(`SELECT * FROM discovery_scan_jobs ORDER BY started_at DESC LIMIT ?`)
    .all(Math.min(100, Math.max(1, limit))) as ScanJobRow[];
}

export function setScanJobStatus(id: string, nextStatus: ScanJobStatus): ScanJobRow | null {
  const existing = getScanJob(id);
  if (!existing) return null;
  const finishedAt =
    nextStatus === "cancelled" || nextStatus === "completed" || nextStatus === "failed"
      ? new Date().toISOString()
      : existing.finished_at;
  db.prepare(`UPDATE discovery_scan_jobs SET status = ?, finished_at = ? WHERE id = ?`).run(
    nextStatus,
    finishedAt,
    id,
  );
  return getScanJob(id);
}

function defaultStages(): ScanProgressState["stages"] {
  return [
    { stage: "reachability", label: "Subnet Reachability Sweep", status: "pending", detail: "Waiting to probe declared CIDRs" },
    { stage: "lldp", label: "LLDP / CDP Neighbor Crawl", status: "pending", detail: "Waiting for reachable hosts" },
    { stage: "ssh_verify", label: "Read-Only SSH Verification", status: "pending", detail: "Waiting for neighbor crawl" },
    { stage: "scoring", label: "Location & Confidence Scoring", status: "pending", detail: "Waiting for verification" },
  ];
}

function persistProgress(
  jobId: string,
  stage: ScanStage,
  progress: ScanProgressState,
  failedSubnets: string[],
  diagnostics: ScanDiagnosticsState,
) {
  db.prepare(
    `UPDATE discovery_scan_jobs
     SET stage = ?, progress_json = ?, failed_subnets_json = ?, diagnostics_json = ?
     WHERE id = ?`,
  ).run(
    stage,
    JSON.stringify(progress),
    JSON.stringify(failedSubnets),
    JSON.stringify(diagnostics),
    jobId,
  );
}

function isJobHalted(jobId: string): "paused" | "cancelled" | null {
  const row = db
    .prepare(`SELECT status FROM discovery_scan_jobs WHERE id = ?`)
    .get(jobId) as { status: ScanJobStatus } | undefined;
  if (!row) return "cancelled";
  if (row.status === "paused" || row.status === "cancelled") return row.status;
  return null;
}

/**
 * Executes a 4-stage discovery scan job with pause/cancel checks, TOFU verification,
 * polite rate limiting, honest unattached-transport handling, and diagnostic classification.
 */
export async function executeDiscoveryScan(input: {
  cidrs: string[];
  seedIps: string[];
  transport: ScanTransport;
  existingJobId?: string;
  /** Id for a new job, so the caller can answer before the scan ends. */
  newJobId?: string;
  rateLimit?: RateLimitPolicy;
  actor: { userId?: string | null; email?: string | null; ipAddress?: string | null };
}): Promise<{ job: ScanJobRow; candidates: DiscoveryCandidateRow[]; progress: ScanProgressState; diagnostics: ScanDiagnosticsState }> {
  const now = new Date().toISOString();
  const jobId = input.existingJobId ?? input.newJobId ?? crypto.randomUUID();
  const rateLimit = input.rateLimit ?? DEFAULT_RATE_LIMIT;
  const profile = getSiteProfile();

  const progress: ScanProgressState = {
    hostsProbed: 0,
    aliveCount: 0,
    lldpNeighborsFound: 0,
    sshVerifiedCount: 0,
    candidatesSaved: 0,
    highConfidenceCount: 0,
    reviewQueueCount: 0,
    ignoredCount: 0,
    tofuBlockedCount: 0,
    completedSubnets: [],
    stages: defaultStages(),
  };
  const failedSubnets: string[] = [];
  let diagnostics: ScanDiagnosticsState = {
    code: "none",
    message: "",
    suggestions: [],
  };

  if (!input.existingJobId) {
    db.prepare(
      `INSERT INTO discovery_scan_jobs (
        id, status, stage, cidrs_json, seed_ips_json, progress_json,
        failed_subnets_json, diagnostics_json, started_by, started_at
      ) VALUES (?, 'running', 'reachability', ?, ?, ?, '[]', '{}', ?, ?)`,
    ).run(
      jobId,
      JSON.stringify(input.cidrs),
      JSON.stringify(input.seedIps),
      JSON.stringify(progress),
      input.actor.email ?? null,
      now,
    );
  } else {
    db.prepare(
      `UPDATE discovery_scan_jobs SET status = 'running', stage = 'reachability', error_summary = NULL WHERE id = ?`,
    ).run(jobId);
  }

  recordAuditEvent({
    actorUserId: input.actor.userId,
    actorEmail: input.actor.email,
    action: "discovery_scan_started",
    target: jobId,
    ipAddress: input.actor.ipAddress,
    outcome: "success",
    metadata: {
      subnetCount: input.cidrs.length,
      transport: input.transport.kind,
    },
  });

  // Honest fail-closed behavior when live sockets are not attached
  if (!input.transport.attached) {
    progress.stages[0].status = "failed";
    progress.stages[0].detail = "Live transport not attached";
    progress.stages[1].status = "skipped";
    progress.stages[2].status = "skipped";
    progress.stages[3].status = "skipped";
    failedSubnets.push(...input.cidrs);
    diagnostics = {
      code: "transport_not_configured",
      message:
        "Live transport not attached. Nodeus will never invent fake switches in live mode.",
      suggestions: [
        "Attach the read-only ICMP/LLDP/SSH collector worker (Phase D packaging).",
        "Or open Explore Sample Sandbox to preview the approval workflow without touching live data.",
      ],
    };
    persistProgress(jobId, "reachability", progress, failedSubnets, diagnostics);
    db.prepare(
      `UPDATE discovery_scan_jobs SET status = 'failed', finished_at = ?, error_summary = ? WHERE id = ?`,
    ).run(new Date().toISOString(), diagnostics.message, jobId);

    return {
      job: getScanJob(jobId)!,
      candidates: [],
      progress,
      diagnostics,
    };
  }

  // Stage 1: Reachability Sweep
  progress.stages[0].status = "running";
  persistProgress(jobId, "reachability", progress, failedSubnets, diagnostics);

  const aliveIps: string[] = [];
  let sawDiagnostic: ZeroResultDiagnosticCode = "none";
  const probeResults = await runWithConcurrency(input.cidrs, rateLimit, async (cidr) => {
    if (isJobHalted(jobId)) return null;
    const res = await input.transport.probeSubnet(cidr);
    return { cidr, res };
  });

  const haltedAfterReach = isJobHalted(jobId);
  if (haltedAfterReach) {
    persistProgress(jobId, "reachability", progress, failedSubnets, diagnostics);
    return { job: getScanJob(jobId)!, candidates: [], progress, diagnostics };
  }

  for (const item of probeResults) {
    if (!item) continue;
    progress.hostsProbed += item.res.hostsProbed;
    if (item.res.failed) {
      failedSubnets.push(item.cidr);
      if (item.res.diagnostic) sawDiagnostic = item.res.diagnostic;
    } else {
      progress.completedSubnets.push(item.cidr);
      for (const h of item.res.aliveHosts) {
        if (h.reachable) aliveIps.push(h.ip);
      }
    }
  }
  progress.aliveCount = aliveIps.length;
  watchImported(aliveIps);
  watchAccessPoints(aliveIps);
  progress.stages[0].status = failedSubnets.length === input.cidrs.length ? "failed" : "done";
  progress.stages[0].detail = `Probed ${progress.hostsProbed} addresses · ${progress.aliveCount} alive across ${progress.completedSubnets.length}/${input.cidrs.length} subnets`;

  if (aliveIps.length === 0) {
    const code: ZeroResultDiagnosticCode =
      sawDiagnostic !== "none" ? sawDiagnostic : "firewall_or_icmp_blocked";
    diagnostics = classifyZeroResultDiagnostic(code);
    progress.stages[1].status = "skipped";
    progress.stages[2].status = "skipped";
    progress.stages[3].status = "skipped";
    persistProgress(jobId, "reachability", progress, failedSubnets, diagnostics);
    db.prepare(
      `UPDATE discovery_scan_jobs SET status = 'completed', finished_at = ?, error_summary = ? WHERE id = ?`,
    ).run(new Date().toISOString(), diagnostics.message, jobId);
    return { job: getScanJob(jobId)!, candidates: [], progress, diagnostics };
  }

  // Stage 2: LLDP / CDP Neighbor Crawl
  progress.stages[1].status = "running";
  persistProgress(jobId, "lldp", progress, failedSubnets, diagnostics);
  if (isJobHalted(jobId)) {
    return { job: getScanJob(jobId)!, candidates: [], progress, diagnostics };
  }
  // The switch login is never tried on an access point
  const accessPoints = accessPointIps();
  const switchIps = aliveIps.filter((ip) => !accessPoints.has(ip));
  // Several switches report the same neighbor: log in to each address once
  const neighbors = [
    ...new Map(
      (await input.transport.crawlNeighbors(input.seedIps, switchIps))
        .filter((n) => !accessPoints.has(n.mgmtIp))
        .map((n) => [n.mgmtIp, n]),
    ).values(),
  ];
  progress.lldpNeighborsFound = neighbors.length;
  progress.stages[1].status = "done";
  progress.stages[1].detail = `Identified ${neighbors.length} LLDP/CDP neighbor entries`;

  // Stage 3: Read-Only SSH Verification (with TOFU check)
  progress.stages[2].status = "running";
  persistProgress(jobId, "ssh_verify", progress, failedSubnets, diagnostics);

  let authRejectedCount = 0;
  const verifiedEntries: Array<{
    neighbor: TransportNeighborRecord;
    ssh: TransportSshVerifyResult;
    tofuBlocked: boolean;
  }> = [];

  await runWithConcurrency(neighbors, rateLimit, async (neighbor) => {
    if (isJobHalted(jobId)) return;
    const ssh = await input.transport.verifySshReadOnly({
      hostIp: neighbor.mgmtIp,
      knownHostname: neighbor.hostname,
    });
    if (ssh.authRejected) {
      authRejectedCount += 1;
    }
    let tofuBlocked = false;
    if ((ssh.verified || ssh.hostKeyChanged) && ssh.hostKeyFingerprintSha256) {
      const tofu = verifyOrPinSshHostKey({
        hostIp: neighbor.mgmtIp,
        hostname: ssh.hostname ?? neighbor.hostname,
        keyType: ssh.hostKeyType ?? "ssh-ed25519",
        fingerprintSha256: ssh.hostKeyFingerprintSha256,
        actor: input.actor,
      });
      if (!tofu.allowed) {
        tofuBlocked = true;
        progress.tofuBlockedCount += 1;
      } else {
        progress.sshVerifiedCount += 1;
      }
    }
    verifiedEntries.push({ neighbor, ssh, tofuBlocked });
  });

  if (isJobHalted(jobId)) {
    persistProgress(jobId, "ssh_verify", progress, failedSubnets, diagnostics);
    return { job: getScanJob(jobId)!, candidates: [], progress, diagnostics };
  }

  progress.stages[2].status = "done";
  progress.stages[2].detail = `Verified ${progress.sshVerifiedCount} hosts via allowlisted read-only SSH${progress.tofuBlockedCount > 0 ? ` · ${progress.tofuBlockedCount} blocked by TOFU drift` : ""}`;

  // Stage 4: Location & Confidence Scoring (transactional insert so cancel leaves zero partial records)
  progress.stages[3].status = "running";
  persistProgress(jobId, "scoring", progress, failedSubnets, diagnostics);

  const existingDevices = listManagedDevices();
  const ignoreRules = listIgnoreRules();
  const savedCandidates: DiscoveryCandidateRow[] = [];

  const insertCandidateTx = db.transaction(() => {
    const insertStmt = db.prepare(
      `INSERT INTO discovery_candidates (
        id, scan_job_id, hostname, mgmt_ip, chassis_serial, vendor, os_version, model, role,
        building, floor, lldp_parent_ref, sys_location, confidence_score, confidence_signals_json,
        dedup_match_id, dedup_reason, triage_status, batch_id, manual_notes, ssh_verified,
        lldp_port, parent_port, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
    );

    // A rescan replaces the pending entry for an address instead of queueing it twice
    const dropStaleStmt = db.prepare(
      `DELETE FROM discovery_candidates WHERE mgmt_ip = ? AND triage_status = 'pending'`,
    );

    const ts = new Date().toISOString();
    for (const entry of verifiedEntries) {
      const hostname = (entry.ssh.hostname ?? entry.neighbor.hostname).trim();
      const sysLocation = entry.ssh.sysLocation ?? entry.neighbor.sysLocation ?? null;
      const parsedLoc = parseHostnameByMode(
        hostname,
        profile.hostnamePatternMode,
        profile.hostnamePatternRegex,
        sysLocation,
      );
      const effectiveSshVerified = Boolean(
        entry.ssh.verified && entry.ssh.hostKeyFingerprintSha256 && !entry.tofuBlocked,
      );
      const imported = findImported(existingDevices, entry.neighbor.mgmtIp, hostname);
      // Same name and address as on the imported list confirms the switch; anything else is for a person to check
      const confirmed =
        imported?.mgmt_ip === entry.neighbor.mgmtIp && imported.hostname.toLowerCase() === hostname.toLowerCase();
      const building = (confirmed ? imported?.building : null) ?? parsedLoc.building ?? imported?.building ?? null;
      const floor = (confirmed ? imported?.floor : null) ?? parsedLoc.floor ?? imported?.floor ?? null;
      const evalRes = evaluateDiscoveryConfidence({
        hostname,
        mgmtIp: entry.neighbor.mgmtIp,
        chassisSerial: entry.ssh.chassisSerial ?? null,
        vendor: entry.ssh.vendor ?? "unknown",
        sshVerified: effectiveSshVerified,
        lldpParentRef: entry.neighbor.parentRef,
        hostnameMatched: parsedLoc.matched || confirmed,
        building,
        floor,
        existingDevices: confirmed ? existingDevices.filter((d) => d !== imported) : existingDevices,
        ignoreRules,
      });

      dropStaleStmt.run(entry.neighbor.mgmtIp);
      const id = crypto.randomUUID();
      const triageStatus = evalRes.ignored ? "dismissed" : "pending";
      insertStmt.run(
        id,
        jobId,
        hostname,
        entry.neighbor.mgmtIp,
        entry.ssh.chassisSerial ?? null,
        entry.ssh.vendor ?? "unknown",
        entry.ssh.osVersion ?? null,
        entry.ssh.model ?? null,
        (parsedLoc.matched ? parsedLoc.role : imported?.role) ?? parsedLoc.role ?? "access",
        building,
        floor,
        entry.neighbor.parentRef,
        sysLocation,
        evalRes.score,
        JSON.stringify(evalRes.signals),
        evalRes.dedup.matchedDeviceId,
        evalRes.dedup.reason,
        triageStatus,
        effectiveSshVerified ? 1 : 0,
        entry.neighbor.localPort ?? null,
        entry.neighbor.parentPort ?? null,
        ts,
        ts,
      );

      progress.candidatesSaved += 1;
      if (evalRes.ignored) {
        progress.ignoredCount += 1;
      } else if (evalRes.tier === "high") {
        progress.highConfidenceCount += 1;
      } else {
        progress.reviewQueueCount += 1;
      }

      const row = db
        .prepare(`SELECT * FROM discovery_candidates WHERE id = ?`)
        .get(id) as DiscoveryCandidateRow;
      savedCandidates.push(row);
    }
  });

  insertCandidateTx();

  if (progress.sshVerifiedCount === 0 && authRejectedCount > 0) {
    diagnostics = classifyZeroResultDiagnostic("ssh_auth_rejected");
  }

  progress.stages[3].status = "done";
  progress.stages[3].detail = `Scored ${progress.candidatesSaved} candidates · ${progress.highConfidenceCount} High Confidence · ${progress.reviewQueueCount} Review Queue`;
  persistProgress(jobId, "scoring", progress, failedSubnets, diagnostics);
  db.prepare(
    `UPDATE discovery_scan_jobs SET status = 'completed', finished_at = ? WHERE id = ?`,
  ).run(new Date().toISOString(), jobId);

  recordAuditEvent({
    actorUserId: input.actor.userId,
    actorEmail: input.actor.email,
    action: "discovery_scan_completed",
    target: jobId,
    ipAddress: input.actor.ipAddress,
    outcome: "success",
    metadata: {
      hostsProbed: progress.hostsProbed,
      candidatesSaved: progress.candidatesSaved,
      highConfidenceCount: progress.highConfidenceCount,
      reviewQueueCount: progress.reviewQueueCount,
      failedSubnets: failedSubnets.length,
    },
  });

  return {
    job: getScanJob(jobId)!,
    candidates: savedCandidates,
    progress,
    diagnostics,
  };
}

export function classifyZeroResultDiagnostic(
  code: ZeroResultDiagnosticCode,
): ScanDiagnosticsState {
  switch (code) {
    case "no_route":
      return {
        code,
        message: "No route to declared management subnets.",
        suggestions: [
          "Verify this Nodeus host has a routed Layer-3 path or VPN to the management VLAN.",
          "Check subnet masks and default gateway routes.",
        ],
      };
    case "firewall_or_icmp_blocked":
      return {
        code,
        message: "Subnets returned zero reachable hosts (ICMP or discovery traffic may be filtered).",
        suggestions: [
          "Confirm firewall ACLs permit ICMP echo and TCP/22 from this collector host.",
          "On Docker Desktop (Windows/macOS), rely on Layer-3 seed-router LLDP crawling.",
        ],
      };
    case "ssh_auth_rejected":
      return {
        code,
        message: "Reachable hosts rejected the read-only SSH credentials.",
        suggestions: [
          "Verify the read-only username, key format, and switch AAA/VTY allowlist.",
          "Re-run the 1-Host Seed Preflight before retrying a bulk scan.",
        ],
      };
    case "transport_not_configured":
      return {
        code,
        message: "Live transport not attached. Nodeus never invents fake switches in live mode.",
        suggestions: [
          "Attach a real ICMP/LLDP/SSH collector worker to scan live subnets.",
          "Use Explore Sample Sandbox to preview the workflow safely.",
        ],
      };
    default:
      return { code: "none", message: "", suggestions: [] };
  }
}
