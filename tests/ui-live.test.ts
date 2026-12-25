import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLiveIncidents,
  buildLiveOverview,
  toStateChanges,
  toSwitchDevice,
  type ManagedDeviceApiRow,
} from "../src/services/liveDataAdapter";
import { buildBuildingSummaries, buildTrace } from "../src/services/summaries";
import { campusFeed, NO_SPOTS, unplaced } from "../src/services/campusMap";
import type { CampusLogEntry } from "../src/types/nodeus";
import { bucketEvents } from "../src/utils/eventBuckets";

const row = (id: string, effective: string, extra: Partial<ManagedDeviceApiRow> = {}): ManagedDeviceApiRow => ({
  id,
  hostname: id,
  mgmt_ip: "10.0.0.1",
  vendor: "huawei_vrp",
  os_version: null,
  model: null,
  role: "access",
  building: "nb",
  floor: "1",
  status: effective,
  parent_device_id: null,
  effective,
  down_behind: null,
  health: null,
  samples: [],
  facts: null,
  ...extra,
});
const dev = (id: string, effective: string, extra: Partial<ManagedDeviceApiRow> = {}) =>
  toSwitchDevice(row(id, effective, extra));
const log = (timestamp: string, severity: CampusLogEntry["severity"] = "info"): CampusLogEntry => ({
  id: timestamp,
  timestamp,
  deviceId: "a",
  hostname: "a",
  ip: "",
  buildingCode: "nb",
  building: "North",
  floor: "1",
  severity,
  facility: "DEVICE",
  source: "icmp_probe",
  message: "m",
});

describe("switches that are not checked yet", () => {
  for (const state of ["unknown", "prepared"]) {
    it(`never traces a ${state} switch as reachable or healthy`, () => {
      const trace = buildTrace([dev("a", state)], "a")!;
      assert.equal(trace.steps[0].status, "info");
      assert.doesNotMatch(JSON.stringify([trace.steps, trace.verdict]), /reachable|healthy|0% loss|0 ms/i);
    });
  }

  it("does not call an unchecked uplink Up", () => {
    const trace = buildTrace([dev("p", "unknown"), dev("a", "up", { parent_device_id: "p" })], "a")!;
    assert.equal(trace.steps[1].status, "info");
    assert.doesNotMatch(trace.verdict, /healthy/i);
  });

  it("does not show a building as up before anything was checked", () => {
    assert.equal(buildBuildingSummaries([dev("a", "unknown")])[0].status, "unknown");
    assert.equal(buildBuildingSummaries([dev("a", "up"), dev("b", "unknown")])[0].floors[0].status, "unknown");
    assert.equal(buildBuildingSummaries([dev("a", "up"), dev("b", "prepared")])[0].status, "up");
    assert.equal(buildBuildingSummaries([dev("a", "prepared")])[0].status, "unknown");
  });

  it("has no average response time without data", () => {
    assert.equal(buildLiveOverview([dev("a", "unknown")]).avgRttMs, null);
  });

  it("does not claim a clean SSH check that never happened", () => {
    const [incident] = buildLiveIncidents([dev("a", "down")], new Map());
    assert.match(incident.interfaceErrorsSummary, /no SSH check yet/i);
  });
});

describe("recent changes", () => {
  it("shows the severity and does not invent an up or down state", () => {
    const [ev] = toStateChanges([log("2026-01-01T00:00:00Z", "info")], [dev("a", "down")]);
    assert.equal(ev.severity, "info");
    assert.equal(ev.newStatus, undefined);
  });
});

describe("port errors", () => {
  it("does not fail a healthy switch because its unused first port is down", () => {
    const port = (name: string, up: boolean) => ({ name, up, description: "", speed: "1G", errors: 0 });
    const healthy = dev("a", "up", {
      health: {
        last_ping_at: "2026-01-01T00:00:00Z",
        latency_ms: 1,
        fails: 0,
        last_ssh_at: "2026-01-01T00:00:00Z",
        ssh_error: null,
        since: null,
        ack_by: null,
        ack_note: null,
        ack_at: null,
        maint_until: null,
        maint_reason: null,
      },
      facts: { interfaces: [port("GE0/0/1", false), port("GE0/0/2", true)], neighbors: [] },
    });
    const trace = buildTrace([healthy], "a")!;
    assert.equal(trace.steps.some((s) => s.status === "fail" || s.status === "warn"), false);
  });
});

