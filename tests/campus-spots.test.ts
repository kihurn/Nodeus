import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-spots-test-"));
process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
const { db } = await import("../server/db.js");
const { importSwitchList } = await import("../server/discovery/switch-list.js");
const { Collector, removeDevice } = await import("../server/collector.js");
const spots = await import("../server/campus-spots.js");
const { exportSite, importSite } = await import("../server/site-list.js");
const { moveToGroups, listGroups } = await import("../server/groups.js");
after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

importSwitchList([{ hostname: "hq-level_2-west_wing_01", ip: "10.0.0.1", building: "Head Office", floor: "2" }]);
const switchId = db.prepare(`SELECT id FROM managed_devices`).pluck().get() as string;
const ap = (n: number, more = {}) => ({
  mac: `AA-BB-CC-00-00-0${n}`, name: `hq-level_2-ap_0${n}`, ip: `10.0.1.${n}`, switchIp: "10.0.0.1", building: "Head Office", floor: "L2", ...more,
});
type Row = Record<string, unknown> & { id: string };
const list = () => spots.listCampusSpots() as { spots: Row[]; aps: Row[] };
const apBy = (mac: string) => list().aps.find((a) => a.mac === mac);
const at = { building: "hq", floor: "2", x: 10, y: 20 };

it("reads an access point list by MAC, and a newer list updates it", () => {
  const first = spots.importAccessPoints([ap(1), ap(2), ap(3, { ip: "" }), { name: "no mac" }]);
  assert.deepEqual([first.added, first.known, first.problems.length], [3, 0, 1]);
  assert.equal(apBy("aa:bb:cc:00:00:01")!.floor, "2");
  assert.equal(apBy("aa:bb:cc:00:00:01")!.switchName, "hq-level_2-west_wing_01");
  const again = spots.importAccessPoints([ap(1, { ip: "10.0.1.99" })]);
  assert.deepEqual([again.added, again.known], [0, 1]);
  assert.equal(apBy("aa:bb:cc:00:00:01")!.ip, "10.0.1.99");
  assert.throws(() => spots.importAccessPoints(undefined));
});

it("puts access points on the map from a list, once, and never on top of what hangs there", () => {
  const spot = { building: "hq", floor: "7", x: 5.5, y: 6, from: "Drawing (room name)" };
  const here = () => list().spots.filter((s) => s.floor === "7");
  const load = (aps: unknown[], overwrite = false) => importSite({ aps }, "e@example.test", { addSwitches: false, overwrite });
  const bad = load([ap(7, { spot }), ap(8, { spot: { ...spot, x: "left" } })]);
  assert.deepEqual([bad.accessPoints.added, bad.placed, bad.problems.length, here().length], [2, 1, 1, 1]);
  assert.equal(here()[0].deviceId, apBy("aa:bb:cc:00:00:07")!.id);
  assert.equal(spots.spotHistory(here()[0].id)[0].by, "Drawing (room name)");
  spots.moveSpot(here()[0].id, { x: 50, y: 60 }, "e");
  load([ap(7, { spot })]);
  assert.deepEqual(here().map((s) => s.x), [50]);
  assert.match(load([ap(8, { spot: { ...spot, x: 50, y: 60 } })]).problems[0], /something else/);
  assert.equal(here().length, 1);
  // Loaded over the map as it is: the one that is there moves, so its old place is free for the other
  const over = load([ap(8, { spot: { ...spot, x: 50, y: 60 } }), ap(7, { spot })], true);
  assert.deepEqual([over.placed, over.moved, over.problems], [1, 1, []]);
  assert.deepEqual(here().map((s) => s.x).sort(), [5.5, 50].sort());
  here().forEach((s) => spots.removeSpot(s.id));
});

it("exports the whole site, and importing it puts everything back", () => {
  const load = (body: unknown, addSwitches = true) => importSite(body, "e@example.test", { addSwitches, overwrite: true });
  spots.addSpot({ ...at, kind: "switch", deviceId: switchId }, "e@example.test");
  spots.addSpot({ ...at, x: 30, kind: "ap", deviceId: apBy("aa:bb:cc:00:00:07")!.id }, "Drawing (best guess)");
  moveToGroups([{ group: "HQ · Level 2", deviceIds: [switchId] }]);
  const file = JSON.parse(JSON.stringify(exportSite()));
  assert.deepEqual(file.switches[0], {
    hostname: "hq-level_2-west_wing_01", ip: "10.0.0.1", role: "access", building: "Head Office", floor: "2",
    group: "HQ · Level 2", spot: { building: "hq", floor: "2", x: 10, y: 20 },
  });
  assert.equal(file.aps.find((a: Row) => a.spot).spot.from, "Drawing (best guess)");
  assert.ok(!JSON.stringify(file).includes("@"), "no one's address goes along");

  list().spots.forEach((s, i) => (i ? spots.removeSpot(s.id) : spots.moveSpot(s.id, { x: 1, y: 1 }, "e")));
  moveToGroups([{ group: null, deviceIds: [switchId] }]);
  assert.equal(listGroups().length, 0);
  const back = load(file);
  assert.deepEqual([back.switches.known, back.placed, back.moved, back.problems], [1, 1, 1, []]);
  assert.deepEqual(JSON.parse(JSON.stringify(exportSite())), file);
  assert.deepEqual([load(file).placed, load(file).moved], [0, 0]);

  // Only an admin adds switches
  const other = { switches: [{ hostname: "hq-new", ip: "10.0.0.2" }] };
  assert.match(load(other, false).problems[0], /only an admin/);
  assert.equal(db.prepare(`SELECT COUNT(*) FROM managed_devices`).pluck().get(), 1);
  assert.throws(() => load({ aps: [] }), /no "switches" or "aps"/);
  list().spots.forEach((s) => spots.removeSpot(s.id));
});

