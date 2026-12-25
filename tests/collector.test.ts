import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-collector-test-"));
process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
const { db } = await import("../server/db.js");
const { listManagedDevices } = await import("../server/discovery/db.js");
const { Collector, listDeviceEvents, listLiveDevices, nextStatus, placeDevice, recordFacts, recordPings, refreshUplinks, removeDevice, setMaintenance } =
  await import("../server/collector.js");
const { buildTree } = await import("../server/worker/live-transport.js");
after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const add = (id: string, ip: string, parent: string | null) =>
  db
    .prepare(
      `INSERT INTO managed_devices (id, hostname, mgmt_ip, parent_device_id, created_at, updated_at) VALUES (?, ?, ?, ?, '', '')`,
    )
    .run(id, id, ip, parent);
add("core", "10.0.0.1", null);
add("dist", "10.0.0.2", "core");
add("edge", "10.0.0.3", "dist");
const ping = (core: number | null, dist: number | null, edge: number | null, at: number) =>
  recordPings(
    listManagedDevices(),
    [
      { ip: "10.0.0.1", ms: core },
      { ip: "10.0.0.2", ms: dist },
      { ip: "10.0.0.3", ms: edge },
    ],
    at,
  );
const state = () => Object.fromEntries(listLiveDevices().map((d) => [d.id, d.effective]));
const now = Date.now();

it("needs three missed pings before a device is down", () => {
  assert.deepEqual(nextStatus("up", 0, null), { status: "up", fails: 1 });
  assert.deepEqual(nextStatus("up", 2, null), { status: "down", fails: 3 });
  assert.deepEqual(nextStatus("down", 9, 4), { status: "up", fails: 0 });
  assert.equal(nextStatus("up", 0, 250).status, "degraded");
  assert.equal(nextStatus("unknown", 0, null).status, "unknown");
});

it("blames the highest device that is down, not everything behind it", () => {
  ping(1, 1, 1, now);
  assert.deepEqual(state(), { core: "up", dist: "up", edge: "up" });
  for (const i of [1, 2, 3]) ping(1, null, null, now + i);
  assert.deepEqual(state(), { core: "up", dist: "down", edge: "unreachable" });
  assert.equal(listLiveDevices().find((d) => d.id === "edge")!.down_behind, "dist");
  assert.equal(listDeviceEvents().filter((e) => e.severity === "critical").length, 2);
  setMaintenance("dist", new Date(Date.now() + 60_000).toISOString(), "test");
  assert.equal(state().dist, "maintenance");
  setMaintenance("dist", null, null);
});

it("keeps the last status when the collector itself fails", async () => {
  const before = state();
  const broken = { ping: async () => Promise.reject(new Error("no worker")) };
  const collector = new Collector(broken as never);
  await collector.pingAll();
  assert.equal(collector.lastError, "no worker");
  assert.deepEqual(state(), before);
});

const facts = (hostname: string, up: boolean, peers: string[]) => ({
  vendor: "nokia_srl" as const,
  hostname,
  model: null,
  serial: null,
  osVersion: "1",
  interfaces: [{ name: "e1", up, description: "", speed: "", errors: 0 }],
  neighbors: peers.map((name) => ({ localPort: "e1", name, remotePort: "e9", ip: null })),
});

it("logs a port going down between two SSH checks", () => {
  recordFacts("core", facts("core", true, []));
  recordFacts("core", facts("core", false, []));
  assert.ok(listDeviceEvents().some((e) => e.message === "Port e1 went down"));
});

it("builds the uplink tree from the seed outward", () => {
  const found = new Map([
    ["10.0.0.3", facts("edge", true, ["dist"])],
    ["10.0.0.2", facts("dist", true, ["edge", "core"])],
    ["10.0.0.1", facts("core", true, ["dist"])],
    ["10.0.0.9", facts("island", true, [])],
  ]);
  const parents = Object.fromEntries(buildTree(["10.0.0.1"], found).map((r) => [r.hostname, r.parentRef]));
  assert.deepEqual(parents, { core: null, dist: "core", edge: "dist", island: null });
});

