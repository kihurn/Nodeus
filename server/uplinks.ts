/** Works out what each switch hangs from, out of the neighbours (LLDP) the switches report. */
export interface LinkDevice {
  id: string;
  /** Its name on record, and the one it gives itself */
  names: string[];
  ip: string;
  role: string;
  parent: string | null;
  /** Uplink a person chose: always wins */
  byHand: string | null;
  neighbors: Array<{ name: string; ip: string | null }>;
}

/** These sit above the switches, in this order */
const RANK: Record<string, number> = { router: 0, firewall: 1, load_balancer: 1, core: 2 };

/** "SB-Level_1-Core.example.edu" and "sb-level-1-core" are the same switch */
export const plain = (name: string) => {
  const n = name.trim().toLowerCase();
  return /^[\d.]+$/.test(n) ? n : n.split(".")[0].replace(/[_\s]+/g, "-");
};

/** The uplink of every device. One nobody reports as a neighbour keeps the uplink it has. */
export function planUplinks(devices: LinkDevice[]): Map<string, string | null> {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const byIp = new Map(devices.map((d) => [d.ip, d.id]));
  // A name two switches share ("HUAWEI") says nothing: null
  const byName = new Map<string, string | null>();
  for (const d of devices) {
    for (const name of new Set(d.names.map(plain))) {
      if (name) byName.set(name, byName.has(name) ? null : d.id);
    }
  }

  // Either end is enough: a brand Nodeus cannot read is still seen by its neighbours
  const next = new Map<string, Set<string>>(devices.map((d) => [d.id, new Set<string>()]));
  const join = (a: string, b: string) => {
    if (a === b) return;
    next.get(a)!.add(b);
    next.get(b)!.add(a);
  };
  for (const d of devices) {
    for (const n of d.neighbors) {
      const other = (n.ip && byIp.get(n.ip)) || byName.get(plain(n.name));
      if (other) join(d.id, other);
    }
  }
  const hand = new Map<string, string>();
  for (const d of devices) {
    if (d.byHand && d.byHand !== d.id && byId.has(d.byHand)) {
      hand.set(d.id, d.byHand);
      join(d.id, d.byHand);
    }
  }
  const mayHang = (child: string, parent: string) => !hand.has(child) || hand.get(child) === parent;

  const rank = (id: string) => RANK[byId.get(id)!.role] ?? 9;
  const size = (id: string) => next.get(id)!.size;
  // A top that is one already stays one, else the best connected
  const ordered = devices.map((d) => d.id).sort(
    (a, b) =>
      Number(byId.get(a)!.parent !== null) - Number(byId.get(b)!.parent !== null) ||
      Number(byId.get(b)!.role === "distribution") - Number(byId.get(a)!.role === "distribution") ||
      size(b) - size(a) ||
      byId.get(a)!.names[0].localeCompare(byId.get(b)!.names[0]),
  );
  const cores = ordered.filter((id) => byId.get(id)!.role === "core");

  const depth = new Map<string, number>();
  const spread = (tops: string[]) => {
    const queue = tops.filter((id) => !depth.has(id));
    for (const id of queue) depth.set(id, 0);
    for (const id of queue) {
      for (const child of next.get(id)!) {
        if (depth.has(child) || !mayHang(child, id)) continue;
        depth.set(child, depth.get(id)! + 1);
        queue.push(child);
      }
    }
  };
  spread([...cores, ...ordered.filter((id) => rank(id) < RANK.core)]);
  // Parts of the network no core was seen in
  for (const id of ordered) if (!depth.has(id) && size(id) > 0) spread([id]);

  // Which core hangs from which
  const coreAbove = new Map<string, string>();
  const seen = new Set<string>();
  for (const top of cores) {
    if (seen.has(top)) continue;
    seen.add(top);
    const queue = [top];
    for (const id of queue) {
      for (const other of next.get(id)!) {
        if (rank(other) !== RANK.core || seen.has(other) || !mayHang(other, id)) continue;
        seen.add(other);
        coreAbove.set(other, id);
        queue.push(other);
      }
    }
  }

  const place = new Map(ordered.map((id, i) => [id, i]));
  const above = (d: LinkDevice): string | null => {
    if (hand.has(d.id)) return hand.get(d.id)!;
    if (size(d.id) === 0) return d.parent;
    const near = [...next.get(d.id)!];
    let options: string[];
    if (rank(d.id) < 9) {
      const higher = near.filter((id) => rank(id) < rank(d.id));
      const closest = Math.max(...higher.map(rank));
      options = higher.filter((id) => rank(id) === closest);
      if (!options.length) return coreAbove.get(d.id) ?? null;
    } else {
      options = near.filter((id) => depth.get(id) === depth.get(d.id)! - 1);
    }
    // With two equal uplinks, stay with the one on record
    if (d.parent && options.includes(d.parent)) return d.parent;
    return options.sort((a, b) => place.get(a)! - place.get(b)!)[0] ?? null;
  };

  const result = new Map<string, string | null>();
  const loops = (id: string, parent: string) => {
    for (let p: string | null | undefined = parent; p; p = result.get(p)) if (p === id) return true;
    return false;
  };
  for (const d of [...devices].sort((a, b) => Number(hand.has(b.id)) - Number(hand.has(a.id)))) {
    const parent = above(d);
    result.set(d.id, parent && byId.has(parent) && !loops(d.id, parent) ? parent : null);
  }
  return result;
}
