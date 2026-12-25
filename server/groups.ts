import crypto from "node:crypto";
import { groupPath, inGroup, MAX_LEVELS, parentGroup, SEP, withParents, type GroupMove } from "../src/shared/switch-groups.js";
import { db } from "./db.js";
import "./discovery/db.js"; // makes the tables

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

const groupNameOf = db.prepare(
  `SELECT g.name FROM managed_devices d JOIN device_groups g ON g.id = d.group_id WHERE d.id = ?`,
).pluck();

/**
 * Runs a change that takes switches out of their groups, then deletes the groups it left empty,
 * also the ones above. A new group nobody has used yet stays.
 */
export function leavingGroups<T>(deviceIds: string[], change: () => T, alsoCheck: string[] = []): T {
  return db.transaction(() => {
    const left = new Set(alsoCheck);
    for (const id of deviceIds) {
      const name = groupNameOf.get(id) as string | undefined;
      if (name) left.add(name);
    }
    const result = change();
    // Longest path first: a group can only go after the ones inside it
    const check = [...new Set([...left].filter(Boolean).flatMap(withParents))].sort(
      (a, b) => groupPath(b).length - groupPath(a).length,
    );
    for (const name of check) {
      const group = byName(name);
      if (!group || listGroups().some((g) => parentGroup(g.name) === group.name)) continue;
      db.prepare(
        `DELETE FROM device_groups WHERE id = ? AND NOT EXISTS (SELECT 1 FROM managed_devices WHERE group_id = ?)`,
      ).run(group.id, group.id);
    }
    return result;
  })();
}

/** Moves switches, all or none. A group that does not exist yet is made. Returns how many switches moved. */
export function moveToGroups(input: unknown): number {
  if (!Array.isArray(input) || !input.length) throw new GroupError("Nothing to move.");
  const ids = input.flatMap((m) => (Array.isArray(m?.deviceIds) ? m.deviceIds.map(String) : []));
  return leavingGroups(ids, () => {
    const put = db.prepare(`UPDATE managed_devices SET group_id = ? WHERE id = ?`);
    let moved = 0;
    for (const raw of input) {
      const move = (raw ?? {}) as Partial<GroupMove>;
      if (!Array.isArray(move.deviceIds)) throw new GroupError("Nothing to move.");
      const groupId = move.group === null ? null : ensure(cleanPath(move.group))!.id;
      for (const id of move.deviceIds) moved += put.run(groupId, String(id)).changes;
    }
    return moved;
  });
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
  const all = listGroups();
  const group = all.find((g) => g.id === id);
  if (!group) return null;
  return leavingGroups([], () => {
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
  }, [parentGroup(group.name)]);
}

/** Takes the groups inside along. Their switches move up to the group above, or to no group. */
export function deleteGroup(id: string): string | null {
  const all = listGroups();
  const group = all.find((g) => g.id === id);
  if (!group) return null;
  const above = parentGroup(group.name);
  return leavingGroups([], () => {
    const parent = above ? byName(above)!.id : null;
    for (const g of all.filter((x) => inGroup(x.name, group.name))) {
      db.prepare(`UPDATE managed_devices SET group_id = ? WHERE group_id = ?`).run(parent, g.id);
      db.prepare(`DELETE FROM device_groups WHERE id = ?`).run(g.id);
    }
    return group.name;
  }, [above]);
}
