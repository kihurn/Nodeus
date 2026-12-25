import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import express, { type Request, type Response } from "express";

// Use an isolated temporary SQLite database for onboarding tests
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-onboarding-test-"));
process.env.NODEUS_DB_PATH = path.join(tmpDir, "test.db");
process.env.NODEUS_DATA_MODE = "live";

const { db } = await import("../server/db.js");
const {
  countManagedDevices,
  getServerDataMode,
  getSiteProfile,
  listManagedDevices,
  listManagedLinks,
  updateSiteProfile,
  writeDiscoverySecret,
  readDiscoverySecret,
} = await import("../server/discovery/db.js");
const { validateDeclaredCidrs, validateSeedIp } = await import(
  "../server/discovery/cidr-guard.js"
);
const {
  parseHostnameByMode,
  previewHostnamePattern,
  validateSafeRegex,
} = await import("../server/discovery/hostname-parser.js");
const { importSwitchList } = await import("../server/discovery/switch-list.js");
const { evaluateDiscoveryConfidence } = await import("../server/discovery/confidence.js");
const {
  getSshHostKeyByIp,
  reTrustSshHostKey,
  verifyOrPinSshHostKey,
} = await import("../server/discovery/tofu.js");
const { commitApprovalBatch, undoApprovalBatch } = await import(
  "../server/discovery/batch-service.js"
);
const {
  executeDiscoveryScan,
  preflightSeedHost,
  setScanJobStatus,
  SimulatedScanTransport,
  UnattachedLiveScanTransport,
} = await import("../server/discovery/scan-engine.js");
const { registerDiscoveryRoutes, rejectInSandboxMode } = await import("../server/discovery/routes.js");
const { listAuditEvents } = await import("../server/security-audit.js");

after(() => {
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("1. Live Mode Isolation & Sandbox Read-Only Guard", () => {
  it("defaults to blank live mode with zero fake devices and map_pack='none'", () => {
    assert.equal(getServerDataMode(), "live");
    assert.equal(countManagedDevices(), 0);
    assert.deepEqual(listManagedDevices(), []);
    const profile = getSiteProfile();
    assert.equal(profile.mapPack, "none");
    assert.equal(profile.aiDefaultMode, "disabled");
  });

  it("blocks mutating requests carrying sandbox header or body with HTTP 403", () => {
    const middleware = rejectInSandboxMode(() => "127.0.0.1");
    let statusCode = 200;
    let payload: unknown = null;
    let nextCalled = false;

    const req = {
      method: "POST",
      path: "/api/discovery/scans",
      headers: { "x-nodeus-sandbox": "true" },
      query: {},
      body: {},
      nodeusUser: { id: "u1", email: "admin@test.local" },
    } as unknown as Request;

    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: unknown) {
        payload = body;
        return this;
      },
    } as unknown as Response;

    middleware(req as never, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
    assert.equal((payload as { error: string }).error, "sandbox_read_only");

    // GET stays allowed even with sandbox header
    let getNext = false;
    middleware({ ...req, method: "GET" } as never, res, () => {
      getNext = true;
    });
    assert.equal(getNext, true);
  });

  it("encrypts discovery credentials via crypto-vault without leaking plaintext", () => {
    writeDiscoverySecret("sshPassword", "synthetic-ro-pass-42", "admin@test.local");
    const row = db
      .prepare(`SELECT envelope FROM nodeus_secrets WHERE key = ?`)
      .get("discovery_ssh_password") as { envelope: string };
    assert.ok(row.envelope.startsWith("v1:"));
    assert.ok(!row.envelope.includes("synthetic-ro-pass-42"));
    assert.equal(readDiscoverySecret("sshPassword"), "synthetic-ro-pass-42");
  });
});

describe("2. RFC1918 CIDR Scope Guard", () => {
  it("allows private RFC1918 CIDRs <= /20 without confirmation", () => {
    const res = validateDeclaredCidrs(["10.10.0.0/24", "192.168.10.0/24", "172.16.4.0/22"]);
    assert.equal(res.ok, true);
    assert.equal(res.cidrs.length, 3);
    assert.equal(res.requiresLargeScopeConfirm, false);
  });

  it("rejects public, loopback, link-local, and multicast CIDRs", () => {
    assert.equal(validateDeclaredCidrs(["8.8.8.0/24"]).ok, false);
    assert.equal(validateDeclaredCidrs(["127.0.0.0/24"]).ok, false);
    assert.equal(validateDeclaredCidrs(["169.254.0.0/24"]).ok, false);
    assert.equal(validateDeclaredCidrs(["224.0.0.0/24"]).ok, false);
    assert.equal(validateSeedIp("1.1.1.1").ok, false);
    assert.equal(validateSeedIp("10.10.0.1").ok, true);
  });

  it("requires explicit confirmation for CIDRs broader than /20", () => {
    const blocked = validateDeclaredCidrs(["10.20.0.0/16"]);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.requiresLargeScopeConfirm, true);

    const allowed = validateDeclaredCidrs(["10.20.0.0/16"], { confirmLargeScope: true });
    assert.equal(allowed.ok, true);
    assert.deepEqual(allowed.largeCidrs, ["10.20.0.0/16"]);
  });
});

