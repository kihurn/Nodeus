import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";
import { compareGroups, groupRows, nameParts, planAutoGroups } from "../src/shared/switch-groups";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-groups-test-"));
process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
const { db } = await import("../server/db.js");
const { listManagedDevices } = await import("../server/discovery/db.js");
const { commitApprovalBatch, undoApprovalBatch } = await import("../server/discovery/batch-service.js");
const { removeDevice } = await import("../server/collector.js");
const { importSwitchList } = await import("../server/discovery/switch-list.js");
const { createGroup, deleteGroup, listGroups, moveToGroups, renameGroup } = await import("../server/groups.js");
after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const NAMES = [
  "hq-level_2-west_wing_01", "hq-level_2-west_wing_02", "HQ-Level_2-east_wing-03", "hq-level_lg-dell",
  "hq-level_lg-server", "lab-block_b_01", "lab-block_b_02", "annex-level_7", "10.0.0.9",
];
importSwitchList(NAMES.map((hostname, i) => ({ hostname, ip: `10.0.0.${i + 1}` })));
const rows = () =>
  listManagedDevices().map((d) => ({ id: d.id, hostname: d.hostname, group: d.group_name ?? undefined }));
const groupOf = (name: string) => rows().find((d) => d.hostname === name)?.group;
const idOf = (name: string) => rows().find((d) => d.hostname === name)!.id;
const auto = (depth = 2) => planAutoGroups(rows(), listGroups().map((g) => g.name), depth);

it("reads the place out of a switch name and drops the switch number", () => {
  assert.deepEqual(
    [...NAMES, "hq-f2-access-01", "HQ_L3_SW01.example.test", "core-1", "switch"].map((n) => nameParts(n)?.join(" / ") ?? null),
    [
      "hq / level_2 / west_wing", "hq / level_2 / west_wing", "hq / level_2 / east_wing", "hq / level_lg / dell",
      "hq / level_lg / server", "lab / block_b", "lab / block_b", "annex / level_7", null,
      "hq / f2 / access", "hq / l3 / sw", "core", null,
    ],
  );
});

it("auto groups by name, again without changes, and leaves moves made by hand alone", () => {
  const plan = auto();
  assert.deepEqual(plan.tree.map((t) => [t.group, t.size]), [
    ["HQ", 5], ["HQ · Level 2", 3], ["HQ · Level LG", 2], ["LAB", 2], ["LAB · Block B", 2],
  ]);
  // One switch is not a group: it stays one level up
  assert.deepEqual(auto(3).moves.map((m) => [m.group, m.deviceIds.length]), [
    ["HQ · Level 2", 1], ["HQ · Level 2 · West wing", 2], ["HQ · Level LG", 2], ["LAB · Block B", 2],
  ]);
  assert.deepEqual(plan.moves.map((m) => [m.group, m.deviceIds.length]), [
    ["HQ · Level 2", 3], ["HQ · Level LG", 2], ["LAB · Block B", 2],
  ]);
  assert.deepEqual([plan.alone, plan.noPattern], [1, 1]);
  moveToGroups([{ group: "Exam halls", deviceIds: [idOf("hq-level_2-west_wing_01")] }]);
  moveToGroups(auto().moves);
  assert.equal(groupOf("hq-level_2-west_wing_01"), "Exam halls");
  assert.equal(groupOf("hq-level_2-west_wing_02"), "HQ · Level 2");
  assert.deepEqual(auto().moves, []);
  // Going deeper keeps every switch inside its group; the one moved by hand stays out
  const deeper = planAutoGroups([
    { id: "1", hostname: "hq-level_2-west_01", group: "HQ" }, { id: "2", hostname: "hq-level_2-west_02", group: "HQ · Level 2" },
    { id: "3", hostname: "hq-level_2-west_03", group: "Exam halls" }, { id: "4", hostname: "hq-level_3-east_01", group: "HQ" },
  ], ["HQ", "HQ · Level 2", "Exam halls"], 3);
  assert.deepEqual(deeper.moves, [{ group: "HQ · Level 2 · West", deviceIds: ["1", "2"] }]);
  assert.equal(deeper.kept, 2);
  // Later additions join the group that is there, also when they are alone
  moveToGroups([{ group: null, deviceIds: [idOf("hq-level_lg-dell")] }]);
  assert.deepEqual(auto().moves.map((m) => m.group), ["HQ · Level LG"]);
  moveToGroups(auto().moves);
});

it("renames and deletes a group without touching its switches", () => {
  const before = rows().length;
  const lab = listGroups().find((g) => g.name === "LAB · Block B")!;
  assert.ok(listGroups().some((g) => g.name === "LAB"), "the group above is made too");
  assert.throws(() => renameGroup(lab.id, "exam HALLS"), /already a group/);
  assert.throws(() => createGroup("  ", []), /name/);
  assert.equal(renameGroup(lab.id, " Lab  block "), "Lab block");
  assert.equal(groupOf("lab-block_b_01"), "Lab block");
  assert.equal(deleteGroup(lab.id), "Lab block");
  assert.equal(groupOf("lab-block_b_01"), undefined);
  assert.equal(rows().length, before);
  assert.equal(deleteGroup(lab.id), null);
  assert.throws(() => moveToGroups([{ group: "New", deviceIds: [] }, { group: "x" }]));
  assert.ok(!listGroups().some((g) => g.name === "New"), "all or nothing");
});

