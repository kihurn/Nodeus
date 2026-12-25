/** A group's name is its whole path: "HQ · Level 2" is Level 2 inside HQ. */
export const SEP = " · ";
export const MAX_LEVELS = 6;

export const groupPath = (name: string): string[] =>
  name.split("·").map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean);

/** "" for a group at the top */
export const parentGroup = (name: string): string => name.split(SEP).slice(0, -1).join(SEP);

/** In the group itself or in any group inside it. group "" means "in no group". */
export const inGroup = (name: string | undefined, group: string): boolean =>
  group ? name === group || Boolean(name?.startsWith(group + SEP)) : !name;

/** "HQ", "HQ · Level 2": the group and every group above it, top first */
export const withParents = (name: string): string[] =>
  name.split(SEP).map((_, i, path) => path.slice(0, i + 1).join(SEP));

/** A group directly before the groups inside it, Level 2 before Level 10 */
export function compareGroups(a: string, b: string): number {
  const [x, y] = [a.split(SEP), b.split(SEP)];
  const i = x.findIndex((part, n) => part !== y[n]);
  return i < 0 || i >= y.length ? x.length - y.length : x[i].localeCompare(y[i], "en", { numeric: true });
}

export interface GroupMove {
  /** Group name; null takes the switches out of their group */
  group: string | null;
  deviceIds: string[];
}

// Auto group reads the place out of a switch name such as "hq-level_2-west_wing_01"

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
      return (text.charAt(0).toUpperCase() + text.slice(1)).slice(0, 60);
    })
    .join(SEP);
}

export interface AutoGroupPlan {
  moves: Array<{ group: string; deviceIds: string[] }>;
  /** The groups it fills and the ones above them, with all switches inside */
  tree: Array<{ group: string; size: number }>;
  /** Switches left out: nobody shares their group, or the name has no pattern */
  alone: number;
  noPattern: number;
}

/**
 * Only switches without a group are placed, so a move made by hand is never undone.
 * A switch that would be alone in its group goes in the one above.
 */
export function planAutoGroups(
  devices: Array<{ id: string; hostname: string; group?: string }>,
  existing: string[],
  depth: number,
): AutoGroupPlan {
  const known = new Map(existing.map((name) => [name.toLowerCase(), name]));
  const wanted: Array<{ id: string; path: string[] }> = [];
  const sizes = new Map<string, number>();
  let noPattern = 0;
  for (const d of devices) {
    if (d.group) continue;
    const parts = nameParts(d.hostname);
    if (!parts) {
      noPattern++;
      continue;
    }
    const path = withParents(label(parts.slice(0, depth))).map((p) => known.get(p.toLowerCase()) ?? p);
    wanted.push({ id: d.id, path });
    for (const p of path) sizes.set(p, (sizes.get(p) ?? 0) + 1);
  }
  const found = new Map<string, string[]>();
  const tree = new Map<string, number>();
  let alone = 0;
  for (const { id, path } of wanted) {
    // The groups above hold at least as many, so the ones that qualify come first
    const fits = path.filter((p) => sizes.get(p)! > 1 || known.has(p.toLowerCase()));
    if (!fits.length) {
      alone++;
      continue;
    }
    const group = fits[fits.length - 1];
    found.set(group, [...(found.get(group) ?? []), id]);
    for (const p of fits) tree.set(p, (tree.get(p) ?? 0) + 1);
  }
  return {
    moves: [...found].map(([group, deviceIds]) => ({ group, deviceIds })).sort((a, b) => compareGroups(a.group, b.group)),
    tree: [...tree].map(([group, size]) => ({ group, size })).sort((a, b) => compareGroups(a.group, b.group)),
    alone,
    noPattern,
  };
}
