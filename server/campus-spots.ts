import crypto from "node:crypto";
import { nextStatus } from "./collector.js";
import { db } from "./db.js";
import { validateSeedIp } from "./discovery/cidr-guard.js";

/**
 * Where switches and access points are on the campus map.
 * A spot (the hole in the ceiling, the place in the rack) stays; the device in it can be swapped for another.
 * Access points have their own table: they are pinged, but no switch login is ever tried on them.
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS access_points (
    id TEXT PRIMARY KEY,
    mac TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    ip TEXT,
    switch_ip TEXT,
    building TEXT,
    floor TEXT,
    status TEXT NOT NULL DEFAULT 'unknown',
    fails INTEGER NOT NULL DEFAULT 0,
    watched INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS map_spots (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('switch', 'ap')),
    building TEXT NOT NULL,
    floor TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    label TEXT NOT NULL,
    device_id TEXT UNIQUE
  );
  CREATE TABLE IF NOT EXISTS map_spot_history (
    spot_id TEXT NOT NULL,
    at TEXT NOT NULL,
    by TEXT NOT NULL,
    change TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_map_spot_history ON map_spot_history (spot_id, at);
`);

export class SpotError extends Error {}

type Kind = "switch" | "ap";
interface Spot {
  id: string;
  kind: Kind;
  building: string;
  floor: string;
  x: number;
  y: number;
  label: string;
  device_id: string | null;
}
interface AccessPoint {
  id: string;
  mac: string;
  name: string;
  ip: string | null;
  switch_ip: string | null;
  building: string | null;
  floor: string | null;
  status: string;
  watched: number;
}

const text = (v: unknown, max: number) =>
  (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "") || null;

function macOf(v: unknown): string | null {
  const hex = String(v ?? "").toLowerCase().replace(/[^0-9a-z]/g, "");
  return /^[0-9a-f]{12}$/.test(hex) ? hex.match(/../g)!.join(":") : null;
}

function ipOf(v: unknown): string | null {
  const ip = validateSeedIp(text(v, 64) ?? "");
  return ip.ok ? ip.ip : null;
}

/** "L3" and "Level 3" are floor 3; "LG" stays LG */
const floorOf = (v: unknown) => text(v, 16)?.toUpperCase().replace(/^(LEVEL\s*|L(?=\d))/, "") || null;

/**
 * Adds the access points on a list. One that is known by its MAC gets the newer name, address and switch.
 * The places on the list are handed back, for placeFromList.
 */
export function importAccessPoints(list: unknown): { added: number; known: number; problems: string[]; places: Placing[] } {
  if (!Array.isArray(list) || !list.length) throw new Error('The file has no "aps" list.');
  const result = { added: 0, known: 0, problems: [] as string[], places: [] as Placing[] };
  const known = db.prepare(`SELECT 1 FROM access_points WHERE mac = ?`);
  const idOf = db.prepare(`SELECT id FROM access_points WHERE mac = ?`).pluck();
  const put = db.prepare(
    `INSERT INTO access_points (id, mac, name, ip, switch_ip, building, floor)
     VALUES (@id, @mac, @name, @ip, @switch_ip, @building, @floor)
     ON CONFLICT (mac) DO UPDATE SET name = excluded.name, ip = COALESCE(excluded.ip, ip),
       switch_ip = COALESCE(excluded.switch_ip, switch_ip), building = COALESCE(excluded.building, building),
       floor = COALESCE(excluded.floor, floor)`,
  );
  db.transaction(() => {
    list.forEach((raw: unknown, i) => {
      const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const mac = macOf(r.mac);
      if (!mac) return void result.problems.push(`Access point ${i + 1}: no valid MAC address.`);
      result[known.get(mac) ? "known" : "added"]++;
      put.run({
        id: `ap-${crypto.randomUUID()}`,
        mac,
        name: text(r.name, 128) ?? mac,
        ip: ipOf(r.ip),
        switch_ip: ipOf(r.switchIp),
        building: text(r.building, 48),
        floor: floorOf(r.floor),
      });
      if (r.spot) result.places.push({ kind: "ap", deviceId: idOf.get(mac) as string, name: text(r.name, 128) ?? mac, spot: r.spot });
    });
  })();
  return result;
}

export interface Placing {
  kind: Kind;
  deviceId: string;
  name: string;
  /** From a file: { building, floor, x, y, from? } */
  spot: unknown;
}

