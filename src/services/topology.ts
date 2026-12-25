import type { TopologyGlyphKind } from "../components/NetworkDeviceIcon";
import type { DeviceRole, EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";
import { compareGroups, groupPath, inGroup, parentGroup, withParents } from "../shared/switch-groups";
import { ROLE_LABELS, ROLE_PLURAL_LABELS } from "../utils/hostnameParser";

/** What the page is opened on. Empty is the whole campus. */
export interface TopologyScope {
  role?: DeviceRole;
  /** A switch group and all groups inside it. "" means "in no group" */
  group?: string;
}

export interface TopologyTile {
  id: string;
  kind: TopologyGlyphKind;
  title: string;
  subtitle: string;
  status: EffectiveDeviceStatus;
  /** A single device: select it */
  deviceId?: string;
  /** A group: open it */
  open?: TopologyScope;
  devices: SwitchDevice[];
  /** Tiles this one hangs from, only from uplinks on record */
  uplinks: string[];
  /** Without an uplink on record: the tile it is only grouped under */
  groupedUnder?: string;
}

export interface TopologyPicture {
  /** What the tiles below hang from, top row first */
  upper: TopologyTile[][];
  tiles: TopologyTile[];
  /** Tiles left out because of the limit */
  hidden: number;
  /** Devices in view, before the "problems only" filter */
  total: number;
}

const BACKBONE_ROWS: DeviceRole[][] = [["router"], ["firewall", "load_balancer"], ["core", "wlc"]];
const UPPER_ROWS: DeviceRole[][] = [...BACKBONE_ROWS, ["distribution"], ["access"], ["ap"]];
const ROLE_ORDER = UPPER_ROWS.flat();
/** More of one role than this in an upper row becomes one tile */
const FOLD_OVER = 4;

/** The tile that stands for the level the page is opened on */
export const HERE = "here";

export const NO_GROUP = "No group";

const SEVERITY: EffectiveDeviceStatus[] = [
  "down", "unreachable", "degraded", "unknown", "prepared", "maintenance", "up",
];

export const isProblem = (d: SwitchDevice) =>
  d.effectiveStatus === "down" || d.effectiveStatus === "degraded" || d.effectiveStatus === "unreachable";

function worst(devices: SwitchDevice[]): EffectiveDeviceStatus {
  const seen = new Set(devices.map((d) => d.effectiveStatus));
  // One switch in maintenance or waiting to be deployed says nothing about the rest of the group
  if (seen.size > 1) {
    seen.delete("maintenance");
    seen.delete("prepared");
  }
  return SEVERITY.find((s) => seen.has(s)) ?? "unknown";
}

const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

function groupBy<K>(devices: SwitchDevice[], key: (d: SwitchDevice) => K): Map<K, SwitchDevice[]> {
  const groups = new Map<K, SwitchDevice[]>();
  for (const d of devices) {
    const k = key(d);
    const list = groups.get(k);
    if (list) list.push(d);
    else groups.set(k, [d]);
  }
  return groups;
}

/** Position in a fixed list; anything not in it goes last. */
const rank = (list: readonly string[], v: string) => (list.indexOf(v) + 1 || list.length + 1);

function deviceTile(d: SwitchDevice): TopologyTile {
  return {
    id: d.id,
    kind: d.role,
    title: d.hostname,
    subtitle: `${ROLE_LABELS[d.role]} · ${d.ip}`,
    status: d.effectiveStatus,
    deviceId: d.id,
    devices: [d],
    uplinks: [],
  };
}

function groupTile(
  id: string,
  title: string,
  devices: SwitchDevice[],
  open: TopologyScope,
  kind: TopologyGlyphKind = "cluster",
): TopologyTile {
  return { id, kind, title, subtitle: "", status: worst(devices), open, devices, uplinks: [] };
}

/** One tile per device, or one per role where there are many. */
function fold(devices: SwitchDevice[]): TopologyTile[] {
  const roles = [...groupBy(devices, (d) => d.role)].sort(([a], [b]) => rank(ROLE_ORDER, a) - rank(ROLE_ORDER, b));
  return roles.flatMap(([role, list]) =>
    list.length > FOLD_OVER
      ? [groupTile(`role:${role}`, ROLE_PLURAL_LABELS[role], list, { role }, role)]
      : list.sort((a, b) => byName(a.hostname, b.hostname)).map(deviceTile),
  );
}

export function inScope(d: SwitchDevice, scope: TopologyScope): boolean {
  return (
    (scope.role === undefined || d.role === scope.role) &&
    (scope.group === undefined || inGroup(d.group, scope.group))
  );
}

/**
 * One level of the network: groups, the groups inside them, then switches.
 * The number of tiles depends on the level, not on how many switches there are.
 */
export function buildTopology(
  all: SwitchDevice[],
  scope: TopologyScope,
  { problemsOnly = false, limit = 60 } = {},
): TopologyPicture {
  const byId = new Map(all.map((d) => [d.id, d]));
  const scoped = all.filter((d) => inScope(d, scope));
  const shown = problemsOnly ? scoped.filter(isProblem) : scoped;

  let tiles: TopologyTile[];
  if (scope.role !== undefined || scope.group !== undefined) {
    // A group shows the groups directly inside it, then its own switches
    let own = shown;
    let inner: TopologyTile[] = [];
    if (scope.group && scope.role === undefined) {
      const level = groupPath(scope.group).length;
      own = shown.filter((d) => d.group === scope.group);
      inner = [...groupBy(shown.filter((d) => d.group !== scope.group), (d) => withParents(d.group!)[level])]
        .sort(([a], [b]) => compareGroups(a, b))
        .map(([group, list]) => groupTile(`group:${group}`, groupPath(group)[level], list, { group }));
    }
    // Access points can be ten times the switches, so a group shows them as one tile
    const aps = scope.role === undefined ? own.filter((d) => d.role === "ap") : [];
    const single = aps.length > 1 ? own.filter((d) => d.role !== "ap") : [...own];
    tiles = single
      .sort(
        (a, b) =>
          rank(SEVERITY, a.effectiveStatus) - rank(SEVERITY, b.effectiveStatus) || byName(a.hostname, b.hostname),
      )
      .map(deviceTile);
    if (aps.length > 1) {
      tiles.unshift(groupTile("role:ap", ROLE_PLURAL_LABELS.ap, aps, { ...scope, role: "ap" }, "ap"));
    }
    tiles.unshift(...inner);
  } else {
    tiles = [...groupBy(shown, (d) => groupPath(d.group ?? "")[0] ?? "")]
      .sort(([a], [b]) => Number(!a) - Number(!b) || compareGroups(a, b))
      .map(([group, list]) => groupTile(`group:${group}`, group || NO_GROUP, list, { group }));
  }

  const tileOf = new Map<string, string>();
  for (const t of tiles) for (const d of t.devices) tileOf.set(d.id, t.id);

  let upper: TopologyTile[][];
  const campus = Object.values(scope).every((v) => v === undefined);
  if (campus) {
    upper = BACKBONE_ROWS.map((roles) => fold(all.filter((d) => roles.includes(d.role))));
  } else {
    // Whatever feeds these tiles from outside, or from another tile
    const parents = new Set<SwitchDevice>();
    for (const d of shown) {
      const p = d.uplinkParentId ? byId.get(d.uplinkParentId) : undefined;
      if (p && tileOf.get(p.id) !== tileOf.get(d.id)) parents.add(p);
    }
    upper = UPPER_ROWS.map((roles) => fold([...parents].filter((d) => roles.includes(d.role))));
    const single = new Set(upper.flat().map((t) => t.deviceId));
    tiles = tiles.filter((t) => !t.deviceId || !single.has(t.deviceId));
  }
  upper = upper.filter((row) => row.length > 0);

  const upperOf = new Map<string, string>();
  for (const t of upper.flat()) for (const d of t.devices) upperOf.set(d.id, t.id);
  const above = new Set(upper.flat());
  for (const t of [...above, ...tiles]) {
    const links = new Set<string>();
    for (const d of t.devices) {
      // Its own tile in an upper row already carries this link
      if (!above.has(t) && upperOf.has(d.id)) continue;
      const up = d.uplinkParentId ? upperOf.get(d.uplinkParentId) : undefined;
      if (up && up !== t.id) links.add(up);
    }
    t.uplinks = [...links];
  }

  // A level that nothing on record feeds still gets a tile of its own to group its contents under
  if (upper.length === 0 && tiles.length > 0 && scope.role === undefined) {
    const here = campus ? "Campus" : (groupPath(scope.group ?? "").pop() ?? NO_GROUP);
    const above = parentGroup(scope.group ?? "");
    upper = [[groupTile(HERE, here, scoped, above ? { group: above } : {})]];
  }
  [...upper, tiles].forEach((row, i, rows) => {
    for (const t of row) if (i > 0 && t.uplinks.length === 0) t.groupedUnder = rows[i - 1][0].id;
  });

  return {
    upper,
    tiles: tiles.slice(0, limit),
    hidden: Math.max(0, tiles.length - limit),
    total: scoped.length,
  };
}

/** One core switch with everything whose way up ends there. Without a core: no uplink on record. */
export interface TopologySection {
  core?: TopologyTile;
  tiles: TopologyTile[];
  /** Switches in it, before the "problems only" filter */
  size: number;
}

/** More cores than this are one tile, as in the plain picture */
const MAX_SECTIONS = 12;

/** The campus when it has several core switches: a section for each. Null when it has not. */
export function buildSections(
  all: SwitchDevice[],
  { problemsOnly = false, limit = 60 } = {},
): { backbone: TopologyTile[][]; sections: TopologySection[]; hidden: number } | null {
  const cores = all.filter((d) => d.role === "core");
  if (cores.length < 2 || cores.length > MAX_SECTIONS) return null;
  const byId = new Map(all.map((d) => [d.id, d]));
  const isAbove = (d: SwitchDevice) => d.role === "router" || d.role === "firewall" || d.role === "load_balancer";

  const backbone = BACKBONE_ROWS.slice(0, 2)
    .map((roles) => fold(all.filter((d) => roles.includes(d.role))))
    .filter((row) => row.length > 0);
  const tileOf = new Map<string, string>(cores.map((d) => [d.id, d.id]));
  for (const t of backbone.flat()) for (const d of t.devices) tileOf.set(d.id, t.id);
  /** First core or backbone device on the way up */
  const topOf = (from: SwitchDevice | undefined): SwitchDevice | undefined => {
    const seen = new Set<string>();
    for (let d = from; d && !seen.has(d.id); d = d.uplinkParentId ? byId.get(d.uplinkParentId) : undefined) {
      if (tileOf.has(d.id)) return d;
      seen.add(d.id);
    }
    return undefined;
  };
  const parentTile = (d: SwitchDevice) => {
    const top = d.uplinkParentId ? topOf(byId.get(d.uplinkParentId)) : undefined;
    const id = top && tileOf.get(top.id);
    return id && id !== tileOf.get(d.id) ? id : undefined;
  };
  for (const t of backbone.flat()) t.uplinks = [...new Set(t.devices.map(parentTile).filter((id) => id !== undefined))];

  const members = groupBy(
    all.filter((d) => !isAbove(d)),
    (d) => {
      const top = topOf(d);
      return top?.role === "core" ? top.id : "";
    },
  );
  let hidden = 0;
  const section = (core?: SwitchDevice): TopologySection => {
    const list = members.get(core?.id ?? "") ?? [];
    const key = core?.id ?? "none";
    const tiles = [...groupBy(problemsOnly ? list.filter(isProblem) : list, (d) => groupPath(d.group ?? "")[0] ?? "")]
      .sort(([a], [b]) => Number(!a) - Number(!b) || compareGroups(a, b))
      .map(([group, devices]) => ({
        ...groupTile(`${key}/${group}`, group || NO_GROUP, devices, { group }),
        uplinks: core ? [core.id] : [],
      }));
    hidden += Math.max(0, tiles.length - limit);
    const uplink = core && parentTile(core);
    return {
      core: core && { ...deviceTile(core), uplinks: uplink ? [uplink] : [] },
      tiles: tiles.slice(0, limit),
      size: list.length,
    };
  };

  // A core comes right after the one it hangs from, the biggest first
  const bySize = [...cores].sort(
    (a, b) => (members.get(b.id)?.length ?? 0) - (members.get(a.id)?.length ?? 0) || byName(a.hostname, b.hostname),
  );
  const sections: TopologySection[] = [];
  const placed = new Set<string>();
  const add = (core: SwitchDevice) => {
    if (placed.has(core.id)) return;
    placed.add(core.id);
    sections.push(section(core));
    for (const other of bySize) if (parentTile(other) === core.id) add(other);
  };
  for (const core of bySize) if (!cores.some((c) => c.id === parentTile(core))) add(core);
  bySize.forEach(add);
  if (members.has("")) sections.push(section());
  return { backbone, sections: problemsOnly ? sections.filter((s) => s.tiles.length > 0) : sections, hidden };
}

/** "40 up · 2 down · 3 not checked" */
export function countLine(devices: SwitchDevice[]): string {
  const words: Array<[EffectiveDeviceStatus, string]> = [
    ["down", "down"],
    ["unreachable", "unreachable"],
    ["degraded", "degraded"],
    ["up", "up"],
    ["maintenance", "in maintenance"],
    ["prepared", "ready to deploy"],
    ["unknown", "not checked"],
  ];
  return words
    .map(([s, word]) => [devices.filter((d) => d.effectiveStatus === s).length, word] as const)
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(" · ");
}

export interface PlacedTile {
  tile: TopologyTile;
  x: number;
  y: number;
  row: number;
}

export const TILE = { height: 72, gap: 14, gutter: 20 };
const TILE_MIN = 196;
const TILE_MAX = 264;

/** Drawn in this order. On a stretch they share, a working line covers a broken one: red is for the broken branch only. */
const TONES = ["group", "unknown", "down", "degraded", "up"] as const;
export type LinkTone = (typeof TONES)[number];

function linkTone(child: TopologyTile): LinkTone {
  if (child.uplinks.length === 0) return "group";
  // One switch down in a building says nothing about the building's own link
  const is = (...s: EffectiveDeviceStatus[]) => child.devices.every((d) => s.includes(d.effectiveStatus));
  if (is("down", "unreachable")) return "down";
  if (is("degraded")) return "degraded";
  return is("unknown", "prepared", "maintenance") ? "unknown" : "up";
}

/** A line through right-angle points with its corners rounded. */
function roundedPath(points: Array<[number, number]>): string {
  const p = points.filter(([x, y], i) => i === 0 || x !== points[i - 1][0] || y !== points[i - 1][1]);
  let d = `M ${p[0][0]} ${p[0][1]}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [x, y] = p[i];
    const toward = ([ax, ay]: [number, number]) => {
      const length = Math.abs(ax - x) + Math.abs(ay - y);
      const r = Math.min(8, length / 2) / length;
      return `${x + (ax - x) * r} ${y + (ay - y) * r}`;
    };
    d += ` L ${toward(p[i - 1])} Q ${x} ${y} ${toward(p[i + 1])}`;
  }
  return `${d} L ${p[p.length - 1].join(" ")}`;
}

function groupLinks(links: Array<{ from: string; d: string }>): Map<string, string> {
  const paths = new Map<string, string>();
  for (const l of links) paths.set(l.from, `${paths.get(l.from) ?? ""} ${l.d}`.trim());
  return paths;
}

interface PlacedLink {
  from: string;
  to: string;
  tone: LinkTone;
  d: string;
}

/** One path per parent and tone: shared stretches move as one line, and few elements animate */
const strokesOf = (links: PlacedLink[]) =>
  TONES.flatMap((tone) =>
    [...groupLinks(links.filter((l) => l.tone === tone))].map(([from, d]) => ({ key: `${tone} ${from}`, tone, d })),
  );

export interface SectionBox {
  key: string;
  title: string;
  note: string;
  y: number;
  height: number;
}

/** The sections under each other, each in a box. Lines between cores run down the right side. */
export function placeSections({ backbone, sections }: NonNullable<ReturnType<typeof buildSections>>, width: number) {
  const head = 40;
  const pad = 18;
  const longest = Math.max(1, ...backbone.map((r) => r.length), ...sections.map((s) => s.tiles.length));
  const placed: PlacedTile[] = [];
  const links: PlacedLink[] = [];
  const boxes: SectionBox[] = [];
  let y = 0;
  let tileWidth = 0;
  const put = (upper: TopologyTile[][], tiles: TopologyTile[]) => {
    const part = placeTiles({ upper, tiles }, width, y, longest);
    const row = Math.max(-1, ...placed.map((p) => p.row)) + 1;
    placed.push(...part.placed.map((p) => ({ ...p, row: p.row + row })));
    links.push(...part.links);
    tileWidth = part.tileWidth;
    y += part.height;
  };
  if (backbone.length) {
    put(backbone, []);
    y += TILE.gutter * 2;
  }
  const names = new Map([...backbone.flat(), ...sections.flatMap((s) => s.core ?? [])].map((t) => [t.id, t.title]));
  for (const s of sections) {
    const start = y;
    y += head;
    put(s.core ? [[s.core]] : [], s.tiles);
    y += pad;
    const linked = s.core?.uplinks[0];
    boxes.push({
      key: s.core?.id ?? "none",
      title: s.core?.title ?? "No uplink known yet",
      note:
        `${s.size} ${s.size === 1 ? "device" : "devices"}` +
        (!s.core ? " · filled in when the switches are read, or set by hand in Devices" : linked ? ` · linked to ${names.get(linked)}` : ""),
      y: start,
      height: y - start,
    });
    y += TILE.gap;
  }

  const at = new Map(placed.map((p) => [p.tile.id, p]));
  const side = width - TILE.gutter / 2;
  for (const { core } of sections) {
    const child = core && at.get(core.id);
    const parent = core && at.get(core.uplinks[0]);
    if (!child || !parent) continue;
    const middle = TILE.height / 2;
    const alone = sections.some((s) => s.core?.id === parent.tile.id);
    const below = parent.y + TILE.height + TILE.gutter;
    // Beside a core there is room; in a row of backbone tiles the line leaves from below
    const start: Array<[number, number]> = alone
      ? [[parent.x + tileWidth, parent.y + middle], [side, parent.y + middle]]
      : [[parent.x + tileWidth / 2, parent.y + TILE.height], [parent.x + tileWidth / 2, below], [side, below]];
    links.push({
      from: parent.tile.id,
      to: child.tile.id,
      tone: linkTone(child.tile),
      d: roundedPath([...start, [side, child.y + middle], [child.x + tileWidth, child.y + middle]]),
    });
  }
  return { placed, links, strokes: strokesOf(links), tileWidth, boxes, height: Math.max(0, y - TILE.gap) };
}


/** Rows that fit the given width, and lines that run between the rows, never over a tile. */
export function placeTiles(
  picture: Pick<TopologyPicture, "upper" | "tiles">,
  width: number,
  top = 0,
  longest = Math.max(1, ...picture.upper.map((r) => r.length), picture.tiles.length),
) {
  const { height, gap, gutter } = TILE;
  // Lines need room between the rows
  const rowGap = picture.upper.length > 0 ? 40 : gap;
  const usable = Math.max(TILE_MIN, width - gutter * 2);
  const fit = Math.max(1, Math.floor((usable + gap) / (TILE_MIN + gap)));
  const wrap = (list: TopologyTile[], n: number) =>
    Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
  const columns = Math.min(fit, longest);
  const tileWidth = Math.min(TILE_MAX, Math.floor((usable - gap * (columns - 1)) / columns));

  const rows = [...picture.upper.flatMap((r) => wrap(r, columns)), ...wrap(picture.tiles, columns)];
  const placed: PlacedTile[] = rows.flatMap((list, row) => {
    const rowWidth = list.length * tileWidth + (list.length - 1) * gap;
    // The last of several rows lines up with the row above it
    const wrapped = row >= rows.length - Math.ceil(picture.tiles.length / columns) && picture.tiles.length > columns;
    const full = columns * tileWidth + (columns - 1) * gap;
    const left = (width - (wrapped ? full : rowWidth)) / 2;
    return list.map((tile, i) => ({ tile, row, x: left + i * (tileWidth + gap), y: top + row * (height + rowGap) }));
  });

  const at = new Map(placed.map((p) => [p.tile.id, p]));
  const links = placed.flatMap((child) =>
    (child.tile.groupedUnder ? [child.tile.groupedUnder] : child.tile.uplinks).flatMap((id) => {
      const parent = at.get(id);
      if (!parent || parent.row >= child.row) return [];
      const px = parent.x + tileWidth / 2;
      const cx = child.x + tileWidth / 2;
      const below = parent.y + height + rowGap / 2;
      const above = child.y - rowGap / 2;
      const side: Array<[number, number]> = below === above ? [] : [[gutter / 2, below], [gutter / 2, above]];
      const d = roundedPath([[px, parent.y + height], [px, below], ...side, [cx, above], [cx, child.y]]);
      return [{ from: id, to: child.tile.id, tone: linkTone(child.tile), d }];
    }),
  );
  return { placed, links, strokes: strokesOf(links), tileWidth, height: Math.max(0, rows.length * (height + rowGap) - rowGap) };
}
