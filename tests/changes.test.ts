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
  assert.deepEqual(srl('set / interface ethernet-1/2 description "goes near interface ethernet-1/1"'), []); // the word in a description is not a target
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
    // the uplink named through a network-instance, hidden behind extra spaces or a description
    "delete / network-instance default  interface ethernet-1/1.0",
    "set / network-instance default description x interface ethernet-1/1.0",
    "set /  interface  ethernet-1/1  admin-state disable",
    'delete / network-instance default interface "ethernet-1/1.0"',
    'delete / network-instance default interface "ethernet-1/1.0 "',
    'set / interface ethernet-1/2 description "\\" " interface ethernet-1/1.0 description "x"',
    'set / interface ethernet-1/2 description "x',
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
  assert.deepEqual(portsNamed(["port-group group-member GigabitEthernet0/0/1 to GigabitEthernet0/0/3", "shutdown"]),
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
  assert.deepEqual(unexpectedLines("nokia_srl", before, ['set / interface e2 description "new name"', ...before.slice(1)], rename), []);
  // The real case: a leftover edit disabled the port along with the rename
  assert.deepEqual(
    unexpectedLines("nokia_srl", before, ['set / interface e2 description "new name"', "set / interface e2 admin-state disable", before[2]], rename),
    ["set / interface e2 admin-state enable", "set / interface e2 admin-state disable"],
  );
  assert.deepEqual(unexpectedLines("nokia_srl", before, before.slice(1), ["delete / interface e2 description"]), []);
  // Real switch: a port without settings is one bare line, replaced by its first setting
  const bare = ["set / interface e3"];
  const first = ["set / interface e3 description a"];
  assert.deepEqual(unexpectedLines("nokia_srl", bare, first, first), []);
  assert.deepEqual(unexpectedLines("nokia_srl", first, bare, ["delete / interface e3 description"]), []);
  assert.deepEqual(unexpectedLines("nokia_srl", ["set / interface e30"], first, first), ["set / interface e30"]);
  const vrpBefore = ["vlan batch 20 99", "#", PORT, " port default vlan 20", "#"];
  const vrpAfter = ["vlan batch 20 50 99", "#", PORT, " port default vlan 50", " description camera", "#"];
  const cmds = ["vlan batch 50", PORT, "description camera", "port default vlan 50", "quit"];
  assert.deepEqual(unexpectedLines("huawei_vrp", vrpBefore, vrpAfter, cmds), []);
  assert.deepEqual(unexpectedLines("huawei_vrp", vrpBefore, [...vrpAfter, "telnet server enable"], cmds), ["telnet server enable"]);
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
    ["interface GigabitEthernet0/0/8", "port default vlan 20", "undo description", "quit", "undo vlan batch 50"],
  );
  assert.deepEqual(vrpUndo("interface GigabitEthernet0/0/9", "undo shutdown", "quit"), ["interface GigabitEthernet0/0/9", "shutdown", "quit"]);
  assert.deepEqual(vrpUndo("port-group group-member GigabitEthernet0/0/8 to GigabitEthernet0/0/9", "shutdown", "quit"),
    ["interface GigabitEthernet0/0/8", "undo shutdown", "quit", "interface GigabitEthernet0/0/9", "shutdown", "quit"]);
});

