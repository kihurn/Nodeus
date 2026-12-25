import crypto from "node:crypto";
import { groupPath, inGroup, MAX_LEVELS, parentGroup, SEP, type GroupMove } from "../src/shared/switch-groups.js";
import { db } from "./db.js";

/**
 * Groups that people make for themselves. A switch is in one group or none.
 * The name is the whole path, "HQ · Level 2": the group Level 2 inside HQ. Every group above it exists too.
 */
export interface DeviceGroup {
  id: string;
  name: string;
}

export class GroupError extends Error {}

export const listGroups = () =>
  db.prepare(`SELECT id, name FROM device_groups ORDER BY name COLLATE NOCASE`).all() as DeviceGroup[];

function cleanPath(v: unknown): string[] {
  const path = typeof v === "string" ? groupPath(v) : [];
  if (!path.length) throw new GroupError("Give the group a name.");
  if (path.some((p) => p.length > 60)) throw new GroupError("A group name can have 60 characters at most.");
  if (path.length > MAX_LEVELS) throw new GroupError(`Groups can be ${MAX_LEVELS} levels deep at most.`);
  return path;
}

const byName = (name: string) =>
  db.prepare(`SELECT id, name FROM device_groups WHERE name = ? COLLATE NOCASE`).get(name) as DeviceGroup | undefined;

/** Finds the group, or makes it with every group above it. */
function ensure(path: string[]): DeviceGroup | null {
  let group: DeviceGroup | null = null;
  for (const part of path) {
    const name: string = group ? group.name + SEP + part : part;
    let next = byName(name);
    if (!next) {
      next = { id: crypto.randomUUID(), name };
      db.prepare(`INSERT INTO device_groups (id, name) VALUES (?, ?)`).run(next.id, name);
    }
    group = next;
  }
  return group;
}

// Groups made before groups could nest have no group above them yet
db.transaction(() => listGroups().forEach((g) => ensure(groupPath(g.name))))();

/** Moves switches, all or none. A group that does not exist yet is made. Returns how many switches moved. */
export function moveToGroups(input: unknown): number {
  if (!Array.isArray(input) || !input.length) throw new GroupError("Nothing to move.");
  return db.transaction(() => {
    const put = db.prepare(`UPDATE managed_devices SET group_id = ? WHERE id = ?`);
    let moved = 0;
    for (const raw of input) {
      const move = (raw ?? {}) as Partial<GroupMove>;
      if (!Array.isArray(move.deviceIds)) throw new GroupError("Nothing to move.");
      const groupId = move.group === null ? null : ensure(cleanPath(move.group))!.id;
      for (const id of move.deviceIds) moved += put.run(groupId, String(id)).changes;
    }
    return moved;
  })();
}

export function createGroup(rawPath: unknown, deviceIds: unknown): string {
  const name = cleanPath(rawPath).join(SEP);
  if (byName(name)) throw new GroupError(`There is already a group called "${name}".`);
  moveToGroups([{ group: name, deviceIds: deviceIds ?? [] }]);
  return name;
}

/** A new name, a new place in the tree, or both. The groups inside go along. */
export function renameGroup(id: string, rawPath: unknown): string | null {
  const path = cleanPath(rawPath);
  return db.transaction(() => {
    const all = listGroups();
    const group = all.find((g) => g.id === id);
    if (!group) return null;
    const taken = byName(path.join(SEP));
    if (taken && taken.id !== id) throw new GroupError(`There is already a group called "${taken.name}".`);
    const above = path.slice(0, -1);
    if (inGroup(above.join(SEP).toLowerCase(), group.name.toLowerCase())) {
      throw new GroupError("A group cannot go inside itself.");
    }
    const family = all.filter((g) => inGroup(g.name, group.name));
    const deeper = path.length - groupPath(group.name).length;
    if (family.some((g) => groupPath(g.name).length + deeper > MAX_LEVELS)) {
      throw new GroupError(`Groups can be ${MAX_LEVELS} levels deep at most.`);
    }
    const parent = ensure(above);
    const name = (parent ? parent.name + SEP : "") + path[path.length - 1];
    const put = db.prepare(`UPDATE device_groups SET name = ? WHERE id = ?`);
    for (const g of family) put.run(name + g.name.slice(group.name.length), g.id);
    return name;
  })();
}

/** Takes the groups inside along. Their switches move up to the group above, or to no group. */
export function deleteGroup(id: string): string | null {
  return db.transaction(() => {
    const all = listGroups();
    const group = all.find((g) => g.id === id);
    if (!group) return null;
    const above = parentGroup(group.name);
    const parent = above ? byName(above)!.id : null;
    for (const g of all.filter((x) => inGroup(x.name, group.name))) {
      db.prepare(`UPDATE managed_devices SET group_id = ? WHERE group_id = ?`).run(parent, g.id);
      db.prepare(`DELETE FROM device_groups WHERE id = ?`).run(g.id);
    }
    return group.name;
  })();
}