/** Puts devices where a list says. One that is on the map already stays where it is, or moves there with `move`. */
export function placeFromList(list: Placing[], by: string, move: boolean): { placed: number; moved: number; problems: string[] } {
  const result = { placed: 0, moved: 0, problems: [] as string[] };
  const spotOf = db.prepare(`SELECT * FROM map_spots WHERE device_id = ?`);
  const taken = db.prepare(`SELECT 1 FROM map_spots WHERE kind = @kind AND building = @building AND floor = @floor AND x = @x AND y = @y`);
  const put = db.prepare(`UPDATE map_spots SET building = @building, floor = @floor, x = @x, y = @y WHERE id = @id`);
  db.transaction(() => {
    const fresh: Array<{ name: string; from: string; body: { kind: Kind; deviceId: string; building: string; floor: string; x: number; y: number } }> = [];
    for (const { kind, deviceId, name, spot } of list) {
      const s = (typeof spot === "object" ? spot : {}) as Record<string, unknown>;
      const [building, floor, from] = [text(s.building, 48), text(s.floor, 16), text(s.from, 80) ?? by];
      const at = { x: Number(s.x), y: Number(s.y) };
      try {
        position(s);
        if (!building || !floor) throw new SpotError("no building or floor.");
      } catch (err) {
        result.problems.push(`${name}: ${(err as Error).message}`);
        continue;
      }
      const now = spotOf.get(deviceId) as Spot | undefined;
      if (!now) fresh.push({ name, from, body: { kind, deviceId, building, floor, ...at } });
      else if (move && (now.building !== building || now.floor !== floor || now.x !== at.x || now.y !== at.y)) {
        put.run({ id: now.id, building, floor, ...at });
        note(now.id, from, "Spot moved by an imported list");
        result.moved++;
      }
    }
    // After the moves: a place can have just come free
    for (const { name, from, body } of fresh) {
      if (taken.get(body)) result.problems.push(`${name}: something else is in its place on the map.`);
      else {
        addSpot(body, from);
        result.placed++;
      }
    }
  })();
  return result;
}

export function listCampusSpots() {
  return {
    // A device that was retired leaves its spot empty
    spots: db
      .prepare(
        `SELECT s.id, s.kind, s.building, s.floor, s.x, s.y, s.label, COALESCE(a.id, d.id) AS deviceId
         FROM map_spots s
         LEFT JOIN access_points a ON s.kind = 'ap' AND a.id = s.device_id
         LEFT JOIN managed_devices d ON s.kind = 'switch' AND d.id = s.device_id`,
      )
      .all(),
    aps: db
      .prepare(
        `SELECT a.id, a.mac, a.name, a.ip, a.building, a.floor, d.hostname AS switchName,
           CASE WHEN d.status = 'down' THEN 'unreachable' ELSE a.status END AS status
         FROM access_points a
         LEFT JOIN managed_devices d ON d.id = (SELECT id FROM managed_devices WHERE mgmt_ip = a.switch_ip LIMIT 1)
         ORDER BY a.name COLLATE NOCASE`,
      )
      .all(),
  };
}

export const spotHistory = (id: string) =>
  db.prepare(`SELECT at, by, change FROM map_spot_history WHERE spot_id = ? ORDER BY at DESC, rowid DESC`).all(id) as Array<{
    at: string;
    by: string;
    change: string;
  }>;

const note = (spotId: string, by: string, change: string) =>
  db.prepare(`INSERT INTO map_spot_history VALUES (?, ?, ?, ?)`).run(spotId, new Date().toISOString(), by, change);

const accessPoint = (id: string | null) =>
  db.prepare(`SELECT * FROM access_points WHERE id = ?`).get(id) as AccessPoint | undefined;

/** The device's name for the record: the device itself may be gone later */
function nameOf(kind: Kind, id: string): string {
  const ap = kind === "ap" ? accessPoint(id) : undefined;
  if (ap) return `${ap.name} (${ap.mac})`;
  const d = kind === "switch" && (db.prepare(`SELECT hostname FROM managed_devices WHERE id = ?`).pluck().get(id) as string | undefined);
  if (d) return d;
  throw new SpotError(kind === "ap" ? "That access point is not in Nodeus." : "That switch is not in Nodeus.");
}

function mustBeFree(deviceId: string): void {
  const at = db.prepare(`SELECT building, floor FROM map_spots WHERE device_id = ?`).get(deviceId) as Spot | undefined;
  if (at) throw new SpotError(`It is already on the map: ${at.building.toUpperCase()}, floor ${at.floor}.`);
}

function position(v: Record<string, unknown>): { x: number; y: number } {
  const { x, y } = v;
  if (typeof x !== "number" || typeof y !== "number" || !(Math.abs(x) < 1e5 && Math.abs(y) < 1e5)) {
    throw new SpotError("That is not a place on the map.");
  }
  return { x, y };
}

const findSpot = (id: string) => db.prepare(`SELECT * FROM map_spots WHERE id = ?`).get(id) as Spot | undefined;

