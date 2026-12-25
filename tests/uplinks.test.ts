import assert from "node:assert/strict";
import { it } from "node:test";
import { planUplinks, type LinkDevice } from "../server/uplinks";
import { PassThrough, Duplex } from "node:stream";
import { parseVrpNeighbors, readPromptFacts } from "../server/worker/drivers";
import { ShellSession } from "../server/worker/ssh";

const dev = (id: string, sees: string[] = [], extra: Partial<LinkDevice> = {}): LinkDevice => ({
  id, names: [id], ip: `ip-${id}`, role: /^core/.test(id) ? "core" : /^fw/.test(id) ? "firewall" : "access",
  parent: null, byHand: null, neighbors: sees.map((name) => ({ name, ip: null })), ...extra,
});
const plan = (...devices: LinkDevice[]) => Object.fromEntries(planUplinks(devices));

it("gives every switch the way to its nearest core, and links the cores", () => {
  // Only one end reports each link; "dell" is never read
  assert.deepEqual(
    plan(dev("core1", ["core2", "a", "x"]), dev("core2", ["b"]), dev("a", ["dell"]), dev("b"), dev("x"), dev("dell")),
    { core1: null, core2: "core1", a: "core1", b: "core2", x: "core1", dell: "a" },
  );
  // A site behind a provider: its core stands alone
  assert.deepEqual(plan(dev("core1", ["a"]), dev("a"), dev("core9", ["z"]), dev("z")), { core1: null, a: "core1", core9: null, z: "core9" });
  assert.deepEqual(plan(dev("fw1", ["core1"]), dev("core1", ["a"]), dev("a")), { fw1: null, core1: "fw1", a: "core1" });
});

it("follows a moved cable, and stays put between two equal uplinks", () => {
  assert.equal(plan(dev("core1"), dev("core2"), dev("a", ["core2"], { parent: "core1" })).a, "core2");
  assert.equal(plan(dev("core1", ["b", "c"]), dev("core2"), dev("a", ["core1", "core2"], { parent: "core2" }), dev("b"), dev("c")).a, "core2");
  // Nobody reports it: keep what is on record
  assert.equal(plan(dev("core1"), dev("a", [], { parent: "core1" })).a, "core1");
});

it("matches names the way people write them, and never by a shared one", () => {
  const listed = dev("s1", [], { names: ["hq-level_1-lab_01"] });
  assert.equal(plan(dev("core1", ["HQ-level-1-lab-01.example.test"]), listed).s1, "core1");
  const same = (id: string) => dev(id, [], { names: ["HUAWEI"] });
  assert.deepEqual(plan(dev("core1", ["HUAWEI"]), same("p"), same("q")), { core1: null, p: null, q: null });
  assert.equal(plan(dev("core1", [], { neighbors: [{ name: "HUAWEI", ip: "ip-q" }] }), same("p"), same("q")).q, "core1");
});

it("puts a person's choice first, and never makes a loop", () => {
  assert.deepEqual(
    plan(dev("core1", ["a"]), dev("a", ["b"]), dev("b", [], { byHand: "core1" })),
    { core1: null, a: "core1", b: "core1" },
  );
  const loop = planUplinks([dev("core1"), dev("a", ["b"], { byHand: "b" }), dev("b", ["a"], { parent: "a" })]);
  assert.equal(loop.get("a"), "b");
  assert.equal(loop.get("b"), null);
});

it("roots a part without a core at its top, not at random", () => {
  assert.deepEqual(plan(dev("hub", ["a", "b"]), dev("a"), dev("b")), { hub: null, a: "hub", b: "hub" });
  // The scan already said "a" is the top
  assert.deepEqual(plan(dev("hub", ["a", "b"], { parent: "a" }), dev("a"), dev("b", [], { parent: "hub" })), { hub: "a", a: null, b: "hub" });
});

