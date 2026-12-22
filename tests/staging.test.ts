import assert from "node:assert/strict";
import { it } from "node:test";
// @ts-expect-error plain JS lab simulator
import { factoryState, VrpSession } from "../lab/sim/vrp.mjs";
import { readVrpFacts, VRP_PROMPT } from "../server/worker/drivers.js";
import { ShellSession, type SshConnection } from "../server/worker/ssh.js";
import { ConsoleError, ConsoleLink, type SerialPortLike } from "../src/lib/console-link.js";
import { buildStagingPlan, checkStaging, maskSecrets, type StagingInput } from "../src/shared/staging.js";
import { PassThrough, Duplex } from "node:stream";

const input: StagingInput = {
  hostname: "nb-test-05", building: "North Building", floor: "2",
  mgmtVlan: 99, mgmtIp: "10.10.0.25", mgmtMask: "255.255.255.0", gateway: "10.10.0.1",
  uplinkPort: "GigabitEthernet0/0/24", accessFrom: 1, accessTo: 23,
  preset: "public", accessVlan: 20, adminUser: "admin", adminPassword: "Lab-Only-Pass-1",
};

/** The simulated switch on the other end of a serial cable. */
function fakePort(state: ReturnType<typeof factoryState>): SerialPortLike {
  const vrp = new VrpSession(state);
  let out: ReadableStreamDefaultController<Uint8Array>;
  let line = "";
  return {
    open: async () => {},
    close: async () => {},
    readable: new ReadableStream({ start: (c) => void (out = c) }),
    writable: new WritableStream({
      write(chunk) {
        for (const ch of new TextDecoder().decode(chunk)) {
          if (ch !== "\r") line += ch;
          else {
            out.enqueue(new TextEncoder().encode(`${line}\r\n${vrp.line(line).replace(/\n/g, "\r\n")}`));
            line = "";
          }
        }
      },
    }),
  };
}

it("sets up a factory switch over the console and reads the same settings back", async () => {
  assert.deepEqual(checkStaging(input), []);
  const state = factoryState();
  let screen = "";
  const link = new ConsoleLink(fakePort(state), (t) => (screen += t));
  await link.open();
  const plan = buildStagingPlan(input, { username: "nodeus_ro", password: "Read-Only-Pass-1" });
  for (const cmd of plan.commands) await link.command(cmd);
  const lines = (await link.command("display current-configuration")).split("\n").map((l) => l.trim());
  for (const v of plan.verify) assert.ok(lines.includes(v), v);
  await link.command("save");
  assert.match(state.saved!, /sysname nb-test-05/);
  assert.ok(state.sections["interface GigabitEthernet0/0/23"].includes("port-isolate enable group 1"));
  assert.equal(state.sections["interface GigabitEthernet0/0/24"].includes("port default vlan 20"), false);
  // The collector account must not be able to change the switch
  assert.ok(lines.includes("local-user nodeus_ro privilege level 1"));
  assert.ok(!maskSecrets(screen).includes("Lab-Only-Pass-1"));
  await link.close();
});

it("stops at the first command the switch refuses", async () => {
  const link = new ConsoleLink(fakePort(factoryState()), () => {});
  await link.open();
  await link.command("system-view");
  await assert.rejects(link.command("frobnicate"), ConsoleError);
});

it("explains bad details instead of sending them", () => {
  const problems = (patch: Partial<StagingInput>) => checkStaging({ ...input, ...patch }).length;
  assert.equal(problems({ gateway: "10.10.1.1" }), 1);
  assert.equal(problems({ mgmtIp: "10.10.0.255" }), 1);
  assert.equal(problems({ mgmtMask: "255.0.255.0" }), 1);
  assert.equal(problems({ accessVlan: 99 }), 1);
  assert.equal(problems({ uplinkPort: "GigabitEthernet0/0/5" }), 1);
  assert.equal(problems({ hostname: "a\nsystem-view" }), 1);
  assert.equal(problems({ uplinkPort: "GigabitEthernet0/0/24\nreboot" }), 1);
  assert.equal(problems({ adminPassword: "has a space 1A" }), 1);
});

it("reads facts from a VRP prompt over SSH", async () => {
  const state = { ...factoryState(), name: "sw1", neighbor: ["GigabitEthernet0/0/24", "core1", "eth4"] };
  const vrp = new VrpSession(state);
  const out = new PassThrough();
  const stream = Duplex.from({ readable: out, writable: new PassThrough() }) as unknown as NodeJS.ReadWriteStream;
  stream.write = ((chunk: string) => {
    const line = chunk.replace(/\n$/, "");
    out.write(`${line}\r\n${vrp.line(line).replace(/\n/g, "\r\n")}`);
    return true;
  }) as never;
  const ssh = {
    shell: async (prompt: RegExp) => {
      assert.equal(prompt, VRP_PROMPT);
      out.write(`Welcome\r\n${vrp.prompt()}`);
      return new ShellSession(stream, prompt);
    },
  } as unknown as SshConnection;
  const facts = await readVrpFacts(ssh);
  assert.equal(facts?.hostname, "sw1");
  assert.equal(facts?.serial, "SIM21980107123");
  assert.equal(facts?.model, "S5735-L24T4X-A1");
  assert.equal(facts?.interfaces.find((i) => i.name === "GigabitEthernet0/0/24")?.up, true);
  assert.deepEqual(facts?.neighbors, [{ localPort: "GigabitEthernet0/0/24", name: "core1", remotePort: "eth4", ip: null }]);
});
