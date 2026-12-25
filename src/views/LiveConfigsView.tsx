import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useAppInfo } from "../components/AppContext";
import { ConfigDiffViewer } from "../components/ConfigDiffViewer";
import { apiJson } from "../lib/auth-client";
import type { ConfigDiffLine, SwitchConfigSnapshot, SwitchDevice } from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";

export interface Backup {
  name: string;
  status: string;
  at: string | null;
  /** Last time the backup service ran, changed or not */
  runAt?: string | null;
}
export interface Version {
  oid: string;
  at: string;
}
export interface Diff {
  before: string[];
  after: string[];
  diff: ConfigDiffLine[];
}

export function toSnapshot(
  device: SwitchDevice | undefined,
  name: string,
  diff: Diff,
  from: string,
  to: string,
  versions: Version[],
): SwitchConfigSnapshot {
  const at = versions.find((v) => v.oid === to)?.at ?? "";
  return {
    deviceId: device?.id ?? "",
    hostname: name,
    ip: device?.ip ?? "",
    building: "",
    floor: "G",
    vendor: "",
    osVersion: "",
    collectedAt: at,
    lastChangedAt: at,
    changedLinesCount: diff.diff.filter((l) => l.kind !== "context").length,
    sha256Short: to.slice(0, 8),
    baselineTag: from ? from.slice(0, 8) : "—",
    previousSnapshot: diff.before,
    currentSnapshot: diff.after,
    diffLines: onlyNearChanges(diff.diff),
  };
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

export function LiveConfigsView({ devices }: { devices: SwitchDevice[] }) {
  const { canOperate } = useAppInfo();
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [name, setName] = useState("");
  const [versions, setVersions] = useState<Version[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [diff, setDiff] = useState<Diff | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  /** The device on screen now: a late answer for another one is ignored */
  const current = useRef("");
  current.current = name;

  const load = useCallback(async () => {
    const res = await apiJson<{ configured: boolean; backups: Backup[] }>("/api/configs");
    setConfigured(res.configured);
    setBackups(res.backups);
    setName((n) => n || res.backups[0]?.name || "");
    return res.backups;
  }, []);
  useEffect(() => {
    if (canOperate) load().catch((err: Error) => setNote(err.message));
  }, [load, canOperate]);

  const loadVersions = useCallback(async (device: string) => {
    try {
      const res = await apiJson<{ versions: Version[] }>(`/api/configs/${encodeURIComponent(device)}`);
      if (current.current !== device) return;
      setVersions(res.versions);
      setTo(res.versions[0]?.oid ?? "");
      setFrom(res.versions[1]?.oid ?? "");
    } catch (err) {
      if (current.current === device) setNote((err as Error).message);
    }
  }, []);
  useEffect(() => {
    if (name) void loadVersions(name);
  }, [name, loadVersions]);

  const openDevice = (device: string) => {
    if (device === name) return;
    setName(device);
    setNote("");
    setVersions([]);
    setFrom("");
    setTo("");
    setDiff(null);
  };

  useEffect(() => {
    if (!name || !to) return setDiff(null);
    let stale = false;
    apiJson<Diff>(`/api/configs/${encodeURIComponent(name)}/diff?from=${from}&to=${to}`).then(
      (d) => !stale && setDiff(d),
      (err: Error) => !stale && setNote(err.message),
    );
    return () => {
      stale = true;
    };
  }, [name, from, to]);

  const backupNow = async () => {
    const device = name;
    const say = (text: string) => current.current === device && setNote(text);
    setBusy(true);
    say("Backup requested. Waiting for the backup service...");
    try {
      // Read fresh: a scheduled run since the page loaded must not count as this one
      const ranBefore = (await load()).find((b) => b.name === device)?.runAt;
      await apiJson(`/api/configs/${encodeURIComponent(device)}/backup`, { method: "POST" });
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const node = (await load()).find((b) => b.name === device);
        if (node?.runAt && node.runAt !== ranBefore) {
          if (current.current === device) await loadVersions(device);
          say(node.status === "success" ? "Backup finished." : "Backup failed.");
          return;
        }
      }
      say("Backup requested. No new result yet: check again later.");
    } catch (err) {
      say((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!canOperate) {
    return (
      <p className="rounded-lg border border-[#d7d7db] bg-white p-6 text-xs text-[#54514b]">
        Your role cannot see config backups.
      </p>
    );
  }
  if (!configured) {
    return (
      <p className="rounded-lg border border-[#d7d7db] bg-white p-6 text-xs text-[#54514b]">
        Config history is off. Set OXIDIZED_URL to the backup service to turn it on.
      </p>
    );
  }
  const device = devices.find((d) => d.hostname === name);
  const select = "rounded-md border border-[#d7d7db] bg-white px-2 py-1.5 text-xs text-[#21201e]";

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <section className="lg:col-span-4 rounded-lg border border-[#d7d7db] bg-white overflow-hidden">
        <h2 className="border-b border-[#d7d7db] px-4 py-3 text-sm font-semibold text-[#21201e]">
          Config backups
        </h2>
        {backups === null && <p className="p-4 text-xs text-[#6e6a62]">{note ? "Could not load backups." : "Loading..."}</p>}
        {backups?.length === 0 && (
          <p className="p-4 text-xs text-[#6e6a62]">No backups yet. New devices are picked up from NetBox.</p>
        )}
        <ul className="nodeus-stagger divide-y divide-[#d7d7db]/70 max-h-[620px] overflow-y-auto">
          {backups?.map((b) => (
            <li key={b.name}>
              <button
                type="button"
                onClick={() => openDevice(b.name)}
                aria-pressed={b.name === name}
                className={`w-full px-4 py-3 text-left ${b.name === name ? "bg-[#e9e9eb]" : "hover:bg-[#f0f0f1]"}`}
              >
                <span className="block font-mono text-xs font-semibold text-[#21201e]">{b.name}</span>
                <span className={`text-[11px] ${b.status === "success" ? "text-[#6e6a62]" : "text-[#b91c1c]"}`}>
                  {b.status === "success"
                    ? b.at ? `changed ${formatRelativeTime(b.at)}` : `backed up ${formatRelativeTime(b.runAt ?? "")}`
                    : b.status === "never"
                      ? "not backed up yet"
                      : "last backup failed"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="lg:col-span-8 rounded-lg border border-[#d7d7db] bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#54514b]">
          <label className="inline-flex items-center gap-1.5">
            Compare
            <select value={from} onChange={(e) => setFrom(e.target.value)} className={select}>
              <option value="">nothing</option>
              {versions.map((v) => (
                <option key={v.oid} value={v.oid}>
                  {when(v.at)}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5">
            with
            <select value={to} onChange={(e) => setTo(e.target.value)} className={select}>
              {versions.map((v, i) => (
                <option key={v.oid} value={v.oid}>
                  {when(v.at)}
                  {i === 0 ? " (latest)" : ""}
                </option>
              ))}
            </select>
          </label>
          <span>{versions.length} versions kept</span>
          <button
            type="button"
            onClick={() => void backupNow()}
            disabled={!name || busy}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-[#21201e] px-3 py-1.5 font-medium text-white hover:bg-[#36332f] disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Back up now
          </button>
        </div>
        {note && <p role="status" className="text-xs text-[#54514b]">{note}</p>}
        {diff && (
          <ConfigDiffViewer
            key={`${name}${from}${to}`}
            snapshot={toSnapshot(device, name, diff, from, to, versions)}
          />
        )}
      </section>
    </div>
  );
}

/** Keeps three lines around each change, so a one-line change in a long config is easy to find. */
function onlyNearChanges(lines: ConfigDiffLine[], around = 3): ConfigDiffLine[] {
  const keep = new Set<number>();
  lines.forEach((l, i) => {
    if (l.kind !== "context") for (let k = i - around; k <= i + around; k++) keep.add(k);
  });
  return lines.filter((_, i) => keep.has(i));
}
