import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toSwitchDevice, type ManagedDeviceApiRow } from "../src/services/liveDataAdapter";
import { buildTopology, countLine, placeTiles, TILE } from "../src/services/topology";

const dev = (id: string, extra: Partial<ManagedDeviceApiRow> = {}) =>
  toSwitchDevice({
    id, hostname: id, mgmt_ip: "10.0.0.1", vendor: "huawei_vrp", os_version: null, model: null,
    role: "access", building: "nb", floor: "1", status: "up", parent_device_id: null, effective: "up",
    down_behind: null, health: null, samples: [], facts: null, ...extra,
  });

/** 40 buildings, 10 floors each, 5 switches a floor, all behind 20 core switches */
const big = [
  ...Array.from({ length: 20 }, (_, i) => dev(`core-${i}`, { role: "core", building: "b0" })),
  ...Array.from({ length: 2000 }, (_, i) =>
    dev(`sw-${i}`, {
      building: `b${i % 40}`,
      floor: String(Math.floor(i / 40) % 10),
      parent_device_id: `core-${i % 20}`,
      ...(i === 7 ? { effective: "down" } : {}),
    }),
  ),
];

describe("topology levels", () => {
  it("can show groups instead of places, switches without one last", () => {
    const devices = [
      dev("core", { role: "core", floor: "G" }),
      dev("a", { parent_device_id: "core" }),
      dev("b", { building: "sb", group_name: "Labs", parent_device_id: "core" }),
      dev("c", { group_name: "Labs", effective: "down" }),
    ];
    const all = buildTopology(devices, {}, { byGroup: true });
    assert.deepEqual(all.tiles.map((t) => [t.title, t.devices.length, t.status]), [["Labs", 2, "down"], ["No group", 2, "up"]]);
    const labs = buildTopology(devices, { group: "Labs" }, { byGroup: true });
    assert.deepEqual(labs.tiles.map((t) => t.id), ["c", "b"]);
    assert.deepEqual(labs.upper[0].map((t) => t.id), ["core"]);
    const nested = [dev("n1", { group_name: "HQ" }), dev("n2", { group_name: "HQ · L2" }), dev("n3", { group_name: "HQ · L2 · Lab" })];
    assert.deepEqual(buildTopology(nested, {}, { byGroup: true }).tiles.map((t) => [t.title, t.devices.length]), [["HQ", 3]]);
    const hq = buildTopology(nested, { group: "HQ" }, { byGroup: true });
    assert.deepEqual(hq.tiles.map((t) => [t.title, t.devices.length, t.open?.group]), [["L2", 2, "HQ · L2"], ["n1", 1, undefined]]);
    assert.deepEqual(buildTopology(nested, { group: "HQ · L2" }).tiles.map((t) => t.title), ["Lab", "n2"]);
    assert.deepEqual(buildTopology(devices, { group: "" }, { byGroup: true }).tiles.map((t) => t.id), ["a"]);
  });

  it("shows places, not switches, however many switches there are", () => {
    const campus = buildTopology(big, {});
    assert.equal(campus.tiles.length, 40);
    assert.deepEqual(campus.upper.map((r) => r.map((t) => t.title)), [["Core Switches"]]);
    assert.equal(campus.tiles.reduce((n, t) => n + t.devices.length, 0), big.length);

    const building = buildTopology(big, { building: "b7" });
    assert.equal(building.tiles.length, 10);
    const floor = buildTopology(big, { building: "b7", floor: "0" });
    assert.equal(floor.tiles.length, 5);
    assert.equal(floor.tiles[0].title, "sw-7", "the one that is down comes first");
  });

  it("caps a long list and says how many are left", () => {
    const list = buildTopology(big, { role: "access" }, { limit: 60 });
    assert.equal(list.tiles.length, 60);
    assert.equal(list.hidden, 1940);
  });

  it("draws only uplinks on record", () => {
    const devices = [
      dev("core", { role: "core", floor: "G" }),
      dev("a", { parent_device_id: "core" }),
      dev("b", { building: "sb" }),
    ];
    const campus = buildTopology(devices, {});
    assert.deepEqual(campus.tiles.map((t) => t.uplinks), [["core"], []]);
    const floor = buildTopology(devices, { building: "nb", floor: "1" });
    assert.deepEqual(floor.upper[0].map((t) => t.id), ["core"]);
    assert.deepEqual(floor.tiles[0].uplinks, ["core"]);
  });

  it("shows an uplink on the same floor once, above what hangs from it", () => {
    const p = buildTopology([dev("top"), dev("x", { parent_device_id: "top" })], { building: "nb", floor: "1" });
    assert.deepEqual(p.upper.flat().map((t) => t.id), ["top"]);
    assert.deepEqual(p.tiles.map((t) => t.id), ["x"]);
  });

  it("does not draw a building's own core switch as a second uplink of the building", () => {
    const devices = [
      dev("fw", { role: "firewall" }),
      dev("core", { role: "core", parent_device_id: "fw" }),
      dev("a", { parent_device_id: "core" }),
    ];
    const p = buildTopology(devices, {});
    assert.deepEqual(p.tiles[0].uplinks, ["core"]);
    assert.deepEqual(p.upper.map((r) => r[0].uplinks), [[], ["fw"]]);
  });

  it("groups what has no uplink on record, and never passes that off as a link", () => {
    const list = [dev("a"), dev("b", { floor: "2" })];
    const p = buildTopology(list, { building: "nb" });
    assert.deepEqual(p.upper.flat().map((x) => x.title), ["North Building"]);
    assert.deepEqual(p.tiles.map((x) => [x.uplinks.length, x.groupedUnder]), [[0, "here"], [0, "here"]]);
    assert.deepEqual(new Set(placeTiles(p, 800).links.map((l) => l.tone)), new Set(["group"]));
  });

  it("colours a line by the link, not by one bad switch behind it", () => {
    const core = dev("core", { role: "core", building: "sb" });
    const up = { parent_device_id: "core" };
    const tones = (list: ReturnType<typeof dev>[]) =>
      placeTiles(buildTopology([core, ...list], {}), 800).links.filter((l) => l.to === "building:nb").map((l) => l.tone);
    assert.deepEqual(tones([dev("a", up), dev("b", { ...up, effective: "down" })]), ["up"]);
    assert.deepEqual(tones([dev("b", { ...up, effective: "down" })]), ["down"]);
  });

  it("opens switches with no floor on record", () => {
    const devices = [dev("lost", { floor: null })];
    const [tile] = buildTopology(devices, { building: "nb" }).tiles;
    assert.deepEqual(buildTopology(devices, tile.open!).tiles.map((t) => t.id), ["lost"]);
  });

  it("keeps only problems when asked, and counts them in words", () => {
    const p = buildTopology(big, {}, { problemsOnly: true });
    assert.deepEqual(p.tiles.map((t) => t.id), ["building:b7"]);
    assert.equal(countLine(p.tiles[0].devices), "1 down");
  });

  it("fits the width and never overlaps, from a phone to a wide screen", () => {
    for (const width of [320, 700, 1600]) {
      const { placed, tileWidth } = placeTiles(buildTopology(big, {}), width);
      for (const p of placed) assert.ok(p.x >= 0 && p.x + tileWidth <= width, `${p.tile.id} at ${width}`);
      const spots = new Set(placed.map((p) => `${Math.round(p.x)},${p.y}`));
      assert.equal(spots.size, placed.length);
      for (const a of placed) {
        for (const b of placed) {
          if (a !== b && a.row === b.row) assert.ok(Math.abs(a.x - b.x) >= tileWidth + TILE.gap - 0.01);
        }
      }
    }
  });
});
