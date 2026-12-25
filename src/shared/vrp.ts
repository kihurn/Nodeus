import { portKey } from "./ports.js";

/**
 * The Huawei VRP settings a change may use. Each one has a known undo; anything else is refused,
 * because Nodeus could not put it back.
 */
interface Setting {
  /** The fixed words, without the value: "port default vlan" */
  words: string;
  value: RegExp;
  /** On when the config says nothing about it, so undoing "off" means typing it again */
  defaultOn?: boolean;
}

const none = /^$/;
const PORT_SETTINGS: Setting[] = [
  { words: "description", value: /^\S.*$/ },
  { words: "shutdown", value: none },
  { words: "port link-type", value: /^(access|trunk|hybrid)$/ },
  { words: "port default vlan", value: /^\d+$/ },
  { words: "port trunk pvid vlan", value: /^\d+$/ },
  { words: "port trunk allow-pass vlan", value: /^\d+( to \d+| \d+)*$/ },
  { words: "port-isolate enable", value: /^(group \d+)?$/ },
  { words: "stp edged-port", value: /^(enable|disable)$/ },
  { words: "stp", value: /^(enable|disable)$/, defaultOn: true },
  { words: "storm-control broadcast", value: /^[\w -]+$/ },
  { words: "storm-control multicast", value: /^[\w -]+$/ },
  { words: "storm-control unicast", value: /^[\w -]+$/ },
  { words: "loopback-detect enable", value: none },
  { words: "lldp enable", value: none, defaultOn: true },
  { words: "poe enable", value: none, defaultOn: true },
  { words: "negotiation auto", value: none, defaultOn: true },
  { words: "speed", value: /^[\w ]+$/ },
  { words: "duplex", value: /^(full|half)$/ },
  { words: "mtu", value: /^\d+$/ },
];
const VLAN_SETTINGS: Setting[] = [
  { words: "name", value: /^\S+$/ },
  { words: "description", value: /^\S.*$/ },
];

const bare = (cmd: string) => cmd.trim().replace(/^undo /, "");
const starts = (line: string, words: string) => line === words || line.startsWith(`${words} `);

/** Which setting a command or a config line is about. */
function settingOf(line: string, list: Setting[]): Setting | undefined {
  return list.find((s) => starts(bare(line), s.words));
}

function isValid(cmd: string, setting: Setting): boolean {
  const value = bare(cmd).slice(setting.words.length).trim();
  if (!cmd.startsWith("undo ")) return setting.value.test(value);
  if (setting.words === "stp") return false; // say "stp disable"
  // "undo port default vlan 50" is refused by the switch; allow-pass needs its list
  if (setting.words === "port trunk allow-pass vlan") return setting.value.test(value);
  return value === "" || (setting.words === "port-isolate enable" && setting.value.test(value));
}

export type VrpView = { kind: "ports"; ports: string[] } | { kind: "vlan"; id: number } | null;
export interface VrpStep {
  line: string;
  /** Where the line is typed */
  view: VrpView;
  problem?: string;
  /** VLANs this line creates if they do not exist */
  vlans?: number[];
  setting?: Setting;
}

const PORT_NAME = /^(?:GigabitEthernet|GE|XGigabitEthernet|XGE|MultiGE|10GE|25GE|40GE|100GE|Ethernet) ?\d+(?:\/\d+)+$/i;

/** "GigabitEthernet0/0/1 to GigabitEthernet0/0/4" as a list, or null when it is not a clear range of ports. */
function portRange(text: string): string[] | null {
  const ends = text.split(" to ").map((p) => p.trim());
  if (ends.length > 2 || !ends.every((p) => PORT_NAME.test(p))) return null;
  const [from, to] = ends.map((p) => /^(.*\/)(\d+)$/.exec(p.replace(/\s/g, ""))!);
  if (!to) return [from[0]];
  const [a, b] = [Number(from[2]), Number(to[2])];
  if (portKey(`${from[1]}1`) !== portKey(`${to[1]}1`) || b < a || b - a > 100) return null;
  return Array.from({ length: b - a + 1 }, (_, i) => `${from[1]}${a + i}`);
}

export function vlanList(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(\d+)(?: to (\d+))?/g)) {
    const [a, b] = [Number(m[1]), Math.min(Number(m[2] ?? m[1]), 4094)];
    for (let v = a; v <= b; v++) out.push(v);
  }
  return out;
}

/** Reads a change line by line, the way the switch will. */
export function readVrp(commands: string[]): VrpStep[] {
  let view: VrpView = null;
  return commands.map((raw): VrpStep => {
    const line = raw.trim();
    const no = (problem: string): VrpStep => {
      view = null;
      return { line, view: null, problem };
    };
    if (line === "quit") {
      if (!view) return { line, view: null, problem: "there is no port or VLAN to leave here." };
      view = null;
      return { line, view: null };
    }
    const place = /^(?:interface|port-group group-member) (.+)$/.exec(line)?.[1];
    if (place) {
      if (/^vlanif/i.test(place)) return no("VLAN interfaces carry management; change them on site.");
      if (/^meth/i.test(place)) return no("this is the management port.");
      if (/^eth-trunk/i.test(place)) return no("a port bundle usually leads to the rest of the network; change it on site.");
      const ports = portRange(place);
      if (!ports || (ports.length > 1 && line.startsWith("interface"))) {
        return no("write one port in full, or a range as: port-group group-member GigabitEthernet0/0/1 to GigabitEthernet0/0/4.");
      }
      view = { kind: "ports", ports };
      return { line, view };
    }
    if (/^(port-group|group-member)\b/.test(line)) {
      return no("a saved port group may hold other ports; use: port-group group-member GigabitEthernet0/0/1 to GigabitEthernet0/0/4.");
    }
    const batch = /^vlan batch (\d+(?: to \d+| \d+)*)$/.exec(line)?.[1];
    const one = /^vlan (\d+)$/.exec(line)?.[1];
    if (batch || one) {
      view = one ? { kind: "vlan", id: Number(one) } : null;
      const vlans = vlanList(batch ?? one!);
      const ok = vlans.length > 0 && vlans.every((v) => v >= 1 && v <= 4094);
      return { line, view, vlans, ...(ok ? {} : { problem: "VLAN numbers go from 1 to 4094." }) };
    }
    if (/^undo vlan\b/.test(line)) return no("removing VLANs is not allowed here.");
    const setting = settingOf(line, view?.kind === "vlan" ? VLAN_SETTINGS : PORT_SETTINGS);
    if (!setting) return { line, view, problem: "this kind of command is not on the allowed list." };
    if (!view) return { line, view, problem: "name the port first, with: interface GigabitEthernet0/0/N." };
    if (!isValid(line, setting)) return { line, view, problem: "this is not a valid form of this setting." };
    return { line, view, setting };
  });
}

