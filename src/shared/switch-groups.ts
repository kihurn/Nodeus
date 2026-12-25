/** Auto group: reads the place out of a switch name such as "hq-level_2-west_wing_01". */

export interface GroupMove {
  /** Group name; null takes the switches out of their group */
  group: string | null;
  deviceIds: string[];
}

/** A number that belongs to the place, not to the switch */
const PLACE = /(^|_)((level|lvl|floor|block|building|bldg|tower)_?|[flb])\d+$/;
const IP = /^[\d.]+$|:/;

/** "hq-level_2-west_wing_01" becomes hq, level_2, west_wing. Null when the name has no pattern. */
export function nameParts(hostname: string): string[] | null {
  const name = hostname.trim().toLowerCase();
  if (IP.test(name)) return null;
  const host = name.split(".")[0];
  const parts = host.split(host.includes("-") ? "-" : "_").filter(Boolean);
  if (parts.length < 2) return null;
  while (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) parts.pop();
  const last = parts[parts.length - 1];
  if (!PLACE.test(last)) parts[parts.length - 1] = last.replace(/_?\d+$/, "") || last;
  return parts;
}

const word = (w: string) => (w.length < 3 ? w.toUpperCase() : w);

/** hq, level_lg, west_wing becomes "HQ · Level LG · West wing" */
function label(parts: string[]): string {
  return parts
    .map((part, i) => {
      if (i === 0 && part.length < 5) return part.toUpperCase();
      const text = part.split("_").filter(Boolean).map(word).join(" ");
      return text.charAt(0).toUpperCase() + text.slice(1);
    })
    .join(" · ");
}

export interface AutoGroupPlan {
  moves: Array<{ group: string; deviceIds: string[] }>;
  /** Switches left out: nobody shares their group, or the name has no pattern */
  alone: number;
  noPattern: number;
}

/** Only switches without a group are placed, so a move made by hand is never undone. */
export function planAutoGroups(
  devices: Array<{ id: string; hostname: string; group?: string }>,
  existing: string[],
  depth: number,
): AutoGroupPlan {
  const known = new Map(existing.map((name) => [name.toLowerCase(), name]));
  const found = new Map<string, string[]>();
  let noPattern = 0;
  for (const d of devices) {
    if (d.group) continue;
    const parts = nameParts(d.hostname);
    if (!parts) {
      noPattern++;
      continue;
    }
    const name = label(parts.slice(0, depth)).slice(0, 60);
    const group = known.get(name.toLowerCase()) ?? name;
    found.set(group, [...(found.get(group) ?? []), d.id]);
  }
  const all = [...found].map(([group, deviceIds]) => ({ group, deviceIds }));
  const moves = all
    .filter((m) => m.deviceIds.length > 1 || known.has(m.group.toLowerCase()))
    .sort((a, b) => a.group.localeCompare(b.group, "en", { numeric: true }));
  return { moves, alone: all.length - moves.length, noPattern };
}