it("reads the full Huawei neighbour list", () => {
  const text = `GigabitEthernet0/0/1 has 1 neighbor(s):

Neighbor index :1
Chassis type   :MAC Address
Chassis ID     :00e0-fc00-0001
Port ID type   :Interface name
Port ID        :GigabitEthernet0/0/24
Port description    :to access
System name         :hq-level_1-core_switch
System description  :S6730
Management address type  :ipV4
Management address value :10.0.0.1
Expired time   :104s

GigabitEthernet0/0/2 has 2 neighbor(s):

Neighbor index :1
Port ID        :eth0
System name         :
Expired time   :100s

Neighbor index :2
Port ID        :XGigabitEthernet0/0/1
System name         :lab-02
Management address      : 10.0.0.2
GigabitEthernet0/0/3 has 0 neighbor(s)`;
  assert.deepEqual(parseVrpNeighbors(text), [
    { localPort: "GigabitEthernet0/0/1", name: "hq-level_1-core_switch", remotePort: "GigabitEthernet0/0/24", ip: "10.0.0.1" },
    { localPort: "GigabitEthernet0/0/2", name: "lab-02", remotePort: "XGigabitEthernet0/0/1", ip: "10.0.0.2" },
  ]);
  assert.deepEqual(parseVrpNeighbors("Error: Unrecognized command"), []);
});

/** A Dell that shows its answers page by page */
function fakeDell(answers: Record<string, string>) {
  const out = new PassThrough();
  let rest: string[] = [];
  const page = () => {
    out.write(rest.splice(0, 12).join("\r\n"));
    out.write(rest.length ? "\r\n--More-- or (q)uit" : "\r\nhq-l1-core#");
  };
  const stream = Duplex.from({
    readable: out,
    writable: async function (keys: AsyncIterable<Buffer>) {
      for await (const key of keys) {
        const text = key.toString();
        if (text === " ") {
          out.write("\b\b\b      \b\b\b\r");
          page();
          continue;
        }
        rest = [text.trim(), ...(answers[text.trim()] ?? "% Invalid input").split("\n")];
        page();
      }
    },
  });
  out.write("Welcome\r\nhq-l1-core#");
  return { shell: async (prompt: RegExp) => new ShellSession(stream, prompt) } as never;
}

it("reads a Dell OS9 switch, page by page", async () => {
  const block = (port: string, name: string, ip: string) => ` Local Interface ${port} has 1 neighbor
    Remote Chassis ID Subtype: Mac address (4)
    Remote Chassis ID:  00:00:5e:00:53:01
    Remote Port ID:  TenGigabitEthernet 0/33
    Local Port ID: ${port}
    Remote System Name:  ${name}
    Remote Management Address (IPv4):  ${ip}
    Remote System Desc:  Dell Operating System`;
  const facts = await readPromptFacts(fakeDell({
    "terminal length 0": "",
    "show version": "Dell Real Time Operating System Software\nDell Application Software Version:  9.14(2.6)\nSystem Type: S4048-ON",
    "show lldp neighbors detail": [block("Te 1/1", "acc-01", "10.0.0.2"), block("Te 1/2", "acc-02", "10.0.0.3"), block("Te 1/3", "Not Advertised", "")].join("\n"),
  }));
  assert.deepEqual([facts?.hostname, facts?.vendor, facts?.model, facts?.osVersion], ["hq-l1-core", "dell_os10", "S4048-ON", "9.14(2.6)"]);
  assert.deepEqual(facts?.neighbors.map((n) => [n.localPort, n.name, n.ip]), [["Te 1/1", "acc-01", "10.0.0.2"], ["Te 1/2", "acc-02", "10.0.0.3"]]);
});

it("reads a Dell N-series switch: whole names, port by port", async () => {
  const facts = await readPromptFacts(fakeDell({
    "terminal length 0": "",
    "show version": "Machine Description............... Dell Networking Switch\nSystem Model ID................... N3048EP-ON\nSerial Number..................... FAKE1\n\n1    6.6.3.10    6.6.0.24",
    "show lldp remote-device all": "Interface RemID   Chassis ID          Port ID           System Name\nGi1/0/1\nTe1/0/1   14      00:00:5E:00:53:02   Te 1/9       hq-l1-core-swi...",
    "show lldp remote-device detail Te1/0/1": "Local Interface: Te1/0/1\n\nRemote Identifier: 14\nPort ID: Te 1/9\nSystem Name: hq-l1-core-switch\nPort Description:\nManagement Address:\n    Type: IPv4\n    Address: 10.0.0.1",
  }));
  assert.deepEqual([facts?.model, facts?.serial, facts?.osVersion], ["N3048EP-ON", "FAKE1", "6.6.3.10"]);
  assert.deepEqual(facts?.neighbors, [{ localPort: "Te1/0/1", name: "hq-l1-core-switch", remotePort: "Te 1/9", ip: "10.0.0.1" }]);
});

it("leaves a brand it does not know alone", async () => {
  assert.equal(await readPromptFacts(fakeDell({ "show version": "Cisco IOS Software" })), null);
});
