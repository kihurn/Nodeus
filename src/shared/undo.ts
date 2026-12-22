import { portsNamed } from "./change-guard.js";

/**
 * Works out how to undo a change from the switch's current config. Fixed logic, no AI: a wrong undo
 * is the one mistake nobody notices until it is needed.
 */
export function computeUndo(vendor: string, commands: string[], config: string[]): string[] {
  return vendor === "nokia_srl" ? undoSrl(commands, config) : undoVrp(commands, config);
}

const words = (s: string) => s.match(/"[^"]*"|\S+/g) ?? [];
const starts = (line: string, prefix: string) => line === prefix || line.startsWith(`${prefix} `);

function undoSrl(commands: string[], config: string[]): string[] {
  const now = config.map((l) => l.trim());
  const undo: string[] = [];
  const add = (l: string) => {
    if (!undo.includes(l)) undo.push(l);
  };
  for (const raw of [...commands].reverse()) {
    const [verb, , ...path] = words(raw.trim());
    // A deleted setting comes back; a changed one gets its old value
    const about = (verb === "delete" ? path : path.slice(0, -1)).join(" ");
    const old = now.filter((l) => starts(l, `set / ${about}`));
    if (old.length) old.forEach(add);
    else if (verb === "set") {
      // New: remove the highest part that did not exist before
      let depth = 3;
      while (depth < path.length - 1 && now.some((l) => starts(l, `set / ${path.slice(0, depth).join(" ")}`))) depth++;
      add(`delete / ${path.slice(0, depth).join(" ")}`);
    }
  }
  return undo;
}

/** "port default vlan 20" is about "port default vlan"; "shutdown" is about itself. */
function vrpSubject(cmd: string): string {
  const m = /^(description|port link-type|port default vlan|port trunk pvid vlan|port trunk allow-pass vlan|name|mtu|speed|duplex)\b/.exec(cmd);
  return m?.[1] ?? cmd;
}

function undoVrp(commands: string[], config: string[]): string[] {
  const perPort = new Map<string, string[]>();
  let ports: string[] = [];
  for (const raw of commands) {
    const cmd = raw.trim();
    if (/^(interface|port-group)\b/.test(cmd)) ports = portsNamed([cmd]);
    else if (/^group-member /.test(cmd)) ports = [...ports, ...portsNamed([cmd])];
    else if (cmd === "quit") ports = [];
    else for (const p of ports) perPort.set(p, [...(perPort.get(p) ?? []), cmd]);
  }
  const out: string[] = [];
  for (const [port, done] of perPort) {
    const at = config.findIndex((l) => l.trim() === `interface ${port}`);
    const rest = at < 0 ? [] : config.slice(at + 1);
    const end = rest.findIndex((l) => !l.startsWith(" "));
    const now = (end < 0 ? rest : rest.slice(0, end)).map((l) => l.trim());
    const lines: string[] = [];
    for (const cmd of [...done].reverse()) {
      const about = vrpSubject(cmd.replace(/^undo /, ""));
      const old = now.filter((l) => starts(l, about));
      if (about === "port trunk allow-pass vlan") lines.push(`undo ${cmd.replace(/^undo /, "")}`, ...old);
      else if (old.length) lines.push(...old);
      else if (!cmd.startsWith("undo ")) lines.push(`undo ${about}`);
    }
    if (lines.length) out.push(`interface ${port}`, ...new Set(lines), "quit");
  }
  return out;
}