it("keeps the spot when its access point is replaced", () => {
  const old = apBy("aa:bb:cc:00:00:01")!;
  spots.addSpot({ ...at, kind: "ap", deviceId: old.id }, "eng@example.test");
  assert.throws(() => spots.addSpot({ ...at, kind: "ap", deviceId: old.id }, "e"), /already on the map/);
  const spot = list().spots[0];

  // A new one from the box: known by its label only
  assert.throws(() => spots.fillSpot(spot.id, { mac: "nonsense" }, "e"), /MAC/);
  assert.throws(() => spots.fillSpot(spot.id, { mac: "aabbcc000009", ip: "8.8.8.8" }, "e"), /private/);
  spots.fillSpot(spot.id, { mac: "aabb.cc00.0009", ip: "10.0.1.9" }, "eng@example.test");
  const now = list().spots[0];
  const fresh = apBy("aa:bb:cc:00:00:09")!;
  assert.deepEqual([now.id, now.x, now.y, now.label, now.deviceId], [spot.id, 10, 20, "hq-level_2-ap_01", fresh.id]);
  assert.deepEqual([fresh.name, fresh.switchName, fresh.floor], ["hq-level_2-ap_01", "hq-level_2-west_wing_01", "2"]);
  assert.equal(apBy("aa:bb:cc:00:00:01"), undefined);

  // One from the list, and the one that comes out stays as a spare
  spots.fillSpot(spot.id, { deviceId: apBy("aa:bb:cc:00:00:02")!.id, keepOld: true }, "e");
  assert.deepEqual([apBy("aa:bb:cc:00:00:09")!.floor, apBy("aa:bb:cc:00:00:09")!.switchName], [null, null]);
  const history = spots.spotHistory(spot.id).map((h) => h.change);
  assert.equal(history.length, 3);
  assert.match(history[1], /aa:bb:cc:00:00:01\) replaced by .*aa:bb:cc:00:00:09/);

  assert.throws(() => spots.moveSpot(spot.id, { x: "1", y: 2 }, "e"), /not a place/);
  spots.moveSpot(spot.id, { x: 11, y: 21 }, "e");
  assert.equal(list().spots[0].x, 11);
  assert.equal(spots.moveSpot("gone", { x: 1, y: 1 }, "e"), null);
  spots.removeSpot(spot.id);
  assert.equal(list().spots.length, 0);
  assert.ok(apBy("aa:bb:cc:00:00:02"));
});

it("pings access points only after a scan heard them, and never logs in to them", async () => {
  const pinged: string[] = [];
  const logins: string[] = [];
  const collector = new Collector({
    ping: async (ips: string[]) => (pinged.push(...ips), ips.map((ip) => ({ ip, ms: ip === "10.0.1.2" ? null : 1 }))),
    facts: async (ip: string) => (logins.push(ip), Promise.reject(new Error("no"))),
  } as never);
  await collector.pingAll();
  assert.deepEqual(pinged, []);
  spots.watchAccessPoints(["10.0.1.2", "10.0.1.9"]);
  for (let i = 0; i < 3; i++) await collector.pingAll();
  await collector.pollAll();
  assert.equal(apBy("aa:bb:cc:00:00:02")!.status, "down");
  assert.equal(apBy("aa:bb:cc:00:00:09")!.status, "up");
  assert.deepEqual(logins, []);
  // Its switch is down: the access point itself is not to blame
  db.prepare(`UPDATE managed_devices SET status = 'down'`).run();
  assert.equal(apBy("aa:bb:cc:00:00:02")!.status, "unreachable");
});

it("leaves an empty spot when a switch is retired, and a new switch can take it", () => {
  spots.addSpot({ ...at, kind: "switch", deviceId: switchId }, "e");
  removeDevice(switchId);
  const spot = list().spots[0];
  assert.deepEqual([spot.deviceId, spot.label], [null, "hq-level_2-west_wing_01"]);
  importSwitchList([{ hostname: "hq-level_2-west_wing_02", ip: "10.0.0.2" }]);
  const next = db.prepare(`SELECT id FROM managed_devices`).pluck().get() as string;
  assert.throws(() => spots.fillSpot(spot.id, {}, "e"), /Choose/);
  spots.fillSpot(spot.id, { deviceId: next }, "e");
  assert.equal(list().spots[0].deviceId, next);
});

it("keeps access points out of the logins of a scan", async () => {
  const { executeDiscoveryScan, SimulatedScanTransport } = await import("../server/discovery/scan-engine.js");
  const transport = new SimulatedScanTransport({ hosts: [] });
  const crawled: string[] = [];
  const verified: string[] = [];
  transport.probeSubnet = async () => ({
    hostsProbed: 2,
    aliveHosts: ["10.0.1.9", "10.0.0.2"].map((ip) => ({ ip, reachable: true })),
  });
  // A switch reports its access point as a neighbor too
  transport.crawlNeighbors = async (_seeds, alive) => {
    crawled.push(...alive);
    return ["10.0.1.9", "10.0.0.2"].map((mgmtIp) => ({ mgmtIp, hostname: mgmtIp }) as never);
  };
  transport.verifySshReadOnly = async ({ hostIp }) => (verified.push(hostIp), { verified: false });
  await executeDiscoveryScan({ cidrs: ["10.0.0.0/24"], seedIps: [], transport, actor: { email: "a@example.test" } } as never);
  assert.deepEqual(crawled, ["10.0.0.2"]);
  assert.deepEqual(verified, ["10.0.0.2"]);
});
