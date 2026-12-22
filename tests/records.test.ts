import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-records-test-"));
process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
const { db } = await import("../server/db.js");
const { listManagedDevices } = await import("../server/discovery/db.js");
const { listLiveDevices, recordFacts } = await import("../server/collector.js");
const { addToNetbox, netboxState, syncNetbox } = await import("../server/netbox.js");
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
