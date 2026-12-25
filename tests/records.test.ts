import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-records-test-"));
process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
const { db } = await import("../server/db.js");
const { listManagedDevices } = await import("../server/discovery/db.js");
const { Collector, listLiveDevices, recordFacts } = await import("../server/collector.js");
const { addToNetbox, keptInNetbox, netboxState, retireBatchInNetbox, retireInNetbox, syncNetbox } = await import("../server/netbox.js");
const { commitApprovalBatch, undoApprovalBatch } = await import("../server/discovery/batch-service.js");
const { UpstreamError } = await import("../server/hardening.js");
const { importSwitchList } = await import("../server/discovery/switch-list.js");
const { diffLines } = await import("../server/configs.js");
after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const record = (id: number, name: string, ip: string, serial = "") => ({
  id, name, serial,
  role: { slug: "core" },
  device_type: { model: "M1" },
  platform: { slug: "srlinux" },
  location: null,
  primary_ip4: { address: `${ip}/24` },
  custom_fields: {},
});

it("imports recorded devices, adds new ones, and never edits an existing record", async () => {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO managed_devices (id, hostname, mgmt_ip, vendor, role, building, floor, created_at, updated_at) VALUES
     ('a', 'known', '10.0.0.1', 'nokia_srl', 'core', NULL, NULL, ?, ?), ('b', 'new-one', '10.0.0.2', 'huawei_vrp', 'access', 'North Building', '2', ?, ?)`,
  ).run(now, now, now, now);
  recordFacts("a", {
    vendor: "nokia_srl", hostname: "known", model: "M1", serial: "NEW-SERIAL", osVersion: "1", interfaces: [], neighbors: [],
  });
  const writes: Array<[string, string, Record<string, unknown>]> = [];
  let nextId = 100;
  let retired: Array<{ id: number }> = [];
  const nb = async (p: string, method = "GET", body?: unknown) => {
    if (method === "GET") {
      if (p.includes("status=decommissioning")) return { results: retired };
      return p.startsWith("dcim/devices/")
        ? { results: [record(1, "known", "10.0.0.1", "OLD-SERIAL"), record(2, "from-netbox", "10.0.0.3")], next: null }
        : { results: [] };
    }
    writes.push([method, p, body as Record<string, unknown>]);
    return { id: nextId++ };
  };
  await syncNetbox(nb as never);
  assert.equal(netboxState.error, null);
  assert.ok(listManagedDevices().some((d) => d.hostname === "from-netbox" && d.status === "unknown"));
  const created = writes.filter(([m, p]) => m === "POST" && p === "dcim/devices/");
  assert.deepEqual(created.map(([, , b]) => b.name), ["new-one"]);
  // A switch that replaces a retired one of the same name takes over its record
  retired = [{ id: 77 }];
  writes.length = 0;
  await addToNetbox(listLiveDevices().find((d) => d.hostname === "new-one")!, nb as never);
  assert.equal(writes.find(([m, p, b]) => m === "PATCH" && p === "dcim/devices/77/" && b.status === "active")?.[2].name, "new-one");
  assert.ok(!writes.some(([m, p]) => m === "POST" && p === "dcim/devices/"));
  assert.ok(writes.every(([, p]) => p !== "dcim/devices/1/" && p !== "dcim/devices/2/"));
  assert.deepEqual(
    netboxState.differences.map((d) => [d.hostname, d.recorded, d.found]),
    [["known", "OLD-SERIAL", "NEW-SERIAL"]],
  );
});

it("finds a one-line change and a moved block", () => {
  const kinds = (a: string[], b: string[]) =>
    diffLines(a, b).filter((l) => l.kind !== "context").map((l) => `${l.kind[0]}${l.text}`);
  assert.deepEqual(kinds(["x", "vlan 10", "y"], ["x", "vlan 20", "y"]), ["rvlan 10", "avlan 20"]);
  assert.deepEqual(kinds([], ["a"]), ["aa"]);
  assert.deepEqual(kinds(["a", "b"], ["a", "b"]), []);
  assert.equal(diffLines(["a", "b", "c"], ["a", "c"]).filter((l) => l.kind === "context").length, 2);
});

type Rec = ReturnType<typeof record> & { status?: { value: string } };

/** A NetBox that keeps its records and, like the real one, refuses a second device of one name. */
function fakeNetbox(records: Rec[]) {
  return async (p: string, method = "GET", body?: { name?: string; status?: string }) => {
    const [route, query] = p.split("?");
    const q = new URLSearchParams(query);
    if (method === "GET") {
      if (route !== "dcim/devices/") return { results: [] };
      return {
        results: records.filter(
          (r) => (!q.get("name") || r.name === q.get("name")) && (!q.get("status") || r.status?.value === q.get("status")),
        ),
        next: null,
      };
    }
    if (method === "POST" && route === "dcim/devices/") {
      if (records.some((r) => r.name === body!.name)) throw new UpstreamError("name must be unique");
      const made = { ...record(500 + records.length, body!.name!, "10.0.1.200"), status: { value: "active" } };
      records.push(made);
      return { id: made.id };
    }
    const one = /^dcim\/devices\/(\d+)\/$/.exec(route);
    const hit = records.find((r) => r.id === Number(one?.[1]));
    if (hit && body?.status) hit.status = { value: body.status };
    return { id: 900 };
  };
}

const addDevice = (id: string, name: string, ip: string) =>
  db.prepare(
    `INSERT INTO managed_devices (id, hostname, mgmt_ip, created_at, updated_at) VALUES (?, ?, ?, 'now', 'now')`,
  ).run(id, name, ip);
const clearDevices = () => db.exec(`DELETE FROM managed_devices`);
const row = (name: string) =>
  listManagedDevices().find((d) => d.hostname === name) as { polling_enabled: number } | undefined;

it("leaves out public addresses, so one of them cannot stop the ping round", async () => {
  clearDevices();
  addDevice("p", "stored-public", "100.64.0.1");
  const records: Rec[] = [record(1, "stored-public", "100.64.0.1"), record(2, "new-public", "8.8.8.8")];
  await syncNetbox(fakeNetbox(records) as never);
  assert.equal(row("new-public"), undefined);
  assert.match(netboxState.error ?? "", /new-public was not imported/);

  addDevice("q", "private", "10.0.1.7");
  let asked: string[] = [];
  await new Collector({ ping: async (ips: string[]) => ((asked = ips), []), facts: async () => ({}) } as never).pingAll();
  assert.deepEqual(asked, ["10.0.1.7"]);
});

it("does not add an offline record again, and one refusal does not stop the rest", async () => {
  clearDevices();
  addDevice("o", "offline-one", "10.0.1.1");
  addDevice("r", "a-refused", "10.0.1.2");
  addDevice("n", "brand-new", "10.0.1.3");
  addDevice("t", "took-over", "10.0.1.4");
  const records: Rec[] = [
    { ...record(3, "offline-one", "10.0.1.1"), status: { value: "offline" } },
    { ...record(4, "old-switch", "10.0.1.4"), status: { value: "offline" } },
  ];
  const nb = fakeNetbox(records);
  await syncNetbox((async (p: string, m?: string, b?: { name?: string }) => {
    if (m === "POST" && b?.name === "a-refused") throw new UpstreamError("refused");
    return nb(p, m, b);
  }) as never);
  assert.ok(records.some((r) => r.name === "brand-new"));
  assert.ok(records.some((r) => r.name === "took-over"));
  assert.equal(netboxState.error, "a-refused: refused");
});

it("keeps an undone batch undone after the next sync", async () => {
  clearDevices();
  db.prepare(
    `INSERT INTO discovery_candidates (id, hostname, mgmt_ip, created_at, updated_at) VALUES ('c1', 'undo-me', '10.0.1.9', 'now', 'now')`,
  ).run();
  const nb = fakeNetbox([]);
  const { batch } = commitApprovalBatch({ candidateIds: ["c1"], batchType: "manual_approved", actor: {} });
  await syncNetbox(nb as never);
  await retireBatchInNetbox(batch.id, nb as never);
  undoApprovalBatch(batch.id, {});
  await syncNetbox(nb as never);
  assert.equal(row("undo-me"), undefined);
});

it("leaves a NetBox record alone that was there before the batch", async () => {
  clearDevices();
  db.prepare(
    `INSERT INTO discovery_candidates (id, hostname, mgmt_ip, created_at, updated_at) VALUES ('c2', 'known', '10.0.1.8', 'now', 'now')`,
  ).run();
  const records: Rec[] = [record(50, "known", "10.0.1.8")];
  const nb = fakeNetbox(records);
  const { batch } = commitApprovalBatch({ candidateIds: ["c2"], batchType: "manual_approved", actor: {} });
  await syncNetbox(nb as never);
  await retireBatchInNetbox(batch.id, nb as never);
  assert.notEqual(records[0].status?.value, "decommissioning");
  // NetBox still says it exists, so it comes back: the engineer is told before that
  assert.deepEqual(keptInNetbox(batch.id), ["known"]);
  undoApprovalBatch(batch.id, {});
  await syncNetbox(nb as never);
  assert.ok(row("known"));
});

it("does not prepare a switch with an address Nodeus never checks", async () => {
  const { conflicts } = await import("../server/staging-routes.js");
  assert.match(conflicts({ hostname: "new-one", mgmtIp: "100.64.0.9" })[0], /private/);
  assert.deepEqual(conflicts({ hostname: "new-one", mgmtIp: "10.77.0.9" }), []);
});

it("retires a switch whose record is already gone from NetBox", async () => {
  const gone = async () => {
    throw new UpstreamError("NetBox refused PATCH (HTTP 404): Not found.");
  };
  await retireInNetbox(1, gone as never);
  const broken = async () => {
    throw new UpstreamError("NetBox does not answer.");
  };
  await assert.rejects(retireInNetbox(1, broken as never));
});

it("keeps switches from an imported list out of NetBox until a scan confirms them", async () => {
  importSwitchList([{ hostname: "from-list", ip: "10.0.9.9" }]);
  const names: unknown[] = [];
  await syncNetbox((async (p: string, method = "GET", body?: { name?: string }) => {
    if (method === "GET") return { results: [], next: null };
    if (p === "dcim/devices/") names.push(body?.name);
    return { id: 900 + names.length };
  }) as never);
  assert.ok(!names.includes("from-list"));
  assert.ok(listManagedDevices().some((d) => d.hostname === "from-list"));
});