it("drops samples older than a day and ignores a device retired during the round", () => {
  const devices = listManagedDevices();
  const count = (id: string) =>
    (db.prepare(`SELECT count(*) AS n FROM ping_samples WHERE device_id = ?`).get(id) as { n: number }).n;
  const later = Date.now() + 2 * 24 * 3_600_000;
  recordPings([...devices, { ...devices[0], id: "gone", mgmt_ip: "10.0.0.9" }], [{ ip: "10.0.0.1", ms: 1 }, { ip: "10.0.0.9", ms: 1 }], later);
  assert.equal(count("core"), 1);
  assert.equal(count("gone"), 0);
  assert.equal(db.prepare(`SELECT 1 FROM device_health WHERE device_id = 'gone'`).get(), undefined);
});

it("raises an alert when a switch shows a new key, and trusts it only after an admin says so", async () => {
  const { createProbeServer } = await import("../server/worker/probe-server.js");
  const { WorkerClient } = await import("../server/worker/worker-transport.js");
  const { SshHostKeyError } = await import("../server/worker/ssh.js");
  const tofu = await import("../server/discovery/tofu.js");
  const ip = "10.0.0.1";
  let loggedIn = 0;
  // A switch that now has the key "new": the login is only sent when that key is expected
  const transport = {
    facts: async (_ip: string, _login: unknown, expected: string | null) => {
      if (expected && expected !== "SHA256:new") throw new SshHostKeyError("SHA256:new");
      loggedIn++;
      return { facts: facts("core", true, []), fingerprint: "SHA256:new" };
    },
  };
  const token = "t".repeat(40);
  const server = createProbeServer({ token, transport: transport as never }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    const collector = new Collector(
      new WorkerClient({
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
        token,
        getLogin: () => ({ username: "u", password: "p" }),
        getFingerprint: tofu.trustedFingerprint,
        onKeyChanged: (hostIp, fingerprintSha256) => void tofu.verifyOrPinSshHostKey({ hostIp, fingerprintSha256 }),
      }),
    );
    tofu.verifyOrPinSshHostKey({ hostIp: ip, fingerprintSha256: "SHA256:old" });
    const core = listManagedDevices().find((d) => d.id === "core")!;
    await collector.pollOne(core);
    await collector.pollOne(core); // the alert itself must not make the new key acceptable
    const row = tofu.getSshHostKeyByIp(ip)!;
    assert.equal(row.status, "drift_alert");
    assert.equal(row.fingerprint_sha256, "SHA256:new");
    assert.equal(loggedIn, 0);
    tofu.reTrustSshHostKey(row.id, {});
    await collector.pollOne(core);
    assert.equal(loggedIn, 1);
    assert.equal(listLiveDevices().find((d) => d.id === "core")!.health!.ssh_error, null);
  } finally {
    server.close();
  }
});

it("keeps the uplinks in line with LLDP, except where a person chose one", () => {
  const at = (id: string) => listManagedDevices().find((d) => d.id === id)!;
  add("site-core", "10.0.1.1", null);
  add("site-acc", "10.0.1.2", null);
  recordFacts("site-core", facts("site-core", true, ["site-acc"]));
  recordFacts("core", facts("core", true, ["dist"]));
  assert.equal(placeDevice(at("core"), "core", null), null);
  assert.equal(placeDevice(at("site-core"), "core", "core"), null);
  assert.deepEqual([at("site-core").parent_device_id, at("site-core").role], ["core", "core"]);
  assert.equal(at("site-acc").parent_device_id, "site-core");
  assert.ok(listDeviceEvents().some((e) => e.message === "Connected to site-core"));
  // The cable moves
  recordFacts("site-core", facts("site-core", true, []));
  recordFacts("core", facts("core", true, ["dist", "site-acc"]));
  refreshUplinks();
  assert.deepEqual([at("site-acc").parent_device_id, at("site-core").parent_device_id], ["core", "core"]);
  assert.ok(listDeviceEvents().some((e) => e.message === "Uplink moved from site-core to core"));
  assert.match(placeDevice(at("core"), "core", "site-core")!, /loop/);
  assert.match(placeDevice(at("core"), "core", "nobody")!, /not in Nodeus/);
  placeDevice(at("site-core"), "core", null);
  assert.equal(at("site-core").parent_device_id, null);
  placeDevice(at("site-acc"), "access", "site-core");
  removeDevice("site-core");
  refreshUplinks();
  assert.equal(at("site-acc").parent_device_id, "core");
});
