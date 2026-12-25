import { hasPort } from "./ports.js";
import { readVrp } from "./vrp.js";

/**
 * What a change may contain, whoever wrote it (AI or engineer). Fixed rules, no AI.
 * Anything that could lock engineers out, restart the switch or touch logins is refused.
 */
export interface ChangeTarget {
  vendor: string;
  /** Ports that lead to other known switches */
  uplinkPorts: string[];
}

export const CHANGE_VENDORS = ["huawei_vrp", "nokia_srl"];

const NEVER =
  /\b(reboot|reload|reset|erase|format|factory|startup|boot|upgrade|patch|rollback|save|commit|bash|tftp|ftp|scp|sftp|password|cipher|secret|community)\b/i;
const SRL_LINE = /^(set|delete) \/ (interface|network-instance) (\S+)( .+)?$/;
const UPLINK = "this is the link to the rest of the network.";

/** Problems in plain words. Empty = may be shown for approval. */
export function checkChange(target: ChangeTarget, commands: string[]): string[] {
  const bad: string[] = [];
  if (!CHANGE_VENDORS.includes(target.vendor)) return ["Nodeus cannot change this switch brand yet."];
  if (commands.length === 0) return ["There are no commands."];
  if (commands.length > 60) return ["Too many commands for one change (60 at most)."];

  const steps = target.vendor === "huawei_vrp" ? readVrp(commands) : [];
  commands.forEach((raw, i) => {
    const line = raw.trim();
    const say = (why: string) => bad.push(`"${line.slice(0, 80)}": ${why}`);
    // eslint-disable-next-line no-control-regex
    if (!line || line.length > 200 || /[\x00-\x1f\x7f;|&`<>?]/.test(line)) {
      return say("empty, too long or contains characters that are not allowed.");
    }
    if (NEVER.test(line.replace(/\bdescription\s.*$/i, ""))) {
      return say("restarts, files, logins and saving are never part of a change.");
    }
    const step = steps[i];
    if (step) {
      if (step.problem) say(step.problem);
      else if (step.view?.kind === "ports" && !step.setting && step.view.ports.some((p) => hasPort(target.uplinkPorts, p))) say(UPLINK);
      return;
    }
    const m = SRL_LINE.exec(line);
    // Everything but description text is checked, wherever it sits: any port or connection the line names counts.
    const plain = line.replace(/\bdescription\s+("[^"]*"|\S+)/g, "description");
    const named = plain.split(/\s+/).map((t) => t.replace(/"/g, "").replace(/\.\d+$/, ""));
    if (!m) say("only set or delete on an interface or network-instance is allowed.");
    else if (line.includes("\\") || line.split('"').length % 2 === 0) say("quotes must come in pairs, without backslashes.");
    else if (!m[4]) say("this would remove the whole item; name the setting to change.");
    else if (named.some((n) => /^mgmt\d*$/.test(n))) say("this is the management connection.");
    else if (/[*{[]/.test(plain)) say("name one item at a time.");
    else if (named.some((n) => /^lag\d+$/.test(n))) say("a port bundle usually leads to the rest of the network; change it on site.");
    else if (named.some((n) => hasPort(target.uplinkPorts, n))) say(UPLINK);
  });
  return bad;
}

/** Ports the change names, so "went down" there is expected. */
export function portsNamed(commands: string[]): string[] {
  const srl = commands.flatMap((c) => /^(?:set|delete) \/ interface "?([^\s"]+)/.exec(c.trim())?.[1] ?? []);
  const vrp = readVrp(commands).flatMap((s) => (s.view?.kind === "ports" ? s.view.ports : []));
  return [...new Set([...srl, ...vrp])];
}
