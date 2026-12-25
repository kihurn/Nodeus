import crypto from "node:crypto";
import type { GroupMove } from "../src/shared/switch-groups.js";
import { db } from "./db.js";

/** Groups that people make for themselves. A switch is in one group or none. */
export interface DeviceGroup {
  id: string;
  name: string;
}

export class GroupError extends Error {}

export const listGroups = () =>
  db.prepare(`SELECT id, name FROM device_groups ORDER BY name COLLATE NOCASE`).all() as DeviceGroup[];

function cleanName(v: unknown): string {
  const name = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!name) throw new GroupError("Give the group a name.");
  if (name.length > 60) throw new GroupError("A group name can have 60 characters at most.");
  return name;
}

const byName = (name: string) =>
  db.prepare(`SELECT id, name FROM device_groups WHERE name = ? COLLATE NOCASE`).get(name) as DeviceGroup | undefined;

/** Moves switches, all or none. A group that does not exist yet is made. Returns how many switches moved. */
export function moveToGroups(input: unknown): number {
  if (!Array.isArray(input) || !input.length) throw new GroupError("Nothing to move.");
  return db.transaction(() => {
    const put = db.prepare(`UPDATE managed_devices SET group_id = ? WHERE id = ?`);
    let moved = 0;
    for (const raw of input) {
      const move = (raw ?? {}) as Partial<GroupMove>;
      if (!Array.isArray(move.deviceIds)) throw new GroupError("Nothing to move.");
      let groupId: string | null = null;
      if (move.group !== null) {
        const name = cleanName(move.group);
        groupId = byName(name)?.id ?? crypto.randomUUID();
        db.prepare(`INSERT OR IGNORE INTO device_groups (id, name) VALUES (?, ?)`).run(groupId, name);
      }
      for (const id of move.deviceIds) moved += put.run(groupId, String(id)).changes;
    }
    return moved;
  })();
}

export function createGroup(rawName: unknown, deviceIds: unknown): string {
  const name = cleanName(rawName);
  if (byName(name)) throw new GroupError(`There is already a group called "${name}".`);
  moveToGroups([{ group: name, deviceIds: deviceIds ?? [] }]);
  return name;
}

export function renameGroup(id: string, rawName: unknown): string | null {
  const name = cleanName(rawName);
  const taken = byName(name);
  if (taken && taken.id !== id) throw new GroupError(`There is already a group called "${taken.name}".`);
  return db.prepare(`UPDATE device_groups SET name = ? WHERE id = ?`).run(name, id).changes ? name : null;
}

/** The switches stay, without a group. */
export function deleteGroup(id: string): string | null {
  return db.transaction(() => {
    const group = listGroups().find((g) => g.id === id);
    if (!group) return null;
    db.prepare(`UPDATE managed_devices SET group_id = NULL WHERE group_id = ?`).run(id);
    db.prepare(`DELETE FROM device_groups WHERE id = ?`).run(id);
    return group.name;
  })();
}