it("moves a group with everything inside it, and deletes it upwards", () => {
  const find = (name: string) => listGroups().find((g) => g.name === name);
  const wing = idOf("hq-level_2-west_wing_02");
  createGroup("hq · level 2 · Racks", [wing]);
  assert.equal(groupOf("hq-level_2-west_wing_02"), "HQ · Level 2 · Racks", "the groups above keep their spelling");
  const level = find("HQ · Level 2")!;
  assert.throws(() => renameGroup(level.id, "HQ · Level 2 · Racks · Deep"), /inside itself/);
  assert.throws(() => renameGroup(level.id, "HQ · Level LG"), /already a group/);
  assert.throws(() => renameGroup(level.id, "a · b · c · d · e · f"), /6 levels/);
  assert.equal(renameGroup(level.id, "Annex · Second"), "Annex · Second");
  assert.equal(groupOf("hq-level_2-west_wing_02"), "Annex · Second · Racks");
  assert.ok(find("HQ") && !find("HQ · Level 2 · Racks"));
  deleteGroup(find("Annex · Second · Racks")!.id);
  assert.equal(groupOf("hq-level_2-west_wing_02"), "Annex · Second");
  deleteGroup(find("Annex")!.id);
  assert.ok(!listGroups().some((g) => g.name.startsWith("Annex")));
  assert.equal(groupOf("hq-level_2-west_wing_02"), undefined);
});

it("deletes a group once its last switch leaves, with the empty ones above", () => {
  const names = () => listGroups().map((g) => g.name);
  const [a, b] = [idOf("lab-block_b_01"), idOf("lab-block_b_02")];
  createGroup("Site · Room · Rack", [a]);
  createGroup("Site · Hall", [b]);
  createGroup("Later", []);
  moveToGroups([{ group: "Site · Hall", deviceIds: [a] }]);
  assert.ok(!names().some((n) => n.startsWith("Site · Room")));
  assert.ok(names().includes("Site · Hall") && names().includes("Later"), "a new unused group stays");
  // A replacement in the same change keeps the group
  moveToGroups([{ group: null, deviceIds: [a] }]);
  moveToGroups([{ group: null, deviceIds: [b] }, { group: "Site · Hall", deviceIds: [a] }]);
  assert.equal(groupOf("lab-block_b_01"), "Site · Hall");
  renameGroup(listGroups().find((g) => g.name === "Site · Hall")!.id, "Hall");
  assert.ok(!names().includes("Site"));
  removeDevice(a);
  assert.ok(!names().includes("Hall"));
  // Ungroup everything
  createGroup("Many · One", rows().map((d) => d.id));
  moveToGroups([{ group: null, deviceIds: rows().map((d) => d.id) }]);
  assert.deepEqual(names(), ["Later"]);
  moveToGroups([{ group: "Exam halls", deviceIds: [idOf("hq-level_2-west_wing_01")] }]);
});

it("lists groups as a tree of open and closed rows", () => {
  const devices = [
    { id: "a", group: "HQ · L2" }, { id: "b", group: "HQ" }, { id: "c" }, { id: "d", group: "Lab" },
  ];
  const show = (open: string[], empty = true) =>
    groupRows(devices, ["Lab", "HQ · L2", "HQ", "New"], (g) => open.includes(g), empty).map((r) =>
      "group" in r ? `${"-".repeat(r.depth)}${r.group || "none"} ${r.devices.length}` : `${"-".repeat(r.depth)}${r.device.id}`,
    );
  assert.deepEqual(show([]), ["HQ 2", "Lab 1", "New 0", "none 1"]);
  assert.deepEqual(show(["HQ", "HQ · L2", ""], false), ["HQ 2", "-HQ · L2 1", "--a", "-b", "Lab 1", "none 1", "-c"]);
});

it("sorts a group before what is inside it, and by number", () => {
  assert.deepEqual(
    ["A · Level 10", "A-2", "A · Level 2 · X", "A", "A · Level 2"].sort(compareGroups),
    ["A", "A · Level 2", "A · Level 2 · X", "A · Level 10", "A-2"],
  );
});

it("keeps a switch in its group through a scan and its undo", () => {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO discovery_candidates (id, hostname, mgmt_ip, ssh_verified, created_at, updated_at) VALUES ('c1', 'renamed-by-scan', '10.0.0.1', 1, ?, ?)`,
  ).run(now, now);
  const actor = { userId: "u", email: "a@example.test", ipAddress: "127.0.0.1" };
  const { batch } = commitApprovalBatch({ candidateIds: ["c1"], batchType: "manual_approved", actor } as never) as { batch: { id: string } };
  assert.equal(groupOf("renamed-by-scan"), "Exam halls");
  undoApprovalBatch(batch.id, actor as never);
  assert.equal(groupOf("hq-level_2-west_wing_01"), "Exam halls");
});
