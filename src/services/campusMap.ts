import type { SwitchDevice } from "../types/nodeus";
import { buildingCodeOf } from "./liveDataAdapter";

export type SpotKind = "switch" | "ap";

export interface MapSpot {
  id: string;
  kind: SpotKind;
  building: string;
  floor: string;
  x: number;
  y: number;
  label: string;
  /** Null: the device that was here is gone */
  deviceId: string | null;
}

export interface AccessPoint {
  id: string;
  mac: string;
  name: string;
  ip: string | null;
  building: string | null;
  floor: string | null;
  switchName: string | null;
  status: string;
}

export interface CampusSpots {
  spots: MapSpot[];
  aps: AccessPoint[];
}

export const NO_SPOTS: CampusSpots = { spots: [], aps: [] };

/** One device as the 3D viewer wants it. x and y only once it is placed. */
interface Mark {
  id?: string;
  name: string;
  status: string;
  spot?: string;
  x?: number;
  y?: number;
}
type ByFloor = Record<string, Record<string, Mark[]>>;

/** Buildings the 3D campus viewer has. */
const MAP_BUILDINGS = new Set<string>(["nub", "nb", "sb", "eb", "gc", "fet", "square"]);

const natural = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "en", { numeric: true });

/**
 * What the viewer shows on each floor, and the switches it has no floor for.
 * The spot of a placed device counts; for the others the floor on record does.
 */
export function campusFeed(devices: SwitchDevice[], { spots, aps }: CampusSpots) {
  const spotOf = new Map(spots.flatMap((s) => (s.deviceId ? [[s.deviceId, s] as const] : [])));
  const missing: string[] = [];
  const add = (to: ByFloor, building: string, floor: string, mark: Mark) =>
    ((to[building] ??= {})[floor] ??= []).push(mark);
  const collect = (list: Array<{ id: string; name: string; status: string; building: string; floor: string }>, kind: SpotKind) => {
    const to: ByFloor = {};
    for (const { id, name, status, building, floor } of list) {
      const s = spotOf.get(id);
      if (s) add(to, s.building, s.floor, { id, name, status, spot: s.id, x: s.x, y: s.y });
      else if (MAP_BUILDINGS.has(building) && floor) add(to, building, floor, { id, name, status });
      else if (kind === "switch") missing.push(name);
    }
    for (const s of spots) {
      if (s.kind === kind && !s.deviceId) add(to, s.building, s.floor, { name: s.label, status: "empty", spot: s.id, x: s.x, y: s.y });
    }
    return to;
  };
  return {
    buildings: collect(
      devices.map((d) => ({
        id: d.id, name: d.hostname, status: d.effectiveStatus, building: d.location.buildingCode, floor: d.location.floor,
      })),
      "switch",
    ),
    aps: collect(aps.map((a) => ({ ...a, building: buildingCodeOf(a.building), floor: a.floor ?? "" })), "ap"),
    missing,
  };
}

export interface Unplaced {
  id: string;
  name: string;
  detail: string;
  here: boolean;
}

/** Devices that are not on the map yet: the ones recorded on this floor, and all the others. */
export function unplaced(
  kind: SpotKind,
  devices: SwitchDevice[],
  { spots, aps }: CampusSpots,
  building: string,
  floor: string,
): Unplaced[] {
  const placed = new Set(spots.map((s) => s.deviceId));
  const list =
    kind === "ap"
      ? aps.map((a) => ({ id: a.id, name: a.name, detail: a.mac, here: buildingCodeOf(a.building) === building && a.floor === floor }))
      : devices.map((d) => ({
          id: d.id, name: d.hostname, detail: d.ip, here: d.location.buildingCode === building && d.location.floor === floor,
        }));
  return list.filter((d) => !placed.has(d.id)).sort(natural);
}