export function addSpot(body: Record<string, unknown>, by: string): string {
  const { x, y } = position(body);
  const [building, floor, deviceId] = [text(body.building, 48), text(body.floor, 16), text(body.deviceId, 80)];
  const kind = body.kind === "ap" ? "ap" : "switch";
  if (!building || !floor || !deviceId) throw new SpotError("Choose a floor and a device first.");
  return db.transaction(() => {
    const name = nameOf(kind, deviceId);
    mustBeFree(deviceId);
    const id = `spot-${crypto.randomUUID()}`;
    const label = kind === "ap" ? accessPoint(deviceId)!.name : name;
    db.prepare(`INSERT INTO map_spots VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, kind, building, floor, x, y, label, deviceId);
    note(id, by, `${name} placed`);
    return name;
  })();
}

export function moveSpot(id: string, body: Record<string, unknown>, by: string): string | null {
  const { x, y } = position(body);
  const spot = findSpot(id);
  if (!spot) return null;
  db.prepare(`UPDATE map_spots SET x = ?, y = ? WHERE id = ?`).run(x, y, id);
  note(id, by, "Spot moved");
  return spot.label;
}

export function removeSpot(id: string): string | null {
  const spot = findSpot(id);
  if (!spot) return null;
  db.prepare(`DELETE FROM map_spots WHERE id = ?`).run(id);
  db.prepare(`DELETE FROM map_spot_history WHERE spot_id = ?`).run(id);
  return spot.label;
}

/** Puts another device in a spot. An access point that is not on the list yet is added by its MAC. */
export function fillSpot(id: string, body: Record<string, unknown>, by: string): string | null {
  const spot = findSpot(id);
  if (!spot) return null;
  return db.transaction(() => {
    const old = spot.kind === "ap" ? accessPoint(spot.device_id) : undefined;
    let deviceId = text(body.deviceId, 80);
    if (!deviceId && spot.kind === "ap") {
      const mac = macOf(body.mac);
      if (!mac) throw new SpotError("Give the MAC address of the new access point: 12 letters and digits, on its label.");
      const ip = ipOf(body.ip);
      if (text(body.ip, 64) && !ip) throw new SpotError("That is not a private IP address.");
      deviceId = (db.prepare(`SELECT id FROM access_points WHERE mac = ?`).pluck().get(mac) as string) ?? `ap-${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO access_points (id, mac, name, ip) VALUES (?, ?, ?, ?)
         ON CONFLICT (mac) DO UPDATE SET ip = COALESCE(excluded.ip, ip)`,
      ).run(deviceId, mac, text(body.name, 128) ?? spot.label, ip);
    }
    if (!deviceId) throw new SpotError("Choose the new device.");
    const name = nameOf(spot.kind, deviceId);
    mustBeFree(deviceId);
    let was = "";
    try {
      if (spot.device_id) was = nameOf(spot.kind, spot.device_id);
    } catch {
      // Retired since: nothing to name
    }
    db.prepare(`UPDATE map_spots SET device_id = ? WHERE id = ?`).run(deviceId, id);
    if (old) {
      // The new one hangs on the same cable
      db.prepare(
        `UPDATE access_points SET building = ?, floor = ?, switch_ip = ?, watched = ?, status = 'unknown', fails = 0 WHERE id = ?`,
      ).run(old.building, old.floor, old.switch_ip, old.watched, deviceId);
      if (body.keepOld === true) {
        // A spare hangs nowhere
        db.prepare(`UPDATE access_points SET building = NULL, floor = NULL, switch_ip = NULL, watched = 0, status = 'unknown', fails = 0 WHERE id = ?`).run(old.id);
      } else db.prepare(`DELETE FROM access_points WHERE id = ?`).run(old.id);
    }
    if (!old && spot.kind === "ap") {
      db.prepare(`UPDATE access_points SET building = ?, floor = ? WHERE id = ?`).run(spot.building, spot.floor, deviceId);
    }
    note(id, by, was ? `${was} replaced by ${name}` : `${name} placed`);
    return `${spot.label}: ${name}`;
  })();
}

export const accessPointIps = () =>
  new Set(db.prepare(`SELECT ip FROM access_points WHERE ip IS NOT NULL`).pluck().all() as string[]);

/** Access points that answered a scan are pinged from then on, like imported switches. */
export function watchAccessPoints(aliveIps: string[]): void {
  const watch = db.prepare(`UPDATE access_points SET watched = 1 WHERE ip = ?`);
  db.transaction(() => aliveIps.forEach((ip) => watch.run(ip)))();
}

export const watchedAccessPointIps = () =>
  db.prepare(`SELECT DISTINCT ip FROM access_points WHERE watched = 1 AND ip IS NOT NULL`).pluck().all() as string[];

export function recordAccessPointPings(results: Array<{ ip: string; ms: number | null }>): void {
  const rows = db.prepare(`SELECT id, status, fails FROM access_points WHERE watched = 1 AND ip = ?`);
  const put = db.prepare(`UPDATE access_points SET status = ?, fails = ? WHERE id = ?`);
  db.transaction(() => {
    for (const r of results) {
      for (const ap of rows.all(r.ip) as Array<{ id: string; status: string; fails: number }>) {
        const next = nextStatus(ap.status, ap.fails, r.ms);
        put.run(next.status, next.fails, ap.id);
      }
    }
  })();
}
