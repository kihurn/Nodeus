import { importAccessPoints, placeFromList, type Placing } from "./campus-spots.js";
import { db } from "./db.js";
import { getSiteProfile } from "./discovery/db.js";
import { importSwitchList } from "./discovery/switch-list.js";
import { moveToGroups } from "./groups.js";

/**
 * The whole site as one file: switches, access points, groups, and where everything is on the campus map.
 * The setup page and the campus map both read it. It never holds a login.
 */
type Row = Record<string, unknown>;

interface Exported extends Row {
  x: number | null;
  by: string | null;
}

/** Without what is not known, and with the place as one "spot" */
function row({ x, y, spotBuilding, spotFloor, by, ...rest }: Exported): Row {
  const known = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null && v !== ""));
  if (x === null) return known;
  // How it was placed goes along ("best guess, check on site"), a person's address does not
  const from = by && !by.includes("@") ? { from: by } : {};
  return { ...known, spot: { building: spotBuilding, floor: spotFloor, x, y, ...from } };
}

const SPOT = `s.building AS spotBuilding, s.floor AS spotFloor, s.x, s.y,
  (SELECT h.by FROM map_spot_history h WHERE h.spot_id = s.id ORDER BY h.at DESC, h.rowid DESC LIMIT 1) AS by`;

// shortcut: a spot whose device is gone is not in the file, add a list of those once someone needs to carry them over
export function exportSite(): Row {
  const site = getSiteProfile();
  const switches = db
    .prepare(
      `SELECT d.hostname, d.mgmt_ip AS ip, d.model, d.role, d.building, d.floor, g.name AS "group", ${SPOT}
       FROM managed_devices d
       LEFT JOIN device_groups g ON g.id = d.group_id
       LEFT JOIN map_spots s ON s.kind = 'switch' AND s.device_id = d.id
       ORDER BY d.hostname COLLATE NOCASE`,
    )
    .all() as Exported[];
  const aps = db
    .prepare(
      `SELECT a.mac, a.name, a.ip, a.switch_ip AS switchIp, a.building, a.floor, ${SPOT}
       FROM access_points a
       LEFT JOIN map_spots s ON s.kind = 'ap' AND s.device_id = a.id
       ORDER BY a.name COLLATE NOCASE`,
    )
    .all() as Exported[];
  return {
    siteName: site.siteName,
    map: site.mapPack !== "none",
    cidrs: site.declaredCidrs,
    seedIps: site.seedIps,
    switches: switches.map(row),
    aps: aps.map(row),
  };
}

/**
 * Loads such a file, all or nothing. Devices that are not in it stay as they are.
 * overwrite: places and groups become those of the file. Without it, only what has none yet gets one.
 */
export function importSite(body: unknown, by: string, { addSwitches, overwrite }: { addSwitches: boolean; overwrite: boolean }) {
  const { switches, aps } = (body ?? {}) as { switches?: unknown; aps?: unknown };
  const listed = Array.isArray(switches) && switches.length > 0;
  if (!listed && !(Array.isArray(aps) && aps.length)) throw new Error('The file has no "switches" or "aps" list.');
  return db.transaction(() => {
    const none = { added: 0, known: 0, problems: [] as string[], places: [] as Placing[] };
    const sw = listed && addSwitches ? importSwitchList(switches) : none;
    const ap = Array.isArray(aps) && aps.length ? importAccessPoints(aps) : none;

    const problems = [...sw.problems, ...ap.problems];
    const find = db.prepare(`SELECT id, group_id FROM managed_devices WHERE mgmt_ip = ?`);
    const groups = new Map<string, string[]>();
    const places = [...ap.places];
    let missing = 0;
    for (const raw of listed ? (switches as Row[]) : []) {
      const device = find.get(String(raw?.ip ?? "").trim()) as { id: string; group_id: string | null } | undefined;
      if (!device) {
        missing++;
        continue;
      }
      if (raw.spot) places.push({ kind: "switch", deviceId: device.id, name: String(raw.hostname ?? raw.ip), spot: raw.spot });
      if (typeof raw.group === "string" && (overwrite || !device.group_id)) {
        groups.set(raw.group, [...(groups.get(raw.group) ?? []), device.id]);
      }
    }
    if (missing && !addSwitches) problems.push(`${missing} switches are not in Nodeus yet: only an admin can add them.`);
    if (groups.size) moveToGroups([...groups].map(([group, deviceIds]) => ({ group, deviceIds })));
    const map = placeFromList(places, by, overwrite);
    return {
      switches: { added: sw.added, known: sw.known },
      accessPoints: { added: ap.added, known: ap.known },
      placed: map.placed,
      moved: map.moved,
      problems: [...problems, ...map.problems],
    };
  })();
}
