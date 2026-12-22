import type { SwitchVendor } from "../ssh-guard.js";
import { readFacts, VRP_PROMPT, vrpOutput, type DeviceFacts } from "./drivers.js";
import { connectSsh, type ShellSession, type SshConnection, type SshTarget } from "./ssh.js";

export interface ChangeRequest {
  target: SshTarget;
  vendor: SwitchVendor;
  commands: string[];
  undo: string[];
  /** Ports the change is about; losing link there is not a failure */
  ports: string[];
}

export interface ChangeOutcome {
  status: "done" | "undone" | "failed";
  message: string;
  before: string[];
  after: string[];
}

/** Seconds a switch keeps an unconfirmed change before it undoes it by itself */
const CONFIRM_SECONDS = 60;

/** What broke between two readings, or null. */
export function whatBroke(before: DeviceFacts, after: DeviceFacts, ports: string[]): string | null {
  const now = new Map(after.interfaces.map((i) => [i.name, i.up]));
  const lost = before.interfaces.filter((i) => i.up && now.get(i.name) === false && !ports.includes(i.name));
  if (lost.length) return `port ${lost.map((i) => i.name).join(", ")} went down`;
  const peers = new Set(after.neighbors.map((n) => n.name));
  const gone = before.neighbors.filter((n) => !peers.has(n.name) && !ports.includes(n.localPort));
  if (gone.length) return `neighbor ${gone.map((n) => n.name).join(", ")} disappeared`;
  return null;
}

/** Logs in again from scratch: proves the switch can still be managed. */
async function checkAfter(req: ChangeRequest, before: DeviceFacts): Promise<string | null> {
  await new Promise((r) => setTimeout(r, 4_000)); // links need a moment to settle
  try {
    const ssh = await connectSsh(req.target);
    try {
      return whatBroke(before, await readFacts(ssh, req.vendor), req.ports);
    } finally {
      ssh.close();
    }
  } catch {
    return "Nodeus could not log in again";
  }
}

export async function applyChange(req: ChangeRequest): Promise<ChangeOutcome> {
  const ssh = await connectSsh(req.target);
  try {
    const facts = await readFacts(ssh, req.vendor);
    return req.vendor === "nokia_srl" ? await applySrl(ssh, req, facts) : await applyVrp(ssh, req, facts);
  } finally {
    ssh.close();
  }
}

/** SR Linux undoes an unconfirmed commit by itself, even when we have lost contact. */
async function applySrl(ssh: SshConnection, req: ChangeRequest, facts: DeviceFacts): Promise<ChangeOutcome> {
  const read = async (c: SshConnection) => (await c.exec("info flat")).output.trimEnd().split("\n");
  const before = await read(ssh);
  const out = await ssh.batch([
    "enter candidate private",
    ...req.commands,
    `commit confirmed timeout ${CONFIRM_SECONDS}`,
  ]);
  if (!/All changes have been committed/.test(out)) {
    const why = /(?:Parsing error|Error)[^\n]*/i.exec(out)?.[0].slice(0, 300) ?? "the switch did not accept it";
    return { status: "failed", message: `Nothing was changed: ${why}`, before, after: before };
  }
  const after = await read(ssh);
  const broke = await checkAfter(req, facts);
  if (broke) {
    await ssh.exec("tools system configuration confirmed-reject").catch(() => {});
    const now = await read(ssh).catch(() => null);
    const back = now?.join("\n") === before.join("\n");
    return {
      status: "undone",
      message: `Undone, because ${broke}. ${back ? "The config is exactly as it was." : `The switch finishes undoing it by itself within ${CONFIRM_SECONDS} seconds.`}`,
      before,
      after: now ?? before,
    };
  }
  await ssh.exec("tools system configuration confirmed-accept");
  await ssh.exec("save startup");
  return { status: "done", message: "Applied, checked and saved.", before, after };
}

/** Older VRP has no timed undo, so the first session stays open to type the undo commands. */
async function applyVrp(ssh: SshConnection, req: ChangeRequest, facts: DeviceFacts): Promise<ChangeOutcome> {
  const sh = await ssh.shell(VRP_PROMPT);
  await sh.read();
  await sh.run("screen-length 0 temporary");
  const read = async () => vrpOutput(await sh.run("display current-configuration", 60_000)).split("\n");
  const before = await read();

  const refused = await typeAll(sh, req.commands);
  const broke = refused ?? (await checkAfter(req, facts));
  if (broke) {
    const undoRefused = await typeAll(sh, req.undo);
    const after = await read();
    const back = after.join("\n") === before.join("\n");
    return {
      status: back ? "undone" : "failed",
      message: back
        ? `Undone, because ${broke}. The config is exactly as it was.`
        : `${broke}. The undo did not bring everything back${undoRefused ? ` (${undoRefused})` : ""}. Nothing was saved, so restarting the switch returns it to its saved config.`,
      before,
      after,
    };
  }
  const after = await read();
  if (/\[Y\/N\]/i.test(await sh.run("save"))) await sh.run("y", 60_000);
  return { status: "done", message: "Applied, checked and saved.", before, after };
}

/** Returns why it stopped, or null when every line was accepted. */
async function typeAll(sh: ShellSession, commands: string[]): Promise<string | null> {
  await sh.run("system-view");
  let problem: string | null = null;
  for (const cmd of commands) {
    const error = /^\s*Error:.*$/im.exec(await sh.run(cmd))?.[0].trim();
    if (error) {
      problem = `the switch refused "${cmd}" (${error})`;
      break;
    }
  }
  await sh.run("return");
  return problem;
}
