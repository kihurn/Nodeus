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

// "port" and "undo port" need an exact form: a wrong one is refused by the switch halfway through
const VRP_PORT =
  /^(?:port link-type (?:access|trunk|hybrid)|port default vlan \d+|port trunk (?:pvid vlan \d+|allow-pass vlan [\d to]+)|undo port default vlan|undo port trunk (?:pvid vlan|allow-pass vlan [\d to]+))$/;
const VRP_ALLOWED =
  /^(interface|port-group|group-member|vlan|name|description|port|stp|shutdown|port-isolate|lldp|mtu|speed|duplex|auto|negotiation|poe|storm-control|loopback-detect|quit|undo)\b/;
const VRP_UNDO_ALLOWED =
  /^undo (description|port|stp|shutdown|port-isolate|name|mtu|speed|duplex|negotiation|poe|storm-control|loopback-detect|lldp)\b/;
const SRL_LINE = /^(set|delete) \/ (interface|network-instance) (\S+)( .+)?$/;

const same = (a: string, b: string) => a.replace(/\s+/g, "").toLowerCase() === b.replace(/\s+/g, "").toLowerCase();

/** Problems in plain words. Empty = may be shown for approval. */
export function checkChange(target: ChangeTarget, commands: string[]): string[] {
  const bad: string[] = [];
  if (!CHANGE_VENDORS.includes(target.vendor)) return ["Nodeus cannot change this switch brand yet."];
  if (commands.length === 0) return ["There are no commands."];
  if (commands.length > 60) return ["Too many commands for one change (60 at most)."];

  for (const raw of commands) {
    const line = raw.trim();
    const say = (why: string) => bad.push(`"${line.slice(0, 80)}": ${why}`);
    // eslint-disable-next-line no-control-regex
    if (!line || line.length > 200 || /[\x00-\x1f\x7f;|&`<>?]/.test(line)) {
      say("empty, too long or contains characters that are not allowed.");
      continue;
    }
    if (NEVER.test(line.replace(/\bdescription\s.*$/i, ""))) {
      say("restarts, files, logins and saving are never part of a change.");
      continue;
    }
    if (target.vendor === "huawei_vrp") {
      const port = /^(?:interface|group-member) (.+)$/i.exec(line)?.[1];
      if (/^(?:undo )?port /.test(line) && !VRP_PORT.test(line)) say("this is not a valid port setting.");
      else if (/^undo vlan\b/.test(line)) say("removing VLANs is not allowed here.");
      else if (line.startsWith("undo ") ? !VRP_UNDO_ALLOWED.test(line) : !VRP_ALLOWED.test(line)) {
        say("this kind of command is not on the allowed list.");
      } else if (port && /^vlanif/i.test(port)) say("VLAN interfaces carry management; change them on site.");
      else if (port && target.uplinkPorts.some((u) => coversPort(port, u))) say("this is the link to the rest of the network.");
    } else {
      const m = SRL_LINE.exec(line);
      if (!m) say("only set or delete on an interface or network-instance is allowed.");
      else if (!m[4]) say("this would remove the whole item; name the setting to change.");
      else if (/^(mgmt|mgmt0)$/.test(m[3])) say("this is the management connection.");
      else if (/[*{[]/.test(m[3])) say("name one item at a time.");
      else if (m[2] === "interface" && target.uplinkPorts.some((u) => same(u, m[3]))) say("this is the link to the rest of the network.");
    }
  }
  return bad;
}

/** Does "GigabitEthernet0/0/1 to GigabitEthernet0/0/24", or one port, include this port? */
function coversPort(text: string, port: string): boolean {
  const last = /^(.*\/)(\d+)$/;
  const wanted = last.exec(port.replace(/\s+/g, ""));
  const [from, to] = text.split(/\s+to\s+/i).map((p) => last.exec(p.replace(/\s+/g, "")));
  if (!wanted || !from) return same(text, port);
  if (from[1].toLowerCase() !== wanted[1].toLowerCase()) return false;
  const n = Number(wanted[2]);
  return to ? n >= Number(from[2]) && n <= Number(to[2]) : n === Number(from[2]);
}

/** Ports the change names, so "went down" there is expected. */
export function portsNamed(commands: string[]): string[] {
  return commands.flatMap((line) => {
    const c = line.trim();
    const one = /^(?:interface (\S+)|(?:set|delete) \/ interface (\S+))/.exec(c);
    if (one) return [one[1] ?? one[2]];
    const range = /^group-member (\S*\/)(\d+)(?: to \S*\/(\d+))?$/.exec(c);
    if (!range) return [];
    const [from, to] = [Number(range[2]), Number(range[3] ?? range[2])];
    return Array.from({ length: Math.min(200, Math.max(0, to - from + 1)) }, (_, i) => `${range[1]}${from + i}`);
  });
}
