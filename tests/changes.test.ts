import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";
import { computeUndo } from "../src/shared/undo.js";
import { checkChange, portsNamed } from "../src/shared/change-guard.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-changes-test-"));
process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
const { db } = await import("../server/db.js");
const { parseDraft } = await import("../server/ai-draft.js");
const { applyVrp, unexpectedLines, whatBroke } = await import("../server/worker/apply.js");
after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const srl = (...c: string[]) => checkChange({ vendor: "nokia_srl", uplinkPorts: ["ethernet-1/1"] }, c);
const vrp = (...c: string[]) => checkChange({ vendor: "huawei_vrp", uplinkPorts: ["GigabitEthernet0/0/24"] }, c);

it("allows ordinary port changes", () => {
  assert.deepEqual(srl('set / interface ethernet-1/2 description "printer room"', "delete / interface ethernet-1/2 description"), []);
  assert.deepEqual(srl("set / interface ethernet-1/10 admin-state disable"), []); // 1/10 is not 1/1
  assert.deepEqual(vrp("vlan batch 40", "interface GigabitEthernet0/0/2", "port default vlan 40", "undo shutdown", "quit"), []);
  assert.deepEqual(vrp("interface GigabitEthernet0/0/2", "description reset button room"), []); // words in a description are harmless
});

it("refuses anything that could lock us out or restart the switch", () => {
  for (const bad of [
    "set / system aaa authentication user x superuser true",
    "delete / interface ethernet-1/2",
    "delete / network-instance mgmt interface mgmt0.0",
    "set / interface mgmt0 admin-state disable",
    "set / interface ethernet-1/1 admin-state disable",
    "set / interface ethernet-1/{1..4} admin-state disable",
    "set / interface * admin-state disable",
    "tools platform chassis reboot",
    "commit now",
    "bash rm -rf /",
    "set / interface ethernet-1/2 description a\nset / system name host-name x",
    "set / interface ethernet-1/2 description $(reboot) | tee x",
  ]) assert.ok(srl(bad).length > 0, bad);
  for (const bad of [
    "reboot", "reset saved-configuration", "undo vlan 99", "aaa", "local-user x privilege level 15",
    "interface Vlanif99", "interface GigabitEthernet0/0/24", "interface gigabitethernet 0/0/24",
    "group-member GigabitEthernet0/0/20 to GigabitEthernet0/0/28", "undo stelnet server enable",
    "undo ip route-static 0.0.0.0 0.0.0.0", "ip route-static 0.0.0.0 0.0.0.0 1.1.1.1", "sysname x",
    "port description camera", "undo port default vlan 50", "user-interface vty 0 4", "save", "system-view", "undo interface Vlanif99", "acl 3000",
  ]) assert.ok(vrp(bad).length > 0, bad);
  assert.ok(vrp().length > 0);
  assert.ok(checkChange({ vendor: "cisco_iosxe", uplinkPorts: [] }, ["shutdown"]).length > 0);
});

it("expects only the named ports to go down", () => {
  assert.deepEqual(portsNamed(["group-member GigabitEthernet0/0/1 to GigabitEthernet0/0/3", "shutdown"]),
    ["GigabitEthernet0/0/1", "GigabitEthernet0/0/2", "GigabitEthernet0/0/3"]);
  const facts = (up: string[], peers: string[]) => ({
    vendor: "nokia_srl" as const, hostname: "s", model: null, serial: null, osVersion: null,
    interfaces: ["e1", "e2"].map((name) => ({ name, up: up.includes(name), description: "", speed: "", errors: 0 })),
    neighbors: peers.map((name) => ({ localPort: "e1", name, remotePort: "", ip: null })),
  });
  const before = facts(["e1", "e2"], ["core"]);
  assert.equal(whatBroke(before, facts(["e1", "e2"], ["core"]), []), null);
  assert.equal(whatBroke(before, facts(["e1"], ["core"]), ["e2"]), null);
  assert.match(whatBroke(before, facts(["e1"], ["core"]), [])!, /e2/);
  assert.match(whatBroke(before, facts(["e1", "e2"], []), [])!, /core/);
});

