import type { Request, Response, Router } from "express";
import type { NodeusRole } from "../src/shared/auth-roles.js";
import { db } from "./db.js";
import { ipv4ToUint32, isIpInCidr, parseIpv4Cidr, uint32ToIpv4, validateSeedIp } from "./discovery/cidr-guard.js";
import { getSiteProfile } from "./discovery/db.js";
import type { DeviceRouteDeps } from "./device-routes.js";
import { recordAuditEvent } from "./security-audit.js";
import "./campus-spots.js";

/**
 * Which management addresses are taken, and by what. Nodeus only knows its own devices, so an address
 * nobody has on record can still be in use: a ping of the range finds those that answer.
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS ip_reservations (ip TEXT PRIMARY KEY, label TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ip_checks (ip TEXT PRIMARY KEY, at TEXT NOT NULL, answered INTEGER NOT NULL);
`);

export class AddressError extends Error {}

/** "quiet" did not answer the last ping. An address that is not listed at all was never checked. */
export type AddressState = "switch" | "ap" | "found" | "reserved" | "answered" | "quiet";
export interface AddressEntry {
  ip: string;
  state: AddressState;
  name?: string;
  id?: string;
  by?: string | null;
  at?: string;
}

/** "10.1.2" of 10.1.2.3: ranges are shown 256 addresses at a time */
const rangeOf = (ip: string) => ip.slice(0, ip.lastIndexOf("."));
/** shortcut: a declared network bigger than this only shows the ranges with devices in them; list all when one is asked for */
const MAX_RANGES = 64;

function entries(): AddressEntry[] {
  const found = new Map<string, AddressEntry>();
  // The first to claim an address keeps it: what is on record says more than a ping
  const add = (rows: unknown[]) => (rows as AddressEntry[]).forEach((e) => found.has(e.ip) || found.set(e.ip, e));
  add(db.prepare(`SELECT mgmt_ip AS ip, 'switch' AS state, hostname AS name, id FROM managed_devices`).all());
  add(db.prepare(`SELECT ip, 'ap' AS state, name, id FROM access_points WHERE ip IS NOT NULL`).all());
  add(db.prepare(`SELECT mgmt_ip AS ip, 'found' AS state, hostname AS name FROM discovery_candidates WHERE triage_status = 'pending'`).all());
  add(db.prepare(`SELECT ip, 'reserved' AS state, label AS name, by, at FROM ip_reservations`).all());
  add(db.prepare(`SELECT ip, CASE answered WHEN 1 THEN 'answered' ELSE 'quiet' END AS state, at FROM ip_checks`).all());
  return [...found.values()].filter((e) => ipv4ToUint32(e.ip) !== null);
}

export function listAddresses() {
  const list = entries();
  const declared = getSiteProfile().declaredCidrs;
  const ranges = new Set(list.filter((e) => e.state !== "quiet").map((e) => rangeOf(e.ip)));
  for (const cidr of declared) {
    const c = parseIpv4Cidr(cidr);
    if (!c.ok || c.hostCount > MAX_RANGES * 256) continue;
    for (let n = c.networkUint32; n <= c.broadcastUint32; n += 256) ranges.add(rangeOf(uint32ToIpv4(n)));
  }
  const order = (r: string) => ipv4ToUint32(`${r}.0`)!;
  return {
    ranges: [...ranges]
      .sort((a, b) => order(a) - order(b))
      .map((range) => ({ range, canCheck: checkable(range, declared).length > 0 })),
    entries: list,
  };
}

/** Like a scan, a ping only goes to networks the site declared. */
function checkable(range: string, declared = getSiteProfile().declaredCidrs): string[] {
  const all = Array.from({ length: 254 }, (_, i) => `${range}.${i + 1}`);
  return all.filter((ip) => validateSeedIp(ip).ok && declared.some((c) => isIpInCidr(ip, c)));
}