describe("3. Configurable Hostname Parser & ReDoS Guard", () => {
  it("parses standard preset generically without hardcoded campus names", () => {
    const parsed = parseHostnameByMode("hq-f2-access-01", "standard");
    assert.equal(parsed.matched, true);
    assert.equal(parsed.building, "HQ");
    assert.equal(parsed.floor, "2");
    assert.equal(parsed.role, "access");
  });

  it("supports custom named-group regex and previews samples", () => {
    const regex = "^(?<building>[a-z]+)-(?<floor>\\d+)-(?<role>[a-z]+)-\\d+$";
    const preview = previewHostnamePattern("custom", regex, ["west-3-core-01", "weirdbox"]);
    assert.equal(preview.ok, true);
    assert.equal(preview.results[0].matched, true);
    assert.equal(preview.results[0].building, "WEST");
    assert.equal(preview.results[0].role, "core");
    assert.equal(preview.results[1].matched, false);
  });

  it("rejects catastrophic backtracking (ReDoS) regexes", () => {
    assert.equal(validateSafeRegex("^(a+)+$").ok, false);
    assert.equal(validateSafeRegex("^(a|aa)+$").ok, false);
    assert.equal(validateSafeRegex("(?=lookahead)[a-z]+").ok, false);
  });

  it("stops a slow pattern that the shape checks miss", () => {
    for (const slow of ["^((a+))+$", "^a*a*a*a*a*a*a*a*a*a*$"]) {
      assert.equal(validateSafeRegex(slow).ok, false);
    }
    // Quick on the probe text, slow on a name: interrupted at match time, so simply not matched
    assert.equal(parseHostnameByMode("b".repeat(64) + "!", "custom", "^((b+))+$").matched, false);
  });

  it("falls back to LLDP sysLocation in manual mode", () => {
    const parsed = parseHostnameByMode("unknown-sw", "manual", "", "Tower B / Floor 4");
    assert.equal(parsed.matched, true);
    assert.equal(parsed.source, "sys_location");
    assert.equal(parsed.building, "Tower B");
    assert.equal(parsed.floor, "4");
  });
});

