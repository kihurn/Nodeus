import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";
import { checkChange, portsNamed } from "../src/shared/change-guard.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-changes-test-"));
process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
const { db } = await import("../server/db.js");
const { parseDraft } = await import("../server/ai-draft.js");
const { whatBroke } = await import("../server/worker/apply.js");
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
    "user-interface vty 0 4", "save", "system-view", "undo interface Vlanif99", "acl 3000",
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

it("reads the AI's answer strictly", () => {
  assert.deepEqual(
    parseDraft('Sure!\n```json\n{"title":"T","commands":[" a ",5,""],"undo":["b"],"explanation":"e"}\n```'),
    { title: "T", commands: ["a"], undo: ["b"], explanation: "e" },
  );
  assert.throws(() => parseDraft("I cannot do that"), /expected form/);
  assert.throws(() => parseDraft('{"commands":[],"explanation":"that port is the uplink"}'), /that port is the uplink/);
});
