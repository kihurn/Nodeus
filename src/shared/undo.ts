import { undoVrp } from "./vrp.js";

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
    // A list entry is the item itself, not a value: "network-instance default interface ethernet-1/3.0"
    if (verb === "set" && path.at(-2) === "interface") {
      if (!now.some((l) => starts(l, `set / ${path.join(" ")}`))) add(`delete / ${path.join(" ")}`);
      continue;
    }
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
