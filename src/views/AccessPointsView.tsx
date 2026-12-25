import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { StatusLabel } from "../components/StatusLabel";
import { ActionError, useAction } from "../hooks/useAction";
import { apiJson } from "../lib/auth-client";
import type { AccessPoint, CampusSpots } from "../services/campusMap";
import type { EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";
import { floorLabel } from "../utils/hostnameParser";

/** Rows drawn at once, like the switches */
const PAGE = 200;
const STATUSES: Array<[string, string]> = [
  ["up", "Up"],
  ["degraded", "Degraded"],
  ["down", "Down"],
  ["unreachable", "Unreachable"],
  ["unknown", "Not checked"],
];
/** What needs attention first */
const URGENCY = ["down", "unreachable", "degraded", "up", "unknown"];

type Row = AccessPoint & { place: string };
type Column = "name" | "location" | "status" | "ip" | "switchName" | "place";
const COLUMNS: Array<[Column, string, (a: Row) => string]> = [
  ["name", "Access point", (a) => a.name],
  ["location", "Location", (a) => `${a.building ?? "~"} ${a.floor ?? ""}`],
  ["status", "Status", (a) => String(URGENCY.indexOf(a.status))],
  ["ip", "IP address", (a) => a.ip ?? "~"],
  ["switchName", "Switch", (a) => a.switchName ?? "~"],
  ["place", "On the map", (a) => a.place || "~"],
];
const field = "w-full rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink";

/** Access points have a list of their own: there are several for every switch. */
export function AccessPointsView({ devices, onOpenDevice }: { devices: SwitchDevice[]; onOpenDevice: (id: string) => void }) {
  const [data, setData] = useState<CampusSpots | null>(null);
  const [search, setSearch] = useState("");
  const [building, setBuilding] = useState("");
  const [floor, setFloor] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({ by: "status", down: false });
  const [limit, setLimit] = useState(PAGE);
  const loading = useAction();

  useEffect(() => {
    const load = async () => setData(await apiJson<CampusSpots>("/api/map"));
    void loading.run(load);
    // A round that fails keeps the list on screen
    const timer = window.setInterval(() => void load().catch(() => undefined), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const all = useMemo<Row[]>(() => {
    const spots = new Map(data?.spots.map((s) => [s.deviceId, s]));
    return (data?.aps ?? []).map((a) => {
      const s = spots.get(a.id);
      return { ...a, place: s ? `${s.building.toUpperCase()} · ${s.floor}` : "" };
    });
  }, [data]);
  const options = (pick: (a: Row) => string | null) =>
    [...new Set(all.flatMap((a) => pick(a) ?? []))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const value = COLUMNS.find(([id]) => id === sort.by)![2];
    return all
      .filter(
        (a) =>
          (!building || a.building === building) &&
          (!floor || a.floor === floor) &&
          (!status || a.status === status) &&
          `${a.name} ${a.mac} ${a.ip ?? ""} ${a.switchName ?? ""}`.toLowerCase().includes(q),
      )
      .sort(
        (a, b) =>
          value(a).localeCompare(value(b), "en", { numeric: true }) * (sort.down ? -1 : 1) ||
          a.name.localeCompare(b.name, "en", { numeric: true }),
      );
  }, [all, search, building, floor, status, sort]);

  if (!data) {
    return loading.error ? <ActionError error={loading.error} /> : <p className="text-xs text-ink-muted">Loading access points…</p>;
  }
  if (!all.length) {
    return (
      <p className="rounded-lg border border-hairline bg-surface p-6 text-xs text-ink-soft">
        No access points yet. Load a list on the Campus Map: Edit locations, then Access points.
      </p>
    );
  }
  return (
    <section aria-label="Access points" className="overflow-hidden rounded-lg border border-hairline bg-surface nodeus-card-depth">
      <div className="grid grid-cols-1 gap-2.5 border-b border-hairline p-5 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-center">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name, MAC, IP or switch..."
          aria-label="Search access points"
          className={field}
        />
        <select aria-label="Building" value={building} onChange={(e) => setBuilding(e.target.value)} className={field}>
          <option value="">All buildings</option>
          {options((a) => a.building).map((b) => <option key={b}>{b}</option>)}
        </select>
        <select aria-label="Floor" value={floor} onChange={(e) => setFloor(e.target.value)} className={field}>
          <option value="">All floors</option>
          {options((a) => a.floor).map((f) => <option key={f} value={f}>{floorLabel(f)}</option>)}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={field}>
          <option value="">All states</option>
          {STATUSES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <span role="status" className="font-mono text-xs tabular-nums text-ink-muted">{rows.length} of {all.length}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] table-fixed text-left text-xs">
          <colgroup>
            {["27%", "17%", "14%", "13%", "19%", "10%"].map((width, i) => <col key={i} style={{ width }} />)}
          </colgroup>
          <thead>
            <tr className="border-b border-hairline bg-inset/65 text-[11px] font-medium text-ink-soft">
              {COLUMNS.map(([id, label]) => {
                const on = sort.by === id;
                const Icon = !on ? ArrowUpDown : sort.down ? ArrowDown : ArrowUp;
                return (
                  <th key={id} aria-sort={on ? (sort.down ? "descending" : "ascending") : undefined} className="px-3 py-2.5 first:pl-5">
                    <button type="button" onClick={() => setSort({ by: id, down: on && !sort.down })} className="flex items-center gap-1 whitespace-nowrap hover:text-ink">
                      {label}
                      <Icon className={`h-3 w-3 ${on ? "text-ink" : "text-ink-muted/70"}`} aria-hidden="true" />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline/60">
            {rows.slice(0, limit).map((a) => {
              const parent = devices.find((d) => d.hostname === a.switchName);
              return (
                <tr key={a.id}>
                  <td className="py-2.5 pl-5 pr-3">
                    <div title={a.name} className="truncate font-mono font-medium text-ink">{a.name}</div>
                    <div className="font-mono text-[11px] font-medium text-ink-muted">{a.mac}</div>
                  </td>
                  <td className="px-3">
                    <div className="truncate text-ink">{a.building ?? "Not in use"}</div>
                    {a.building && <div className="text-[11px] font-medium text-ink-muted">{floorLabel(a.floor)}</div>}
                  </td>
                  <td className="px-3"><StatusLabel status={a.status as EffectiveDeviceStatus} compact /></td>
                  <td className="px-3 font-mono text-[11px] font-medium text-ink">{a.ip ?? "—"}</td>
                  <td className="px-3">
                    {parent ? (
                      <button type="button" title={parent.hostname} onClick={() => onOpenDevice(parent.id)} className="block max-w-full truncate font-mono text-[11px] font-medium text-ink underline decoration-strong underline-offset-2 hover:decoration-ink">
                        {parent.hostname}
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className={`px-3 ${a.place ? "text-ink" : "text-ink-muted"}`}>{a.place || "Not placed"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <p className="p-8 text-center text-xs text-ink-soft">No access point matches.</p>}
      {rows.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)} className="w-full border-t border-hairline py-2.5 text-xs font-medium text-ink-soft hover:bg-inset hover:text-ink">
          Show {Math.min(PAGE, rows.length - limit)} more of {rows.length - limit}
        </button>
      )}
    </section>
  );
}
