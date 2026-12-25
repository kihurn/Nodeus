import type { TopologyGlyphKind } from "../components/NetworkDeviceIcon";
import type { DeviceRole, EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";
import { compareGroups, groupPath, inGroup, parentGroup, withParents } from "../shared/switch-groups";
import {
  BUILDING_DIRECTORY,
  FLOOR_VALUES,
  floorLabel,
  ROLE_LABELS,
  ROLE_PLURAL_LABELS,
} from "../utils/hostnameParser";

/** What the page is opened on. Empty is the whole campus. floor "" means "no floor on record". */
export interface TopologyScope {
  building?: string;
  floor?: string;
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

/** The tile that stands for the place the page is opened on */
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
    (scope.building === undefined || d.location.buildingCode === scope.building) &&
    (scope.floor === undefined || (d.location.floor as string) === scope.floor) &&
    (scope.role === undefined || d.role === scope.role) &&
    (scope.group === undefined || inGroup(d.group, scope.group))
  );
}

/**
 * One level of the network: buildings, then floors, then switches. Or groups, the groups inside them, then switches.
 * The number of tiles depends on the level, not on how many switches there are.
 */
export function buildTopology(
  all: SwitchDevice[],
  scope: TopologyScope,
  { problemsOnly = false, limit = 60, byGroup = false } = {},
): TopologyPicture {
  const byId = new Map(all.map((d) => [d.id, d]));
  const scoped = all.filter((d) => inScope(d, scope));
  const shown = problemsOnly ? scoped.filter(isProblem) : scoped;

  let tiles: TopologyTile[];
  if (scope.role !== undefined || scope.floor !== undefined || scope.group !== undefined) {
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
    // Access points can be ten times the switches, so a floor shows them as one tile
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
  } else if (scope.building !== undefined) {
    tiles = [...groupBy(shown, (d) => d.location.floor as string)]
      .sort(([a], [b]) => rank(FLOOR_VALUES, a) - rank(FLOOR_VALUES, b) || byName(a, b))
      .map(([floor, list]) => groupTile(`floor:${floor}`, floorLabel(floor), list, { ...scope, floor }));
  } else if (byGroup) {
    tiles = [...groupBy(shown, (d) => groupPath(d.group ?? "")[0] ?? "")]
      .sort(([a], [b]) => Number(!a) - Number(!b) || compareGroups(a, b))
      .map(([group, list]) => groupTile(`group:${group}`, group || NO_GROUP, list, { group }));
  } else {
    const known = Object.keys(BUILDING_DIRECTORY);
    tiles = [...groupBy(shown, (d) => d.location.buildingCode as string)]
      .sort(([a, x], [b, y]) => rank(known, a) - rank(known, b) || byName(x[0].location.building, y[0].location.building))
      .map(([code, list]) => groupTile(`building:${code}`, list[0].location.building, list, { building: code }));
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

  // A place that nothing on record feeds still gets a tile of its own to group its contents under
  if (upper.length === 0 && tiles.length > 0 && scope.role === undefined) {
    const here =
      scope.group !== undefined
        ? (groupPath(scope.group).pop() ?? NO_GROUP)
        : scope.floor !== undefined
          ? floorLabel(scope.floor)
          : scoped[0].location.building;
    const above = parentGroup(scope.group ?? "");
    const back = scope.floor !== undefined ? { building: scope.building } : above ? { group: above } : {};
    upper = [[groupTile(HERE, campus ? "Campus" : here, scoped, back)]];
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

/** Rows that fit the given width, and lines that run between the rows, never over a tile. */
export function placeTiles(picture: TopologyPicture, width: number) {
  const { height, gap, gutter } = TILE;
  // Lines need room between the rows
  const rowGap = picture.upper.length > 0 ? 40 : gap;
  const usable = Math.max(TILE_MIN, width - gutter * 2);
  const fit = Math.max(1, Math.floor((usable + gap) / (TILE_MIN + gap)));
  const wrap = (list: TopologyTile[], n: number) =>
    Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
  const longest = Math.max(1, ...picture.upper.map((r) => r.length), picture.tiles.length);
  const columns = Math.min(fit, longest);
  const tileWidth = Math.min(TILE_MAX, Math.floor((usable - gap * (columns - 1)) / columns));

  const rows = [...picture.upper.flatMap((r) => wrap(r, columns)), ...wrap(picture.tiles, columns)];
  const placed: PlacedTile[] = rows.flatMap((list, row) => {
    const rowWidth = list.length * tileWidth + (list.length - 1) * gap;
    // The last of several rows lines up with the row above it
    const wrapped = row >= rows.length - Math.ceil(picture.tiles.length / columns) && picture.tiles.length > columns;
    const full = columns * tileWidth + (columns - 1) * gap;
    const left = (width - (wrapped ? full : rowWidth)) / 2;
    return list.map((tile, i) => ({ tile, row, x: left + i * (tileWidth + gap), y: row * (height + rowGap) }));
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
  // One path per parent and tone: shared stretches move as one line, and few elements animate
  const strokes = TONES.flatMap((tone) =>
    [...groupLinks(links.filter((l) => l.tone === tone))].map(([from, d]) => ({ key: `${tone} ${from}`, tone, d })),
  );
  return { placed, links, strokes, tileWidth, height: Math.max(0, rows.length * (height + rowGap) - rowGap) };
}
