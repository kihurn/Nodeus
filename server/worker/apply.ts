import { diffLines } from "../configs.js";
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

/** What a config line or command is about, without its value: "interface e1 description". */
function subject(line: string): string {
  const words = line
    .trim()
    .replace(/^(?:set|delete) \/ |^undo /, "")
    .replace(/\s+".*$/, " VALUE") // a quoted value can hold spaces
    .split(/\s+/);
  return (words.length > 1 ? words.slice(0, -1) : words).join(" ");
}

/**
 * Config lines that changed although no command was about them. SR Linux once added an edit left
 * over from an earlier session; this catches that and anything like it, on every brand.
 */
export function unexpectedLines(before: string[], after: string[], commands: string[]): string[] {
  const asked = commands.map(subject);
  const whole = commands.map((c) => c.trim().replace(/^(?:set|delete) \/ |^undo /, ""));
  return diffLines(before, after)
    .filter((l) => l.kind !== "context")
    .map((l) => l.text.trim())
    .filter((text) => text && text !== "#" && text !== "quit")
    .filter((text) => {
      const line = text.replace(/^set \/ /, "");
      return !asked.some((a) => line === a || line.startsWith(`${a} `)) && !whole.some((w) => line === w || line.startsWith(`${w} `));
    });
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
    "discard stay", // SR Linux keeps unfinished edits of this user; start clean
    ...req.commands,
    `commit confirmed timeout ${CONFIRM_SECONDS}`,
  ]);
  if (!/All changes have been committed/.test(out)) {
    const why = /(?:Parsing error|Error)[^\n]*/i.exec(out)?.[0].slice(0, 300) ?? "the switch did not accept it";
    return { status: "failed", message: `Nothing was changed: ${why}`, before, after: before };
  }
  try {
    return await confirmSrl(ssh, req, facts, read, before);
  } catch (err) {
    return {
      status: "failed",
      message: `Lost contact during the change (${reason(err)}). The switch undoes an unconfirmed change by itself within ${CONFIRM_SECONDS} seconds. Check it before trying again.`,
      before,
      after: before,
    };
  }
}

const NOT_SAVED = "Applied and checked, but the switch did not confirm saving it. Save it on the switch, or a restart will drop it.";
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/\.$/, "");

async function confirmSrl(
  ssh: SshConnection,
  req: ChangeRequest,
  facts: DeviceFacts,
  read: (c: SshConnection) => Promise<string[]>,
  before: string[],
): Promise<ChangeOutcome> {
  const after = await read(ssh);
  const extra = unexpectedLines(before, after, req.commands);
  const broke = extra.length
    ? `it also changed something nobody asked for (${extra[0].slice(0, 120)})`
    : await checkAfter(req, facts);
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
  // If the checks took longer than the timer, the switch has already undone it
  const kept = await read(ssh);
  if (kept.join("\n") !== after.join("\n")) {
    return {
      status: kept.join("\n") === before.join("\n") ? "undone" : "failed",
      message: "The switch did not keep the change: the checks took too long. Try again.",
      before,
      after: kept,
    };
  }
  const saved = await ssh.exec("save startup").then(() => true, () => false);
  return { status: "done", message: saved ? "Applied, checked and saved." : NOT_SAVED, before, after };
}

/** Older VRP has no timed undo, so the first session stays open to type the undo commands. */
export async function applyVrp(ssh: SshConnection, req: ChangeRequest, facts: DeviceFacts): Promise<ChangeOutcome> {
  const sh = await ssh.shell(VRP_PROMPT);
  await sh.read();
  await sh.run("screen-length 0 temporary");
  const read = async () => vrpOutput(await sh.run("display current-configuration", 60_000)).split("\n");
  const before = await read();

  const check = async (): Promise<string | null> => {
    const refused = await typeAll(sh, req.commands);
    if (refused) return refused;
    const extra = unexpectedLines(before, await read(), req.commands);
    return extra.length
      ? `it also changed something nobody asked for (${extra[0].slice(0, 120)})`
      : checkAfter(req, facts);
  };
  const putBack = async (broke: string): Promise<ChangeOutcome> => {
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
  };

  // A slow or dropped session must not leave a half-typed change behind
  const broke = await check().catch(reason);
  if (broke) {
    return putBack(broke).catch((err: unknown) => ({
      status: "failed" as const,
      message: `Lost contact during the change (${reason(err)}). Part of it may be active, but nothing was saved: restarting the switch returns it to its saved config.`,
      before,
      after: before,
    }));
  }
  let after = before;
  try {
    after = await read();
    if (/\[Y\/N\]/i.test(await sh.run("save"))) await sh.run("y", 60_000);
  } catch {
    return { status: "done", message: NOT_SAVED, before, after };
  }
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
