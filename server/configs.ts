import { UpstreamError } from "./hardening.js";
import { stripVendorSecrets } from "./scrubber/vendor-secrets.js";

/** Config history lives in Oxidized's Git repository. Nodeus only reads it and asks for new backups. */
const URL_BASE = (process.env.OXIDIZED_URL || "").trim().replace(/\/+$/, "");
export const oxidizedConfigured = Boolean(URL_BASE);

async function ox<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${URL_BASE}${path}`, { signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new UpstreamError("The backup service (Oxidized) does not answer.");
  }
  if (!res.ok) throw new UpstreamError(`The backup service answered HTTP ${res.status}.`);
  return (await res.json()) as T;
}

export interface BackupNode {
  name: string;
  status: string;
  at: string | null;
  /** Last run, whether or not the config changed */
  runAt: string | null;
}

export async function listBackups(): Promise<BackupNode[]> {
  const nodes = await ox<Array<{ name: string; status: string; mtime?: string; last?: { end?: string } }>>(
    "/nodes.json",
  );
  return nodes.map((n) => ({ name: n.name, status: n.status, at: toIso(n.mtime), runAt: toIso(n.last?.end) }));
}

export interface ConfigVersion {
  oid: string;
  at: string;
}

export async function listVersions(name: string): Promise<ConfigVersion[]> {
  const rows = await ox<Array<{ oid: string; time: string }>>(
    `/node/version.json?node_full=${encodeURIComponent(name)}`,
  );
  return rows.map((r) => ({ oid: r.oid, at: toIso(r.time) ?? "" }));
}

/** One stored config, with anything that looks like a secret removed. */
export async function readVersion(name: string, oid: string): Promise<string[]> {
  if (!/^[0-9a-f]{7,64}$/.test(oid)) throw new UpstreamError("Bad version id.");
  const lines = await ox<string[]>(
    `/node/version/view.json?node=${encodeURIComponent(name)}&group=&oid=${oid}&epoch=0&num=1`,
  );
  return stripVendorSecrets(lines.join("")).text.replace(/\n$/, "").split("\n");
}

export async function requestBackup(name: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${URL_BASE}/node/next/${encodeURIComponent(name)}`, {
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new UpstreamError("The backup service (Oxidized) does not answer.");
  }
  // A redirect is Oxidized's normal "accepted"
  if (res.status >= 400) throw new UpstreamError(`The backup service answered HTTP ${res.status}.`);
}

/** Oxidized reads its device list from NetBox only when told to. */
export async function reloadBackupList(): Promise<void> {
  if (!oxidizedConfigured) return;
  await fetch(`${URL_BASE}/reload`, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
}

function toIso(t: string | null | undefined): string | null {
  if (!t) return null;
  const d = new Date(t.replace(" UTC", " +0000").replace(/^(\S+) (\S+) ([+-]\d{4})$/, "$1T$2$3"));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export interface DiffLine {
  kind: "context" | "removed" | "added";
  lineNumberPrev?: number;
  lineNumberCurr?: number;
  text: string;
}

/** Line-by-line difference (longest common subsequence). */
export function diffLines(before: string[], after: string[]): DiffLine[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endA = before.length;
  let endB = after.length;
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
    endA--;
    endB--;
  }
  const a = before.slice(start, endA);
  const b = after.slice(start, endB);
  const out: DiffLine[] = [];
  const context = (i: number, j: number) =>
    out.push({ kind: "context", lineNumberPrev: i + 1, lineNumberCurr: j + 1, text: before[i] });
  for (let i = 0; i < start; i++) context(i, i);

  // shortcut: two very different 3000-line configs would need a big table; show them as replaced
  const width = b.length + 1;
  const table = a.length * b.length > 9_000_000 ? null : new Uint16Array((a.length + 1) * width);
  if (table) {
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        table[i * width + j] =
          a[i] === b[j]
            ? table[(i + 1) * width + j + 1] + 1
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (table && i < a.length && j < b.length && a[i] === b[j]) {
      context(start + i++, start + j++);
    } else if (
      i < a.length &&
      (j >= b.length || !table || table[(i + 1) * width + j] >= table[i * width + j + 1])
    ) {
      out.push({ kind: "removed", lineNumberPrev: start + i + 1, text: a[i++] });
    } else {
      out.push({ kind: "added", lineNumberCurr: start + j + 1, text: b[j++] });
    }
  }
  for (let k = 0; k < before.length - endA; k++) context(endA + k, endB + k);
  return out;
}