it("notices config lines nobody asked to change", () => {
  const before = ['set / interface e2 description "old name"', "set / interface e2 admin-state enable", "set / interface e2 mtu 9000"];
  const rename = ['set / interface e2 description "new name"'];
  assert.deepEqual(unexpectedLines(before, ['set / interface e2 description "new name"', ...before.slice(1)], rename), []);
  // The real case: a leftover edit disabled the port along with the rename
  assert.deepEqual(
    unexpectedLines(before, ['set / interface e2 description "new name"', "set / interface e2 admin-state disable", before[2]], rename),
    ["set / interface e2 admin-state enable", "set / interface e2 admin-state disable"],
  );
  assert.deepEqual(unexpectedLines(before, before.slice(1), ["delete / interface e2 description"]), []);
  const vrpBefore = ["vlan batch 20 99", "#", "interface GE1", " port default vlan 20", "#"];
  const vrpAfter = ["vlan batch 20 50 99", "#", "interface GE1", " port default vlan 50", " description camera", "#"];
  const cmds = ["vlan batch 50", "interface GE1", "description camera", "port default vlan 50", "quit"];
  assert.deepEqual(unexpectedLines(vrpBefore, vrpAfter, cmds), []);
  assert.deepEqual(unexpectedLines(vrpBefore, [...vrpAfter, "telnet server enable"], cmds), ["telnet server enable"]);
});

it("reads the AI's answer strictly", () => {
  assert.deepEqual(
    parseDraft('Sure!\n```json\n{"title":"T","commands":[" a ",5,""],"undo":["b"],"explanation":"e"}\n```'),
    { title: "T", commands: ["a"], undo: [], explanation: "e" },
  );
  assert.throws(() => parseDraft("I cannot do that"), /expected form/);
  assert.throws(() => parseDraft('{"commands":[],"explanation":"that port is the uplink"}'), /that port is the uplink/);
});

it("works out the undo from the current config", () => {
  const srlNow = ['set / interface e2 description "printer room"', "set / interface e2 admin-state enable", "set / interface e2 subinterface 0 type bridged"];
  const srlUndo = (...c: string[]) => computeUndo("nokia_srl", c, srlNow);
  assert.deepEqual(srlUndo('set / interface e2 description "x y"'), [srlNow[0]]);
  assert.deepEqual(srlUndo("delete / interface e2 description", "set / interface e2 description new"), [srlNow[0]]);
  assert.deepEqual(srlUndo("set / interface e3 description new"), ["delete / interface e3 description"]);
  assert.deepEqual(srlUndo("set / interface e2 mtu 9000"), ["delete / interface e2 mtu"]);

  const vrpNow = ["vlan batch 20 99", "#", "interface GigabitEthernet0/0/8", " port link-type access", " port default vlan 20", "#", "interface GigabitEthernet0/0/9", " shutdown", "#"];
  const vrpUndo = (...c: string[]) => computeUndo("huawei_vrp", c, vrpNow);
  assert.deepEqual(
    vrpUndo("vlan batch 50", "interface GigabitEthernet0/0/8", "description camera", "port default vlan 50", "quit"),
    ["interface GigabitEthernet0/0/8", "port default vlan 20", "undo description", "quit"],
  );
  assert.deepEqual(vrpUndo("interface GigabitEthernet0/0/9", "undo shutdown", "quit"), ["interface GigabitEthernet0/0/9", "shutdown", "quit"]);
  assert.deepEqual(vrpUndo("port-group a", "group-member GigabitEthernet0/0/8 to GigabitEthernet0/0/9", "shutdown", "quit"),
    ["interface GigabitEthernet0/0/8", "undo shutdown", "quit", "interface GigabitEthernet0/0/9", "shutdown", "quit"]);
});

/** A pretend Huawei switch: it keeps one description, and goes silent on the reads listed in `silent`. */
function fakeVrp(silent: number[], deadAfter = Infinity) {
  let description = "old";
  let reads = 0;
  let commands = 0;
  const run = async (cmd: string) => {
    if (++commands > deadAfter) throw new Error("The switch closed the session.");
    if (cmd.startsWith("description ")) description = cmd.slice(12);
    if (cmd !== "display current-configuration") return "";
    if (silent.includes(++reads)) throw new Error("The switch did not answer in time.");
    return `${cmd}\ninterface GE1\n description ${description}\n<sw>`;
  };
  const ssh = { shell: async () => ({ read: async () => "<sw>", run }) };
  const apply = () =>
    applyVrp(
      ssh as never,
      { target: {} as never, vendor: "huawei_vrp", commands: ["interface GE1", "description new"], undo: ["interface GE1", "description old"], ports: [] },
      {} as never,
    );
  return { apply, now: () => description };
}

it("types the undo when the switch goes silent in the middle of a change", async () => {
  const sw = fakeVrp([2]);
  const outcome = await sw.apply();
  assert.equal(outcome.status, "undone");
  assert.equal(sw.now(), "old");
});

it("says what is left behind when contact is lost for good", async () => {
  const outcome = await fakeVrp([], 5).apply();
  assert.equal(outcome.status, "failed");
  assert.match(outcome.message, /nothing was saved/);
});
