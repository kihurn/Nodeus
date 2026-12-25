import { hasPort, portKey } from "../../src/shared/ports.js";
import { computeUndo } from "../../src/shared/undo.js";
import { unexpectedVrp } from "../../src/shared/vrp.js";
import { diffLines } from "../configs.js";
import type { SwitchVendor } from "../ssh-guard.js";
import { readFacts, VRP_PROMPT, vrpOutput, type DeviceFacts } from "./drivers.js";
import { connectSsh, type ShellSession, type SshConnection, type SshTarget } from "./ssh.js";

export interface ChangeRequest {
  target: SshTarget;
  vendor: SwitchVendor;
  commands: string[];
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
  const now = new Map(after.interfaces.map((i) => [portKey(i.name), i.up]));
  const lost = before.interfaces.filter((i) => i.up && now.get(portKey(i.name)) === false && !hasPort(ports, i.name));
  if (lost.length) return `port ${lost.map((i) => i.name).join(", ")} went down`;
  const peers = new Set(after.neighbors.map((n) => n.name));
  const gone = before.neighbors.filter((n) => !peers.has(n.name) && !hasPort(ports, n.localPort));
  if (gone.length) return `neighbor ${gone.map((n) => n.name).join(", ")} disappeared`;
  return null;
}

/** What a Nokia config line or command is about, without its value: "interface e1 description". */
function subject(line: string): string {
  const words = line
    .trim()
    .replace(/^(?:set|delete) \/ /, "")
    .replace(/\s+".*$/, " VALUE") // a quoted value can hold spaces
    .split(/\s+/);
  return (words.length > 1 ? words.slice(0, -1) : words).join(" ");
}

/**
 * Config lines that changed although no command was about them. SR Linux once added an edit left
 * over from an earlier session; this catches that and anything like it, on every brand.
 */
export function unexpectedLines(vendor: string, before: string[], after: string[], commands: string[]): string[] {
  if (vendor === "huawei_vrp") return unexpectedVrp(before, after, commands);
  const asked = commands.map(subject);
  const whole = commands.map((c) => c.trim().replace(/^(?:set|delete) \/ /, ""));
  return diffLines(before, after)
    .filter((l) => l.kind !== "context")
    .map((l) => l.text.trim())
    .filter((text) => {
      const line = text.replace(/^set \/ /, "");
      // SR Linux lists a port without settings as a bare parent line, which comes and goes with its first setting
      if (whole.some((a) => a.startsWith(`${line} `))) return false;
      return text && ![...asked, ...whole].some((a) => line === a || line.startsWith(`${a} `));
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
  const refused = /^(?:At line \d+: )?(?:Parsing error|Error)\b[^\n]*/m.exec(out)?.[0].slice(0, 300);
  if (!/All changes have been committed/.test(out)) {
    return { status: "failed", message: `Nothing was changed: ${refused ?? "the switch did not accept it"}`, before, after: before };
  }
  try {
    return await confirmSrl(ssh, req, facts, read, before, refused);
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
const worked = (r: { code: number; output: string }) => r.code === 0 && !/^\s*Error\b/im.test(r.output);
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/\.$/, "");

async function confirmSrl(
  ssh: SshConnection,
  req: ChangeRequest,
  facts: DeviceFacts,
  read: (c: SshConnection) => Promise<string[]>,
  before: string[],
  refused: string | undefined,
): Promise<ChangeOutcome> {
  const after = await read(ssh);
  const extra = unexpectedLines(req.vendor, before, after, req.commands);
  const broke = refused
    ? `the switch refused part of it (${refused})`
    : extra.length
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
  // If the checks took longer than the timer, the switch has already undone it and refuses this
  const accepted = worked(await ssh.exec("tools system configuration confirmed-accept"));
  const kept = await read(ssh);
  if (kept.join("\n") !== after.join("\n")) {
    return {
      status: kept.join("\n") === before.join("\n") ? "undone" : "failed",
      message: "The switch did not keep the change: the checks took too long. Try again.",
      before,
      after: kept,
    };
  }
  if (!accepted) {
    return {
      status: "failed",
      message: `The switch did not confirm the change, so it undoes it by itself within ${CONFIRM_SECONDS} seconds. Try again.`,
      before,
      after: kept,
    };
  }
  const saved = await ssh.exec("save startup").then(worked, () => false);
  return { status: "done", message: saved ? "Applied, checked and saved." : NOT_SAVED, before, after };
}

/** Older VRP has no timed undo, so the first session stays open to type the undo commands. */
export async function applyVrp(ssh: SshConnection, req: ChangeRequest, facts: DeviceFacts): Promise<ChangeOutcome> {
  const sh = await ssh.shell(VRP_PROMPT);
  await sh.read();
  await sh.run("screen-length 0 temporary");
  const read = async () => vrpOutput(await sh.run("display current-configuration", 60_000)).split("\n");
  const before = await read();
  // Worked out now, not when it was drafted: another change may have touched the same port since
  const undo = computeUndo(req.vendor, req.commands, before);

  const check = async (): Promise<string | null> => {
    const refused = await typeAll(sh, req.commands);
    if (refused) return refused;
    const extra = unexpectedLines(req.vendor, before, await read(), req.commands);
    return extra.length
      ? `it also changed something nobody asked for (${extra[0].slice(0, 120)})`
      : checkAfter(req, facts);
  };
  const putBack = async (broke: string): Promise<ChangeOutcome> => {
    const undoRefused = await typeAll(sh, undo, true);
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
    if (!(await saveVrp(sh))) return { status: "done", message: NOT_SAVED, before, after };
  } catch {
    return { status: "done", message: NOT_SAVED, before, after };
  }
  return { status: "done", message: "Applied, checked and saved.", before, after };
}

const asks = (out: string) => /\[Y\/N\]:?\s*$/i.test(out);

/**
 * Returns the first problem, or null when every line was accepted. A change stops at its first
 * problem and says no to questions. An undo goes on, and says yes: it must put back all it can.
 */
async function typeAll(sh: ShellSession, commands: string[], undoing = false): Promise<string | null> {
  await sh.run("system-view");
  let problem: string | null = null;
  let lost = false; // the port could not be entered, so its lines would land somewhere else
  for (const cmd of commands) {
    if (/^(interface|vlan|undo vlan) /.test(cmd)) lost = false;
    if (lost) continue;
    let out = await sh.run(cmd);
    let asked = false;
    for (let i = 0; asks(out) && i < 3; i++) {
      asked = true;
      out = await sh.run(undoing ? "y" : "n");
    }
    const error = /^\s*Error:.*$/im.exec(out)?.[0].trim();
    if (!error && !(asked && !undoing)) continue;
    problem ??= error ? `the switch refused "${cmd}" (${error})` : `the switch asked for a confirmation on "${cmd}"; do this one on the switch itself`;
    if (!undoing) break;
    lost = /^(interface|vlan) /.test(cmd);
  }
  await sh.run("return");
  return problem;
}

async function saveVrp(sh: ShellSession): Promise<boolean> {
  let out = await sh.run("save", 60_000);
  for (let i = 0; asks(out) && i < 3; i++) out = await sh.run("y", 60_000);
  return /success/i.test(out) && !/^\s*Error:/im.test(out);
}
