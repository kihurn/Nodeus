import type { TopologyGlyphKind } from "../components/NetworkDeviceIcon";
import type { DeviceRole, EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";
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
}

export interface TopologyPicture {
  /** What the tiles below hang from, top row first */
  upper: TopologyTile[][];
  tiles: TopologyTile[];
  /** Tiles left out because of the limit */
  hidden: number;
  /** Devices in view, before the "problems only" filter */
  total: number;
  hasUplinks: boolean;
}

const BACKBONE_ROWS: DeviceRole[][] = [["router"], ["firewall", "load_balancer"], ["core", "wlc"]];
const UPPER_ROWS: DeviceRole[][] = [...BACKBONE_ROWS, ["distribution"], ["access"], ["ap"]];
const ROLE_ORDER = UPPER_ROWS.flat();
/** More of one role than this in an upper row becomes one tile */
const FOLD_OVER = 4;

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
    (scope.role === undefined || d.role === scope.role)
  );
}

/**
 * One level of the network: buildings, then floors, then switches.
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
  if (scope.role !== undefined || scope.floor !== undefined) {
    // Access points can be ten times the switches, so a floor shows them as one tile
    const aps = scope.role === undefined ? shown.filter((d) => d.role === "ap") : [];
    const single = aps.length > 1 ? shown.filter((d) => d.role !== "ap") : shown;
    tiles = single
      .sort(
        (a, b) =>
          rank(SEVERITY, a.effectiveStatus) - rank(SEVERITY, b.effectiveStatus) || byName(a.hostname, b.hostname),
      )
      .map(deviceTile);
    if (aps.length > 1) {
      tiles.unshift(groupTile("role:ap", ROLE_PLURAL_LABELS.ap, aps, { ...scope, role: "ap" }, "ap"));
    }
  } else if (scope.building !== undefined) {
    tiles = [...groupBy(shown, (d) => d.location.floor as string)]
      .sort(([a], [b]) => rank(FLOOR_VALUES, a) - rank(FLOOR_VALUES, b) || byName(a, b))
      .map(([floor, list]) => groupTile(`floor:${floor}`, floorLabel(floor), list, { ...scope, floor }));
  } else {
    const known = Object.keys(BUILDING_DIRECTORY);
    tiles = [...groupBy(shown, (d) => d.location.buildingCode as string)]
      .sort(([a, x], [b, y]) => rank(known, a) - rank(known, b) || byName(x[0].location.building, y[0].location.building))
      .map(([code, list]) => groupTile(`building:${code}`, list[0].location.building, list, { building: code }));
  }

  const tileOf = new Map<string, string>();
  for (const t of tiles) for (const d of t.devices) tileOf.set(d.id, t.id);

  let upper: TopologyTile[][];
  const campus = scope.building === undefined && scope.role === undefined && scope.floor === undefined;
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

  return {
    upper,
    tiles: tiles.slice(0, limit),
    hidden: Math.max(0, tiles.length - limit),
    total: scoped.length,
    hasUplinks: scoped.some((d) => d.uplinkParentId && byId.has(d.uplinkParentId)),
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

/** Rows that fit the given width, and right-angle lines that run between the rows, never over a tile. */
export function placeTiles(picture: TopologyPicture, width: number) {
  const { height, gap, gutter } = TILE;
  // Lines need room between the rows
  const rowGap = [...picture.upper.flat(), ...picture.tiles].some((t) => t.uplinks.length > 0) ? 40 : gap;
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
    child.tile.uplinks.flatMap((id) => {
      const parent = at.get(id);
      if (!parent || parent.row >= child.row) return [];
      const px = parent.x + tileWidth / 2;
      const cx = child.x + tileWidth / 2;
      const below = parent.y + height + rowGap / 2;
      const above = child.y - rowGap / 2;
      const side = below === above ? "" : `H ${gutter / 2} V ${above} `;
      return [{ from: id, to: child.tile.id, d: `M ${px} ${parent.y + height} V ${below} ${side}H ${cx} V ${child.y}` }];
    }),
  );
  return { placed, links, tileWidth, height: Math.max(0, rows.length * (height + rowGap) - rowGap) };
}
