import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import Database from "better-sqlite3";
import { restoreDb } from "../server/ops/restore-db.js";
import {
  changePort,
  loadConfigFile,
  loadEnvFile,
  parseCliArgs,
  runInit,
  savedSwitch,
  validateBindLanDomain,
} from "../cli/nodeus.js";
import {
  createEncryptedBackup,
  exportKeyEscrow,
  verifyEncryptedBackup,
  verifyKeyEscrow,
} from "../server/ops/backup.js";
import { resetUserMfa } from "../server/ops/reset-mfa.js";
import { createProbeServer } from "../server/worker/probe-server.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

after(() => {
  for (const dir of TEMP_DIRS) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

function createSyntheticAuthAndAuditDb(dbPath: string): void {
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE "user" (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      twoFactorEnabled INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE "session" (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL,
      userId TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES "user"(id) ON DELETE CASCADE
    );
    CREATE TABLE "twoFactor" (
      id TEXT PRIMARY KEY,
      secret TEXT NOT NULL,
      backupCodes TEXT NOT NULL,
      userId TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES "user"(id) ON DELETE CASCADE
    );
    CREATE TABLE "passkey" (
      id TEXT PRIMARY KEY,
      name TEXT,
      publicKey TEXT NOT NULL,
      userId TEXT NOT NULL,
      credentialID TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES "user"(id) ON DELETE CASCADE
    );
    CREATE TABLE security_audit_log (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      actor_user_id TEXT,
      actor_email TEXT,
      action TEXT NOT NULL,
      target TEXT,
      ip_address TEXT,
      outcome TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE sample_devices (
      id TEXT PRIMARY KEY,
      hostname TEXT NOT NULL
    );
  `);

  db.prepare(`INSERT INTO "user" (id, name, email, twoFactorEnabled) VALUES (?, ?, ?, ?)`).run(
    "u-admin",
    "Admin User",
    "admin@corp.test",
    1,
  );
  db.prepare(`INSERT INTO "user" (id, name, email, twoFactorEnabled) VALUES (?, ?, ?, ?)`).run(
    "u-other",
    "Other Operator",
    "ops@corp.test",
    1,
  );
  db.prepare(`INSERT INTO "twoFactor" (id, secret, backupCodes, userId) VALUES (?, ?, ?, ?)`).run(
    "tf-1",
    "encrypted-totp-placeholder",
    "[]",
    "u-admin",
  );
  db.prepare(`INSERT INTO "twoFactor" (id, secret, backupCodes, userId) VALUES (?, ?, ?, ?)`).run(
    "tf-2",
    "encrypted-totp-placeholder-2",
    "[]",
    "u-other",
  );
  db.prepare(`INSERT INTO "passkey" (id, name, publicKey, userId, credentialID) VALUES (?, ?, ?, ?, ?)`).run(
    "pk-1",
    "Laptop TouchID",
    "pub-1",
    "u-admin",
    "cred-1",
  );
  db.prepare(`INSERT INTO "passkey" (id, name, publicKey, userId, credentialID) VALUES (?, ?, ?, ?, ?)`).run(
    "pk-2",
    "Hardware Key",
    "pub-2",
    "u-other",
    "cred-2",
  );
  db.prepare(`INSERT INTO "session" (id, token, userId) VALUES (?, ?, ?)`).run("s-1", "tok-1", "u-admin");
  db.prepare(`INSERT INTO "session" (id, token, userId) VALUES (?, ?, ?)`).run("s-2", "tok-2", "u-admin");
  db.prepare(`INSERT INTO "session" (id, token, userId) VALUES (?, ?, ?)`).run("s-3", "tok-3", "u-other");
  db.prepare(`INSERT INTO sample_devices (id, hostname) VALUES (?, ?)`).run("d-1", "hq-f1-core-01");
  db.close();
}

function getYamlServiceBlock(yaml: string, serviceName: string): string {
  const lines = yaml.split(/\r?\n/);
  const start = lines.findIndex((l) => l === `  ${serviceName}:`);
  assert.ok(start >= 0, `Service "${serviceName}" not found in Compose file`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^[a-z]/.test(line) || /^  [a-zA-Z0-9_-]+:\s*$/.test(line)) {
      end = i;
      break;
    }
  }
  return lines
    .slice(start, end)
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
}

function getYamlNetworkBlock(yaml: string, networkName: string): string {
  const lines = yaml.split(/\r?\n/);
  const netIdx = lines.findIndex((l) => /^networks:\s*$/.test(l));
  assert.ok(netIdx >= 0, "Top-level networks block missing");
  const start = lines.findIndex((l, idx) => idx > netIdx && l === `  ${networkName}:`);
  assert.ok(start >= 0, `Network "${networkName}" missing`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^[a-z]/.test(lines[i]) || /^  [a-zA-Z0-9_-]+:\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines
    .slice(start, end)
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
}

describe("1. nodeus init & CLI Flag Hardening", () => {
  it("generates unique high-entropy 0600 secrets and refuses overwrite without --force", () => {
    const dirA = makeTempDir("nodeus-init-a-");
    const dirB = makeTempDir("nodeus-init-b-");

    const resA = runInit({ dir: dirA, mode: "live", port: 3000 });
    const resB = runInit({ dir: dirB, mode: "live", port: 3000 });

    const envA = loadEnvFile(resA.envPath);
    const envB = loadEnvFile(resB.envPath);

    for (const key of ["BETTER_AUTH_SECRET", "NODEUS_MASTER_KEY", "NODEUS_WORKER_TOKEN"]) {
      assert.ok(envA[key] && envA[key].length >= 40, `${key} should be high-entropy`);
      assert.equal(Buffer.from(envA[key], "base64").length, 32);
      assert.notEqual(envA[key], envB[key], `${key} must be unique per init`);
    }

    if (process.platform !== "win32") {
      const mode = fs.statSync(resA.envPath).mode & 0o777;
      assert.equal(mode, 0o600, "nodeus.env must have strict 0600 permissions");
    }

    assert.throws(() => runInit({ dir: dirA, mode: "live" }), /Refusing to overwrite/);
    const forced = runInit({ dir: dirA, mode: "live", force: true });
    assert.ok(fs.existsSync(forced.envPath));
    const kept = fs.readdirSync(dirA).filter((f) => f.startsWith("nodeus.env.replaced-"));
    assert.deepEqual(kept.map((f) => loadEnvFile(path.join(dirA, f))), [envA], "the old keys are kept");
  });

  it("changes the port without touching the secrets, and remembers start options", () => {
    const dir = makeTempDir("nodeus-port-");
    const { envPath, configPath } = runInit({ dir, port: 3000 });
    const before = loadEnvFile(envPath);
    changePort(dir, 3100);
    assert.deepEqual(loadEnvFile(envPath), { ...before, BETTER_AUTH_URL: "http://localhost:3100", NODEUS_PORT: "3100" });
    assert.equal(loadConfigFile(configPath).port, 3100);
    assert.throws(() => changePort(dir, Number("abc")), /Invalid port/);
    assert.deepEqual([undefined, true, "off", "false"].map((f) => savedSwitch(f, true)), [true, true, false, false]);
    assert.equal(savedSwitch(undefined, false), false);
  });

  it("never prints generated secrets to stdout and blocks --passphrase CLI flag", () => {
    const dir = makeTempDir("nodeus-init-cli-");
    const proc = spawnSync(
      process.execPath,
      ["--import", "tsx", "cli/nodeus.ts", "init", "--dir", dir],
      { encoding: "utf8" },
    );
    assert.equal(proc.status, 0, proc.stderr);
    const env = loadEnvFile(path.join(dir, "nodeus.env"));
    assert.ok(!proc.stdout.includes(env.BETTER_AUTH_SECRET));
    assert.ok(!proc.stdout.includes(env.NODEUS_MASTER_KEY));
    assert.ok(!proc.stdout.includes(env.NODEUS_WORKER_TOKEN));

    assert.throws(() => parseCliArgs(["backup", "--passphrase", "secret123456"]), /--passphrase/);
    assert.throws(() => parseCliArgs(["backup", "--passphrase=secret123456"]), /--passphrase/);
  });
});

describe("2. --bind-lan FQDN Guardrail", () => {
  it("rejects missing domain, raw IP, scheme prefix, and localhost", () => {
    assert.equal(validateBindLanDomain(undefined).ok, false);
    assert.equal(validateBindLanDomain("").ok, false);
    assert.equal(validateBindLanDomain("192.168.1.10").ok, false);
    assert.equal(validateBindLanDomain("10.0.0.5").ok, false);
    assert.equal(validateBindLanDomain("http://nodeus.company.com").ok, false);
    assert.equal(validateBindLanDomain("https://nodeus.company.com").ok, false);
    assert.equal(validateBindLanDomain("localhost").ok, false);
  });

  it("accepts valid FQDN and aligns https BETTER_AUTH_URL + PASSKEY_RP_ID", () => {
    const res = validateBindLanDomain("nodeus.company.com");
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.authUrl, "https://nodeus.company.com");
      assert.equal(res.passkeyRpId, "nodeus.company.com");
    }
  });
});

describe("3. WAL-Safe Encrypted Backups (.nbak) & Separate Key Escrow (.escrow)", () => {
  it("round-trips WAL-mode SQLite backup, rejects wrong passphrase/tampering, and excludes secrets", async () => {
    const dir = makeTempDir("nodeus-bak-test-");
    const dbPath = path.join(dir, "live.db");
    const bakPath = path.join(dir, "backup.nbak");
    createSyntheticAuthAndAuditDb(dbPath);

    // Keep an active WAL writer open during backup to verify WAL safety
    const writer = new Database(dbPath);
    writer.pragma("journal_mode = WAL");
    writer.prepare(`INSERT INTO sample_devices (id, hostname) VALUES (?, ?)`).run(
      "d-wal",
      "hq-f2-wal-01",
    );

    const fakeMasterKey = crypto.randomBytes(32).toString("base64");
    const fakeAuthSecret = crypto.randomBytes(32).toString("base64");
    const fakeWorkerToken = crypto.randomBytes(32).toString("base64");
    const passphrase = "Correct-Horse-Battery-Staple-99!";

    try {
      const created = await createEncryptedBackup({
        dbPath,
        outPath: bakPath,
        passphrase,
        excludeKeys: [fakeMasterKey, fakeAuthSecret, fakeWorkerToken],
      });
      assert.ok(fs.existsSync(created.outPath));

      // Verify raw archive never exposes secret values
      const rawArchive = fs.readFileSync(bakPath);
      assert.ok(!rawArchive.includes(Buffer.from(fakeMasterKey, "utf8")));
      assert.ok(!rawArchive.includes(Buffer.from(fakeAuthSecret, "utf8")));
      assert.ok(!rawArchive.includes(Buffer.from(fakeWorkerToken, "utf8")));

      const verified = verifyEncryptedBackup({ archivePath: bakPath, passphrase });
      assert.equal(verified.ok, true);
      assert.equal(verified.integrityCheck.toLowerCase(), "ok");
      assert.equal(verified.sha256, created.sha256);

      // Wrong passphrase fails
      assert.throws(
        () => verifyEncryptedBackup({ archivePath: bakPath, passphrase: "Wrong-Passphrase-Value-00!" }),
        /wrong passphrase|tampered/i,
      );

      // Single tampered byte in archive fails AAD/auth tag check
      const tamperedPath = path.join(dir, "tampered.nbak");
      const tampered = Buffer.from(rawArchive);
      tampered[tampered.length - 1] ^= 0x01;
      fs.writeFileSync(tamperedPath, tampered);
      assert.throws(
        () => verifyEncryptedBackup({ archivePath: tamperedPath, passphrase }),
        /wrong passphrase|tampered/i,
      );

      // Secret planted inside metadata/DB causes explicit refusal
      writer.prepare(`INSERT INTO sample_devices (id, hostname) VALUES (?, ?)`).run(
        "d-leak",
        fakeMasterKey,
      );
      await assert.rejects(
        () =>
          createEncryptedBackup({
            dbPath,
            outPath: path.join(dir, "leaked.nbak"),
            passphrase,
            excludeKeys: [fakeMasterKey],
          }),
        /secret material detected/i,
      );
    } finally {
      writer.close();
    }
  });

  it("puts a backup back and keeps the database it replaced, even a damaged one", async () => {
    const dir = makeTempDir("nodeus-restore-test-");
    const dbPath = path.join(dir, "live.db");
    const archivePath = path.join(dir, "b.nbak");
    const passphrase = "Correct-Horse-Battery-Staple-99!";
    createSyntheticAuthAndAuditDb(dbPath);
    await createEncryptedBackup({ dbPath, outPath: archivePath, passphrase });
    const later = new Database(dbPath);
    later.prepare(`INSERT INTO sample_devices (id, hostname) VALUES ('d-2', 'added-later')`).run();
    later.close();

    const { db: bytes } = verifyEncryptedBackup({ archivePath, passphrase });
    const names = (file: string) => {
      const db = new Database(file);
      const rows = db.prepare(`SELECT hostname FROM sample_devices ORDER BY id`).pluck().all();
      db.close();
      return rows;
    };
    const { keptAs } = restoreDb(dbPath, bytes);
    assert.deepEqual(names(dbPath), ["hq-f1-core-01"]);
    assert.deepEqual(names(keptAs!), ["hq-f1-core-01", "added-later"]);

    assert.throws(() => restoreDb(dbPath, Buffer.from("not a database at all")));
    assert.deepEqual(names(dbPath), ["hq-f1-core-01"], "a bad file must not replace anything");
    fs.writeFileSync(dbPath, "broken");
    restoreDb(dbPath, bytes);
    assert.deepEqual(names(dbPath), ["hq-f1-core-01"]);
  });

  it("exports and verifies NODEUS_MASTER_KEY in separate .escrow envelope", () => {
    const dir = makeTempDir("nodeus-escrow-test-");
    const escrowPath = path.join(dir, "master.escrow");
    const masterKey = crypto.randomBytes(32).toString("base64");
    const passphrase = "Escrow-Passphrase-Long-42!";

    const authSecret = crypto.randomBytes(32).toString("base64");
    exportKeyEscrow({ masterKey, authSecret, outPath: escrowPath, passphrase });
    const ok = verifyKeyEscrow({ escrowPath, passphrase });
    assert.equal(ok.ok, true);
    assert.equal(ok.masterKey, masterKey);
    assert.equal(ok.authSecret, authSecret);

    assert.throws(
      () => verifyKeyEscrow({ escrowPath, passphrase: "Wrong-Escrow-Passphrase-99!" }),
      /wrong passphrase|tampered/i,
    );
  });
});

describe("4. Physical-Host Emergency MFA Reset", () => {
  it("clears TOTP/passkeys, revokes all sessions, preserves other users, and logs audit event", () => {
    const dir = makeTempDir("nodeus-mfa-reset-");
    const dbPath = path.join(dir, "auth.db");
    createSyntheticAuthAndAuditDb(dbPath);

    const res = resetUserMfa({
      dbPath,
      email: "ADMIN@CORP.TEST",
      reason: "lost phone during travel",
      actorLabel: "root-console",
    });

    assert.equal(res.twoFactorRowsRemoved, 1);
    assert.equal(res.passkeysRemoved, 1);
    assert.equal(res.sessionsRevoked, 2);

    const db = new Database(dbPath, { readonly: true });
    try {
      const admin = db.prepare(`SELECT twoFactorEnabled FROM "user" WHERE id = 'u-admin'`).get() as {
        twoFactorEnabled: number;
      };
      const other = db.prepare(`SELECT twoFactorEnabled FROM "user" WHERE id = 'u-other'`).get() as {
        twoFactorEnabled: number;
      };
      assert.equal(admin.twoFactorEnabled, 0);
      assert.equal(other.twoFactorEnabled, 1);

      const adminSessions = (
        db.prepare(`SELECT COUNT(*) AS c FROM "session" WHERE userId = 'u-admin'`).get() as { c: number }
      ).c;
      const otherSessions = (
        db.prepare(`SELECT COUNT(*) AS c FROM "session" WHERE userId = 'u-other'`).get() as { c: number }
      ).c;
      assert.equal(adminSessions, 0);
      assert.equal(otherSessions, 1);

      const otherPasskeys = (
        db.prepare(`SELECT COUNT(*) AS c FROM "passkey" WHERE userId = 'u-other'`).get() as { c: number }
      ).c;
      assert.equal(otherPasskeys, 1);

      const audit = db
        .prepare(`SELECT action, target, actor_email, outcome FROM security_audit_log WHERE id = ?`)
        .get(res.auditId) as {
        action: string;
        target: string;
        actor_email: string;
        outcome: string;
      };
      assert.equal(audit.action, "admin_mfa_reset_cli");
      assert.equal(audit.target, "admin@corp.test");
      assert.equal(audit.actor_email, "root-console");
      assert.equal(audit.outcome, "success");
    } finally {
      db.close();
    }
  });
});

describe("5. Isolated discovery-worker RPC Boundary", () => {
  it("enforces bearer auth, RFC1918 CIDRs, ssh-guard allowlist, and honest unattached live transport", async () => {
    const token = crypto.randomBytes(24).toString("base64");
    const app = createProbeServer({ token });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const health = await fetch(`${base}/internal/health`);
      assert.equal(health.status, 200);
      const healthJson = (await health.json()) as { transportAttached: boolean };
      assert.equal(healthJson.transportAttached, false);

      // Unauthenticated RPC request rejected (401)
      const unauth = await fetch(`${base}/internal/scan-batch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ operation: "probe_subnet", cidrs: ["10.10.0.0/24"] }),
      });
      assert.equal(unauth.status, 401);

      const authHeaders = {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      };

      // Public non-RFC1918 CIDR rejected (400)
      const badCidr = await fetch(`${base}/internal/scan-batch`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ operation: "probe_subnet", cidrs: ["8.8.8.0/24"] }),
      });
      assert.equal(badCidr.status, 400);

      // Non-allowlisted ssh-guard action rejected (400)
      const badAction = await fetch(`${base}/internal/preflight`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          hostIp: "10.10.0.1",
          vendorHint: "cisco_iosxe",
          actionId: "reload_switch",
        }),
      });
      assert.equal(badAction.status, 400);

      // Valid RFC1918 probe returns honest transport_not_configured (503)
      const probe = await fetch(`${base}/internal/scan-batch`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ operation: "probe_subnet", cidrs: ["10.10.0.0/24"] }),
      });
      assert.equal(probe.status, 503);
      const probeJson = (await probe.json()) as {
        attached: boolean;
        results: Array<{ diagnostic: string; aliveHosts: unknown[] }>;
      };
      assert.equal(probeJson.attached, false);
      assert.equal(probeJson.results[0].diagnostic, "transport_not_configured");
      assert.equal(probeJson.results[0].aliveHosts.length, 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("6. Static Audit of Compose Stack & Dockerfile", () => {
  it("verifies two-network isolation, loopback binding, least privilege, and non-root USER", () => {
    const compose = fs.readFileSync(path.resolve("docker-compose.yml"), "utf8");
    const presidio = fs.readFileSync(path.resolve("docker-compose.presidio.yml"), "utf8");
    const demo = fs.readFileSync(path.resolve("docker-compose.demo.yml"), "utf8");
    const dockerfile = fs.readFileSync(path.resolve("Dockerfile"), "utf8");
    const cliSrc = fs.readFileSync(path.resolve("cli/nodeus.ts"), "utf8");

    // Networks
    const backendNet = getYamlNetworkBlock(compose, "nodeus_backend");
    const egressNet = getYamlNetworkBlock(compose, "nodeus_mgmt_egress");
    assert.match(backendNet, /internal:\s*true/);
    assert.match(egressNet, /internal:\s*false/);

    // Gateway hardening
    const gateway = getYamlServiceBlock(compose, "nodeus-gateway");
    assert.match(gateway, /"127\.0\.0\.1:\$\{NODEUS_PORT:-3000\}:3000"/);
    assert.ok(!gateway.includes("0.0.0.0:"));
    assert.ok(!gateway.includes("nodeus_mgmt_egress"), "gateway must NOT attach nodeus_mgmt_egress in base stack");
    assert.match(gateway, /read_only:\s*true/);
    assert.match(gateway, /cap_drop:\s*\n\s*-\s*ALL/);
    assert.match(gateway, /no-new-privileges:true/);

    // Discovery-worker hardening
    const worker = getYamlServiceBlock(compose, "discovery-worker");
    assert.match(worker, /nodeus_backend/);
    assert.match(worker, /nodeus_mgmt_egress/);
    assert.ok(!worker.includes("ports:"), "discovery-worker must expose zero host ports");
    assert.ok(!worker.includes("/app/data"), "discovery-worker must NOT mount SQLite volume");
    assert.ok(!worker.includes("NODEUS_MASTER_KEY"), "discovery-worker must NOT receive NODEUS_MASTER_KEY");
    assert.ok(!worker.includes("BETTER_AUTH_SECRET"), "discovery-worker must NOT receive BETTER_AUTH_SECRET");
    assert.match(worker, /read_only:\s*true/);
    assert.match(worker, /cap_drop:\s*\n\s*-\s*ALL/);
    assert.match(worker, /no-new-privileges:true/);

    // Presidio overlay: internal network only, zero host ports
    assert.ok(!presidio.includes("ports:"), "presidio overlay must expose zero host ports");
    assert.match(presidio, /nodeus_backend/);

    // Demo overlay: tmpfs + NODEUS_DATA_MODE: demo
    assert.match(demo, /NODEUS_DATA_MODE:\s*demo/);
    assert.match(demo, /\/app\/data:rw,noexec,nosuid,nodev/);

    // Dockerfile: non-root UID 10001
    assert.match(dockerfile, /USER 10001:10001/);

    // CLI never uses shell: true
    assert.ok(!cliSrc.includes("shell: true"));
  });
});