describe("trace wording", () => {
  const checked = {
    last_ping_at: "2026-01-01T00:00:00Z",
    latency_ms: 1,
    fails: 0,
    last_ssh_at: "2026-01-01T00:00:00Z",
    ssh_error: null,
    since: null,
    ack_by: null,
    ack_note: null,
    ack_at: null,
    maint_until: null,
    maint_reason: null,
  };
  const facts = { interfaces: [{ name: "GE1", up: true, description: "", speed: "1G", errors: 3 }], neighbors: [] };
  const child = dev("a", "up", { parent_device_id: "p" });

  it("does not say a down or maintained uplink answers", () => {
    for (const state of ["down", "maintenance"]) {
      const trace = buildTrace([dev("p", state), child], "a")!;
      assert.doesNotMatch(trace.verdict, /uplink p answer/);
      assert.notEqual(trace.steps[1].status, "pass");
    }
  });

  it("marks old SSH data of a down switch as old, and shows no CRC without a source", () => {
    const trace = buildTrace([dev("a", "down", { health: checked, facts })], "a")!;
    assert.equal(trace.steps[2].status, "info");
    assert.match(trace.steps[2].summary, /^Last SSH read/);
    assert.doesNotMatch(JSON.stringify(trace.steps), /CRC/);
  });
});

describe("top incident", () => {
  it("is the worst unacknowledged one, not the first by name", () => {
    const devices = [
      dev("a-slow", "degraded"),
      dev("b-down-acked", "down"),
      dev("c-down", "down"),
      dev("d-core", "down"),
      dev("e", "unreachable", { down_behind: "d-core" }),
    ];
    devices[1].acknowledgement = { acknowledged: true, owner: "x", note: "", acknowledgedAt: "" };
    const overview = buildLiveOverview(devices, 0, [], buildLiveIncidents(devices, new Map()));
    assert.equal(overview.topIncident?.rootCauseHostname, "d-core");
  });
});

describe("2 hour event volume", () => {
  it("drops events older than 2 hours instead of adding them to the first bar", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    const buckets = bucketEvents([log("2026-01-01T08:00:00Z"), log("2026-01-01T10:05:00Z")], now);
    assert.equal(buckets[0].info, 1);
    assert.equal(buckets.reduce((n, b) => n + b.info, 0), 1);
  });
});

describe("3D campus map", () => {
  const mapDevices = [
    toSwitchDevice(row("a", "up", { building: "University Building", floor: "12" })),
    toSwitchDevice(row("b", "down", { building: "SET", floor: "1" })),
    toSwitchDevice(row("c", "unknown", { building: "nb", floor: null })),
  ];
  it("places switches by building and floor, and names the ones it has no place for", () => {
    const { buildings, missing } = campusFeed(mapDevices, NO_SPOTS);
    assert.deepEqual(buildings, { nub: { "12": [{ id: "a", name: "a", status: "up" }] } });
    assert.deepEqual(missing, ["b", "c"]);
  });

  it("puts a placed device where its spot is, and shows a spot without a device as empty", () => {
    const at = { building: "fet", floor: "1", x: 5, y: 6 };
    const ap = { id: "ap1", mac: "aa:bb:cc:00:00:01", name: "hq-ap_01", ip: null, building: "North Building", floor: "2", switchName: null, status: "up" };
    const places = {
      spots: [
        { id: "s1", kind: "switch" as const, ...at, label: "b", deviceId: "b" },
        { id: "s2", kind: "ap" as const, ...at, label: "gone", deviceId: null },
      ],
      aps: [ap],
    };
    const feed = campusFeed(mapDevices, places);
    assert.deepEqual(feed.buildings.fet["1"], [{ id: "b", name: "b", status: "down", spot: "s1", x: 5, y: 6 }]);
    assert.deepEqual(feed.missing, ["c"]);
    assert.deepEqual(feed.aps, {
      nb: { "2": [{ id: "ap1", name: "hq-ap_01", status: "up" }] },
      fet: { "1": [{ name: "gone", status: "empty", spot: "s2", x: 5, y: 6 }] },
    });
    assert.deepEqual(unplaced("switch", mapDevices, places, "nub", "12").map((d) => [d.id, d.here]), [["a", true], ["c", false]]);
    assert.deepEqual(unplaced("ap", mapDevices, places, "nb", "2").map((d) => d.here), [true]);
  });
});