describe("4. Confidence Scoring & Chassis-Serial-First Deduplication", () => {
  it("scores >=90 with SSH + LLDP + location + no conflict as high confidence", () => {
    const res = evaluateDiscoveryConfidence({
      hostname: "hq-f2-access-01",
      mgmtIp: "10.10.2.10",
      chassisSerial: "SER-NEW-001",
      vendor: "cisco_iosxe",
      sshVerified: true,
      lldpParentRef: "hq-g-core-01",
      hostnameMatched: true,
      building: "HQ",
      floor: "2",
      existingDevices: [],
      ignoreRules: [],
    });
    assert.ok(res.score >= 90);
    assert.equal(res.tier, "high");
  });

  it("queues device for review when SSH unverified or duplicate chassis_serial exists", () => {
    const noSsh = evaluateDiscoveryConfidence({
      hostname: "hq-f2-access-02",
      mgmtIp: "10.10.2.11",
      chassisSerial: "SER-NOSSH-02",
      vendor: "cisco_iosxe",
      sshVerified: false,
      lldpParentRef: "hq-g-core-01",
      hostnameMatched: true,
      building: "HQ",
      floor: "2",
      existingDevices: [],
      ignoreRules: [],
    });
    assert.equal(noSsh.tier, "review");

    const dup = evaluateDiscoveryConfidence({
      hostname: "hq-f2-renamed-01",
      mgmtIp: "10.10.9.99",
      chassisSerial: "SER-DUP-01",
      vendor: "cisco_iosxe",
      sshVerified: true,
      lldpParentRef: "hq-g-core-01",
      hostnameMatched: true,
      building: "HQ",
      floor: "2",
      existingDevices: [
        {
          id: "dev-existing-1",
          hostname: "hq-f1-access-01",
          mgmt_ip: "10.10.1.10",
          chassis_serial: "SER-DUP-01",
          vendor: "cisco_iosxe",
          os_version: null,
          model: null,
          role: "access",
          building: "HQ",
          floor: "1",
          status: "up",
          parent_device_id: null,
          approved_batch_id: null,
          manual_notes: null,
          polling_enabled: 1,
          source: "discovery",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
      ignoreRules: [],
    });
    assert.equal(dup.tier, "review");
    assert.equal(dup.dedup.reason, "chassis_serial");
    assert.equal(dup.dedup.matchedDeviceId, "dev-existing-1");
  });
});

describe("5. SSH Host-Key TOFU Pinning & Drift Blocking", () => {
  it("pins on first use, raises drift_alert on mismatch, and blocks until admin re-trusts", () => {
    const first = verifyOrPinSshHostKey({
      hostIp: "10.10.0.50",
      hostname: "hq-g-core-01",
      fingerprintSha256: "SHA256:FIRST_KEY_FP",
      actor: { email: "admin@test.local" },
    });
    assert.equal(first.allowed, true);
    assert.equal(first.firstSeen, true);
    assert.equal(first.status, "pinned");

    const same = verifyOrPinSshHostKey({
      hostIp: "10.10.0.50",
      fingerprintSha256: "SHA256:FIRST_KEY_FP",
    });
    assert.equal(same.allowed, true);
    assert.equal(same.changed, false);

    const drift = verifyOrPinSshHostKey({
      hostIp: "10.10.0.50",
      fingerprintSha256: "SHA256:CHANGED_KEY_FP",
    });
    assert.equal(drift.allowed, false);
    assert.equal(drift.status, "drift_alert");
    assert.equal(drift.row.previous_fingerprint_sha256, "SHA256:FIRST_KEY_FP");

    const stillBlocked = verifyOrPinSshHostKey({
      hostIp: "10.10.0.50",
      fingerprintSha256: "SHA256:CHANGED_KEY_FP",
    });
    assert.equal(stillBlocked.allowed, false);

    const trusted = reTrustSshHostKey(drift.row.id, { email: "admin@test.local" });
    assert.equal(trusted?.status, "pinned");
    assert.equal(getSshHostKeyByIp("10.10.0.50")?.status, "pinned");
  });
});

describe("6. Transactional Batch Commit & Undo Rollback", () => {
  it("commits parent/child batch and undoes polling, parent pointers, and LLDP links while preserving manual_notes", () => {
    const now = new Date().toISOString();
    const coreId = "cand-core-1";
    const childId = "cand-child-1";
    db.prepare(
      `INSERT INTO discovery_candidates (
        id, scan_job_id, hostname, mgmt_ip, chassis_serial, vendor, role,
        building, floor, lldp_parent_ref, confidence_score, confidence_signals_json,
        triage_status, manual_notes, ssh_verified, created_at, updated_at
      ) VALUES (?, NULL, ?, ?, ?, 'cisco_iosxe', 'core', 'HQ', 'G', NULL, 95, '[]', 'pending', 'Core rack A note', 1, ?, ?)`,
    ).run(coreId, "hq-g-core-10", "10.10.0.10", "SER-CORE-10", now, now);

    db.prepare(
      `INSERT INTO discovery_candidates (
        id, scan_job_id, hostname, mgmt_ip, chassis_serial, vendor, role,
        building, floor, lldp_parent_ref, confidence_score, confidence_signals_json,
        triage_status, manual_notes, ssh_verified, created_at, updated_at
      ) VALUES (?, NULL, ?, ?, ?, 'cisco_iosxe', 'access', 'HQ', '2', 'hq-g-core-10', 95, '[]', 'pending', 'IDF-2 note', 1, ?, ?)`,
    ).run(childId, "hq-f2-access-10", "10.10.2.10", "SER-ACC-10", now, now);

    const coreBatch = commitApprovalBatch({
      candidateIds: [coreId],
      batchType: "auto_approved",
      actor: { email: "admin@test.local" },
    });
    const childBatch = commitApprovalBatch({
      candidateIds: [childId],
      batchType: "manual_approved",
      actor: { email: "admin@test.local" },
    });

    assert.equal(coreBatch.devicesCreated.length, 1);
    assert.equal(childBatch.linksCreated, 1);
    assert.equal(listManagedLinks().length, 1);

    // Simulate operator adding a note directly on managed device before undo
    db.prepare(`UPDATE managed_devices SET manual_notes = ? WHERE id = ?`).run(
      "Updated core note before undo",
      `dev-${coreId}`,
    );

    // Undo the parent batch -> child parent_device_id detached & orphan LLDP link removed!
    const undone = undoApprovalBatch(coreBatch.batch.id, { email: "admin@test.local" });
    assert.equal(undone.batch.status, "undone");
    assert.equal(undone.detachedChildDevices, 1);
    assert.equal(undone.removedLinks, 1);
    assert.equal(listManagedLinks().length, 0);

    const remainingChild = db
      .prepare(`SELECT parent_device_id FROM managed_devices WHERE id = ?`)
      .get(`dev-${childId}`) as { parent_device_id: string | null };
    assert.equal(remainingChild.parent_device_id, null);

    const restoredCore = db
      .prepare(`SELECT triage_status, manual_notes FROM discovery_candidates WHERE id = ?`)
      .get(coreId) as { triage_status: string; manual_notes: string };
    assert.equal(restoredCore.triage_status, "pending");
    assert.equal(restoredCore.manual_notes, "Updated core note before undo");

    const audit = listAuditEvents(20, 0).items;
    assert.ok(audit.some((e) => e.action === "discovery_batch_undone"));

    // Clean up child batch
    undoApprovalBatch(childBatch.batch.id, { email: "admin@test.local" });
    assert.equal(countManagedDevices(), 0);
  });
});

describe("7. Scan Engine, Preflight & Honest Unattached Live Transport", () => {
  it("reports transport_not_configured honestly in live mode without inventing switches", async () => {
    const transport = new UnattachedLiveScanTransport();
    const preflight = await preflightSeedHost({
      seedIp: "10.10.0.1",
      transport,
      actor: { email: "admin@test.local" },
    });
    assert.equal(preflight.ok, false);
    assert.equal(preflight.diagnostic, "transport_not_configured");

    const scan = await executeDiscoveryScan({
      cidrs: ["10.10.0.0/24"],
      seedIps: ["10.10.0.1"],
      transport,
      actor: { email: "admin@test.local" },
    });
    assert.equal(scan.candidates.length, 0);
    assert.equal(scan.diagnostics.code, "transport_not_configured");
    assert.equal(scan.job.status, "failed");
  });

  it("rejects bad credentials in 1-host seed preflight before bulk scan", async () => {
    const sim = new SimulatedScanTransport({
      hosts: [
        {
          hostname: "hq-g-core-01",
          mgmtIp: "10.10.0.1",
          cidr: "10.10.0.0/24",
          chassisSerial: "SIM-BADAUTH-01",
          vendor: "cisco_iosxe",
          model: "C9500",
          osVersion: "17.9",
          parentRef: null,
          sshVerified: false,
          authRejected: true,
          hostKeyFingerprintSha256: "SHA256:BAD_AUTH_FP",
        },
      ],
    });
    const res = await preflightSeedHost({
      seedIp: "10.10.0.1",
      transport: sim,
      actor: { email: "admin@test.local" },
    });
    assert.equal(res.ok, false);
    assert.equal(res.diagnostic, "ssh_auth_rejected");
  });

  it("classifies zero-result firewall block and scores high vs review on simulated scan", async () => {
    updateSiteProfile({ hostnamePatternMode: "standard" }, "admin@test.local");

    const blockedTransport = new SimulatedScanTransport({
      hosts: [],
      failCidrs: ["10.30.0.0/24"],
      diagnosticByCidr: { "10.30.0.0/24": "firewall_or_icmp_blocked" },
    });
    const zeroScan = await executeDiscoveryScan({
      cidrs: ["10.30.0.0/24"],
      seedIps: [],
      transport: blockedTransport,
      actor: { email: "admin@test.local" },
    });
    assert.equal(zeroScan.diagnostics.code, "firewall_or_icmp_blocked");
    assert.equal(zeroScan.candidates.length, 0);

    const happyTransport = new SimulatedScanTransport({
      hosts: [
        {
          hostname: "hq-f2-access-01",
          mgmtIp: "10.40.2.10",
          cidr: "10.40.0.0/24",
          chassisSerial: "SIM-HIGH-01",
          vendor: "cisco_iosxe",
          model: "C9300",
          osVersion: "17.9",
          parentRef: "hq-g-core-01",
          sshVerified: true,
          hostKeyFingerprintSha256: "SHA256:SIM_HIGH_01",
        },
        {
          hostname: "mystery-box",
          mgmtIp: "10.40.2.99",
          cidr: "10.40.0.0/24",
          chassisSerial: "SIM-REV-01",
          vendor: "unknown" as never,
          model: "Unknown",
          osVersion: "",
          parentRef: null,
          sshVerified: false,
          hostKeyFingerprintSha256: "SHA256:SIM_REV_01",
        },
      ],
    });
    const scan = await executeDiscoveryScan({
      cidrs: ["10.40.0.0/24"],
      seedIps: ["10.40.2.10"],
      transport: happyTransport,
      actor: { email: "admin@test.local" },
    });
    assert.equal(scan.progress.highConfidenceCount, 1);
    assert.equal(scan.progress.reviewQueueCount, 1);

    // A second scan of the same subnet must not queue the same devices twice
    await executeDiscoveryScan({
      cidrs: ["10.40.0.0/24"],
      seedIps: ["10.40.2.10"],
      transport: happyTransport,
      actor: { email: "admin@test.local" },
    });
    const queued = db
      .prepare(`SELECT id FROM discovery_candidates WHERE mgmt_ip = '10.40.2.10' AND triage_status = 'pending'`)
      .all() as Array<{ id: string }>;
    assert.equal(queued.length, 1);

    // Nobody has pinged an approved device yet, so it is not "up"
    const batch = commitApprovalBatch({
      candidateIds: [queued[0].id],
      batchType: "manual_approved",
      actor: { email: "admin@test.local" },
    });
    assert.equal(batch.devicesCreated[0].status, "unknown");

    // Pause / cancel status transitions leave zero corrupt records
    const paused = setScanJobStatus(scan.job.id, "paused");
    assert.equal(paused?.status, "paused");
    const cancelled = setScanJobStatus(scan.job.id, "cancelled");
    assert.equal(cancelled?.status, "cancelled");
  });

  it("refuses a switch that returns no SSH host key instead of inventing one", async () => {
    const noKey = new SimulatedScanTransport({ hosts: [] });
    noKey.verifySshReadOnly = async () => ({ verified: true, hostname: "no-key" });
    const res = await preflightSeedHost({
      seedIp: "10.40.2.50",
      transport: noKey,
      actor: { email: "admin@test.local" },
    });
    assert.equal(res.ok, false);
    assert.equal(getSshHostKeyByIp("10.40.2.50"), null);
  });
});

describe("Scan and sandbox routes", () => {
  it("does not audit anonymous sandbox requests", () => {
    const before = listAuditEvents(1).total;
    const res = { status() { return this; }, json() { return this; } } as unknown as Response;
    const req = { method: "POST", path: "/x", headers: { "x-nodeus-sandbox": "1" }, query: {}, body: {} };
    rejectInSandboxMode(() => "127.0.0.1")(req as never, res, () => assert.fail("let through"));
    assert.equal(listAuditEvents(1).total, before);
  });

  it("does not start a paused scan again while it is still running", async () => {
    let release = () => {};
    const slow = new SimulatedScanTransport({ hosts: [] });
    slow.probeSubnet = () =>
      new Promise((resolve) => (release = () => resolve({ hostsProbed: 0, aliveHosts: [] })));
    const app = express();
    app.use(express.json());
    const pass = (req: unknown, _res: unknown, next: () => void) => {
      (req as { nodeusUser: object }).nodeusUser = { id: "u", email: "t@example.test", role: "admin" };
      next();
    };
    registerDiscoveryRoutes(app, {
      requireAuth: pass,
      requireRole: () => pass,
      requireMfaForMutations: pass,
      getClientIp: () => "127.0.0.1",
      liveTransport: slow,
    });
    updateSiteProfile({ seedPreflightPassedAt: new Date().toISOString() }, null);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/discovery/scans`;
    const post = (url: string, body: object = {}) =>
      fetch(base + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    try {
      const { job } = (await (await post("", { cidrs: ["10.9.0.0/30"] })).json()) as { job: { id: string } };
      await post(`/${job.id}/pause`);
      assert.equal((await post(`/${job.id}/resume`)).status, 409);
      release();
      await new Promise((r) => setTimeout(r, 50));
      assert.equal((await post(`/${job.id}/resume`)).status, 202);
      release();
    } finally {
      server.close();
    }
  });
});

describe("Existing switch list", () => {
  const actor = { email: "admin@test.local" };
  const list = [
    { hostname: "nb-level_lg-lab_01", ip: "10.60.0.11", model: "Dell N1548", building: "North Building", floor: "LG" },
    { hostname: "old-name", ip: "10.60.0.12", building: "South Building", floor: "3" },
    { hostname: "", ip: "10.60.0.13" },
    { hostname: "sb-l2-sw-01", ip: "10.60.0.15", building: "South Building", floor: "2" },
    { hostname: "outside", ip: "8.8.8.8" },
  ];
  const at = (ip: string) => listManagedDevices().filter((d) => d.mgmt_ip === ip);

  it("adds switches once, refuses public addresses and does not contact the rest", () => {
    const first = importSwitchList(list);
    assert.deepEqual([first.added, first.known, first.problems.length], [4, 0, 1]);
    assert.deepEqual(importSwitchList(list).known, 4);
    assert.equal(at("10.60.0.13")[0].hostname, "10.60.0.13");
    assert.ok(listManagedDevices().filter((d) => d.source === "import").every((d) => d.status === "unknown" && !d.polling_enabled));
    assert.throws(() => importSwitchList({}), /switches/);
  });

  it("updates listed switches on a scan instead of adding them again, and undo puts the list back", async () => {
    updateSiteProfile({ hostnamePatternMode: "standard" }, "admin@test.local");
    const host = (hostname: string, n: number, parentRef: string | null) => ({
      hostname, mgmtIp: `10.60.0.${n}`, cidr: "10.60.0.0/24", chassisSerial: `LIST-${n}`, vendor: "huawei_vrp" as const,
      model: "S5735", osVersion: "V200", parentRef, sshVerified: true, hostKeyFingerprintSha256: `SHA256:LIST_${n}`,
    });
    const scan = await executeDiscoveryScan({
      cidrs: ["10.60.0.0/24"],
      seedIps: ["10.60.0.11"],
      transport: new SimulatedScanTransport({
        hosts: [host("NB-level_lg-lab_01", 11, "new-name"), host("new-name", 12, null), host("extra", 14, "new-name"), host("sb-l2-sw-01", 15, null)],
      }),
      actor,
    });
    const found = (ip: string) => scan.candidates.find((c) => c.mgmt_ip === ip)!;
    // Same name and address: confirmed, with the place from the list. A new name is for a person to check.
    assert.equal(found("10.60.0.11").dedup_match_id, null);
    assert.ok(found("10.60.0.11").confidence_score >= 90);
    assert.equal(found("10.60.0.11").floor, "LG");
    assert.equal(found("10.60.0.12").dedup_reason, "mgmt_ip");
    // The list's building name wins over the short code in the switch name
    assert.equal(found("10.60.0.15").building, "South Building");
    // Answered addresses are watched from now on; the one that did not answer stays "not checked"
    assert.deepEqual([at("10.60.0.11")[0].polling_enabled, at("10.60.0.13")[0].polling_enabled], [1, 0]);

    const before = countManagedDevices();
    const id = at("10.60.0.11")[0].id;
    const { batch } = commitApprovalBatch({ candidateIds: scan.candidates.map((c) => c.id), batchType: "manual_approved", actor });
    assert.equal(countManagedDevices(), before + 1);
    const known = at("10.60.0.11")[0];
    assert.deepEqual([known.id, known.model, known.building, known.source], [id, "S5735", "North Building", "discovery"]);
    assert.deepEqual([at("10.60.0.12")[0].hostname, at("10.60.0.12")[0].floor], ["new-name", "3"]);
    assert.equal(known.parent_device_id, at("10.60.0.12")[0].id);

    undoApprovalBatch(batch.id, actor);
    assert.equal(countManagedDevices(), before);
    const back = at("10.60.0.12")[0];
    assert.deepEqual([back.hostname, back.source, back.chassis_serial, back.polling_enabled], ["old-name", "import", null, 0]);
    assert.equal(at("10.60.0.11")[0].parent_device_id, null);
  });
});