export async function checkRange(range: unknown, ping: (ips: string[]) => Promise<Array<{ ip: string; ms: number | null }>>) {
  const ips = typeof range === "string" ? checkable(range) : [];
  if (!ips.length) throw new AddressError("This range is not in the subnets of this site. Add it under Discovery first.");
  const results = await ping(ips);
  const at = new Date().toISOString();
  const put = db.prepare(`INSERT OR REPLACE INTO ip_checks VALUES (?, ?, ?)`);
  db.transaction(() => results.forEach((r) => put.run(r.ip, at, r.ms === null ? 0 : 1)))();
  return { checked: results.length, answered: results.filter((r) => r.ms !== null).length };
}

export function reserve(rawIp: unknown, rawLabel: unknown, by: string): string {
  const ip = validateSeedIp(typeof rawIp === "string" ? rawIp : "");
  if (!ip.ok) throw new AddressError(ip.error);
  const label = typeof rawLabel === "string" ? rawLabel.trim().slice(0, 128) : "";
  if (!label) throw new AddressError("Say what the address is for.");
  const taken = entries().find((e) => e.ip === ip.ip && e.state !== "quiet");
  if (taken) throw new AddressError(taken.name ? `${ip.ip} is taken: ${taken.name}.` : `${ip.ip} answered a ping, so something uses it.`);
  db.prepare(`INSERT INTO ip_reservations VALUES (?, ?, ?, ?)`).run(ip.ip, label, by, new Date().toISOString());
  return `${ip.ip} for ${label}`;
}

export const release = (ip: string) => db.prepare(`DELETE FROM ip_reservations WHERE ip = ?`).run(ip).changes > 0;

export const reservedFor = (ip: string) =>
  db.prepare(`SELECT label FROM ip_reservations WHERE ip = ?`).pluck().get(ip) as string | undefined;

export function registerAddressRoutes(
  app: Router,
  deps: DeviceRouteDeps & { ping?: (ips: string[]) => Promise<Array<{ ip: string; ms: number | null }>> },
): void {
  const engineer = [deps.requireAuth, deps.requireRole(["operator", "admin"]), deps.requireMfaForMutations] as never[];
  const userOf = (req: Request) => (req as Request & { nodeusUser: { id: string; email: string; role: NodeusRole } }).nodeusUser;
  const audited = (action: string, change: (req: Request) => Promise<[target: string, body?: object]>) => async (req: Request, res: Response) => {
    try {
      const [target, body] = await change(req);
      const user = userOf(req);
      recordAuditEvent({
        actorUserId: user.id, actorEmail: user.email, action, target, ipAddress: deps.getClientIp(req), outcome: "success",
      });
      res.json({ ok: true, ...body });
    } catch (err) {
      if (err instanceof AddressError) return void res.status(400).json({ error: err.message });
      console.error(`[addresses] ${action}`, err);
      res.status(502).json({ error: "That did not work. Try again." });
    }
  };

  app.get("/api/addresses", deps.requireAuth as never, (req: Request, res: Response) => {
    const list = listAddresses();
    if (userOf(req).role === "viewer") list.entries.forEach((e) => e.by && (e.by = null));
    res.json({ ...list, canPing: Boolean(deps.ping) });
  });
  app.post("/api/addresses/check", ...engineer, audited("ip_range_checked", async (req) => {
    if (!deps.ping) throw new AddressError("No collector is attached, so nothing can be pinged.");
    return [`${req.body?.range}.0/24`, await checkRange(req.body?.range, deps.ping)];
  }));
  app.post("/api/addresses/reservations", ...engineer, audited("ip_reserved", async (req) => [reserve(req.body?.ip, req.body?.label, userOf(req).email)]));
  app.delete("/api/addresses/reservations/:ip", ...engineer, audited("ip_released", async (req) => {
    const ip = String(req.params.ip);
    if (!release(ip)) throw new AddressError("That address is not reserved.");
    return [ip];
  }));
}