const PORT = "interface GigabitEthernet0/0/1";
/** A pretend Huawei switch with one port. `silent`: config reads it does not answer. `replies`: canned answers. */
function fakeVrp(silent: number[], deadAfter = Infinity, commands = [PORT, "description new"], replies: Record<string, string> = {}) {
  let description = "old";
  let reads = 0;
  let count = 0;
  const typed: string[] = [];
  const run = async (cmd: string) => {
    if (++count > deadAfter) throw new Error("The switch closed the session.");
    typed.push(cmd);
    if (cmd in replies) return replies[cmd];
    if (cmd.startsWith("description ")) description = cmd.slice(12);
    if (cmd !== "display current-configuration") return "";
    if (silent.includes(++reads)) throw new Error("The switch did not answer in time.");
    return `${cmd}\n${PORT}\n description ${description}\n<sw>`;
  };
  const ssh = { shell: async () => ({ read: async () => "<sw>", run }) };
  const apply = () => applyVrp(ssh as never, { target: {} as never, vendor: "huawei_vrp", commands, ports: [] }, {} as never);
  return { apply, typed, now: () => description };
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

it("knows every spelling of the uplink port", () => {
  for (const bad of [
    "interface GE0/0/24", "interface GigabitEthernet 0/0/24", "interface g0/0/24", "interface MEth0/0/1", "interface Eth-Trunk1",
    "interface range GigabitEthernet0/0/1 to GigabitEthernet0/0/24", "port-group 1", "group-member GigabitEthernet0/0/2 GigabitEthernet0/0/24",
    "port-group group-member GigabitEthernet0/0/20 to GigabitEthernet0/0/28", "port-group group-member GigabitEthernet0/0/2 GigabitEthernet0/0/24",
  ]) assert.ok(vrp(bad, "shutdown").length > 0, bad);
  assert.ok(checkChange({ vendor: "huawei_vrp", uplinkPorts: ["GE0/0/24"] }, ["interface GigabitEthernet0/0/24", "shutdown"]).length > 0);
  assert.ok(vrp("stp disable").length > 0, "outside a port it is for the whole switch");
  assert.ok(vrp("interface GigabitEthernet0/0/2", "quit", "shutdown").length > 0);
  assert.deepEqual(vrp("port-group group-member GE0/0/1 to GE0/0/4", "shutdown", "quit"), []);
  for (const bad of ['set / interface "ethernet-1/1" admin-state disable', 'set / interface "mgmt0" admin-state disable',
    "delete / network-instance default interface ethernet-1/1.0", "set / network-instance default interface ethernet-1/{1..4}.0", "set / interface lag1 admin-state disable",
  ]) assert.ok(srl(bad).length > 0, bad);
});

it("puts every kind of Huawei setting back", () => {
  const now = ["vlan batch 1 20 to 22", "vlan 20", " name voice", "#", "interface GigabitEthernet0/0/8", " description lobby", " shutdown", " port default vlan 20",
    " stp disable", " storm-control broadcast cir 200", " undo poe enable", " port trunk allow-pass vlan 5", "#"];
  const undo = (...c: string[]) => computeUndo("huawei_vrp", c, now);
  const on8 = (...c: string[]) => undo("interface GE0/0/8", ...c, "quit").slice(1, -1);
  assert.deepEqual(on8("shutdown", "port default vlan 21"), ["port default vlan 20", "shutdown"]);
  assert.deepEqual(on8("storm-control broadcast cir 100", "stp enable"), ["stp disable", "storm-control broadcast cir 200"]);
  assert.deepEqual(on8("poe enable"), ["undo poe enable"]);
  assert.deepEqual(on8("undo lldp enable"), ["lldp enable"]);
  assert.deepEqual(on8("port trunk allow-pass vlan 5 10"), ["undo port trunk allow-pass vlan 5 10", "port trunk allow-pass vlan 5"]);
  assert.deepEqual(undo("vlan 20", "name data", "quit"), ["vlan 20", "name voice", "quit"]);
  assert.deepEqual(undo("vlan batch 21 50 to 51"), ["undo vlan batch 50 51"]);
  assert.deepEqual(undo("vlan 60", "name lab", "quit"), ["undo vlan batch 60"]);
  // A list entry on Nokia is the item, not a value of its neighbor
  assert.deepEqual(computeUndo("nokia_srl", ["set / network-instance default interface ethernet-1/3.0"], ["set / network-instance default interface ethernet-1/2.0"]),
    ["delete / network-instance default interface ethernet-1/3.0"]);
});

it("does not call an ordinary Huawei edit unexpected, but sees it on another port", () => {
  const one = (before: string, after: string, cmd: string) =>
    unexpectedLines("huawei_vrp", [PORT, ` ${before}`], [PORT, ` ${after}`], [PORT, cmd]);
  assert.deepEqual(one("description lobby", "description printer room", "description printer room"), []);
  assert.deepEqual(one("port trunk allow-pass vlan 5", "port trunk allow-pass vlan 5 10 20", "port trunk allow-pass vlan 10 20"), []);
  assert.deepEqual(unexpectedLines("huawei_vrp", ["vlan batch 20"], ["vlan batch 20 40 to 45"], ["vlan batch 40 to 45"]), []);
  const other = ["interface GigabitEthernet0/0/2", " description b"];
  assert.deepEqual(unexpectedLines("huawei_vrp", [PORT, ...other], [PORT, " description a", other[0]], [PORT, "description a"]), ["description b"]);
});

it("does not say done when the Huawei switch asked a question or refused", async () => {
  const asked = fakeVrp([], Infinity, [PORT, "description new", "stp disable"], { "stp disable": "Continue? [Y/N]" });
  const outcome = await asked.apply();
  assert.equal(outcome.status, "undone");
  assert.match(outcome.message, /asked for a confirmation/);
  assert.ok(asked.typed.includes("n"));

  // One refused undo line does not stop the others
  const sw = fakeVrp([], Infinity, [PORT, "description new", "port default vlan 999"], {
    "port default vlan 999": "Error: The VLAN does not exist.", "undo port default vlan": "Error: No default VLAN.",
  });
  assert.equal((await sw.apply()).status, "undone");
  assert.equal(sw.now(), "old");
});