/** Config lines under "interface X" or "vlan N". */
function section(config: string[], isHeader: (line: string) => boolean): string[] {
  const at = config.findIndex((l) => !l.startsWith(" ") && isHeader(l.trim()));
  const rest = at < 0 ? [] : config.slice(at + 1);
  const end = rest.findIndex((l) => !l.startsWith(" "));
  return (end < 0 ? rest : rest.slice(0, end)).map((l) => l.trim());
}

const interfaceIs = (port: string) => (line: string) =>
  line.startsWith("interface ") && portKey(line.slice(10)) === portKey(port);

export function undoVrp(commands: string[], config: string[]): string[] {
  const steps = readVrp(commands);
  const existing = new Set([1, ...config.flatMap((l) => {
    const list = /^vlan (?:batch )?(\d.*)$/.exec(l)?.[1];
    return list ? vlanList(list) : [];
  })]);
  const created = [...new Set(steps.flatMap((s) => s.vlans ?? []))].filter((v) => !existing.has(v));

  // Commands per place, in the order typed
  const places = new Map<string, { enter: string; now: string[]; done: VrpStep[] }>();
  for (const step of steps) {
    if (!step.setting || !step.view) continue;
    const { view } = step;
    if (view.kind === "vlan" && created.includes(view.id)) continue; // goes away with the VLAN
    const here = view.kind === "vlan"
      ? [{ enter: `vlan ${view.id}`, header: (l: string) => l === `vlan ${view.id}` }]
      : view.ports.map((p) => ({ enter: `interface ${p}`, header: interfaceIs(p) }));
    for (const { enter, header } of here) {
      const key = portKey(enter);
      if (!places.has(key)) places.set(key, { enter, now: section(config, header), done: [] });
      places.get(key)!.done.push(step);
    }
  }

  const out: string[] = [];
  for (const { enter, now, done } of places.values()) {
    const lines: string[] = [];
    for (const { line, setting } of [...done].reverse()) {
      const { words, defaultOn } = setting!;
      const list = enter.startsWith("vlan") ? VLAN_SETTINGS : PORT_SETTINGS;
      const old = now.filter((l) => settingOf(l, list) === setting);
      const off = line.startsWith("undo ") || line === "stp disable";
      if (words === "port trunk allow-pass vlan") {
        if (!off) lines.push(`undo ${line}`);
        // VLAN 1 is allowed unless the config says otherwise
        const one = vlanList(line).includes(1) && !old.some((l) => l.startsWith("undo ") && vlanList(l).includes(1));
        if (one) lines.push("port trunk allow-pass vlan 1");
        lines.push(...old);
      } else if (old.length) lines.push(...old);
      else if (off && defaultOn) lines.push(words === "stp" ? "stp enable" : words);
      else if (!off && !defaultOn) lines.push(`undo ${words}`);
    }
    if (lines.length) out.push(enter, ...new Set(lines), "quit");
  }
  if (created.length) out.push(`undo vlan batch ${created.join(" ")}`);
  return out;
}

/** Config lines that differ and that no command was about, port by port. */
export function unexpectedVrp(before: string[], after: string[], commands: string[]): string[] {
  const steps = readVrp(commands);
  const asked = new Set<string>();
  for (const { view, vlans, setting } of steps) {
    if (vlans) asked.add("vlan batch");
    const places = view?.kind === "vlan" ? [`vlan ${view.id}`] : (view?.ports.map((p) => portKey(`interface ${p}`)) ?? []);
    for (const place of places) {
      asked.add(place);
      if (setting) asked.add(`${place}|${setting.words}`);
    }
  }
  const flat = (config: string[]) => {
    let place = "";
    return config
      .filter((l) => l.trim() && l.trim() !== "#")
      .map((l) => {
        if (!l.startsWith(" ")) place = l.trim();
        const words = settingOf(l, place.startsWith("vlan ") ? VLAN_SETTINGS : PORT_SETTINGS)?.words ?? l.trim();
        const about = !l.startsWith(" ")
          ? place.startsWith("vlan batch ") ? "vlan batch" : place.startsWith("vlan ") ? place : portKey(place)
          : `${place.startsWith("vlan ") ? place : portKey(place)}|${words}`;
        return { full: `${place}|${l.trim()}`, text: l.trim(), about };
      });
  };
  const [a, b] = [flat(before), flat(after)];
  const [inA, inB] = [new Set(a.map((l) => l.full)), new Set(b.map((l) => l.full))];
  return [...a.filter((l) => !inB.has(l.full)), ...b.filter((l) => !inA.has(l.full))]
    .filter((l) => !asked.has(l.about))
    .map((l) => l.text);
}
