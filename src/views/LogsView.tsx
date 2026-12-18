import { useMemo, useState } from "react";
import { ScrollText, Search } from "lucide-react";
import { StatusLabel } from "../components/StatusLabel";
import type { BuildingCode, CampusLogEntry } from "../types/nodeus";
import { formatClock, formatRelativeTime } from "../utils/time";

interface LogsViewProps {
  logs: CampusLogEntry[];
  onSelectDevice: (deviceId: string) => void;
}

const BUILDING_OPTIONS: Array<{ code: BuildingCode | "all"; label: string }> = [
  { code: "all", label: "All Buildings" },
  { code: "nb", label: "North Building" },
  { code: "sb", label: "South Building" },
  { code: "nub", label: "University Building" },
  { code: "eb", label: "East Building" },
  { code: "gc", label: "Gallery & Concourse" },
];

export function LogsView({ logs, onSelectDevice }: LogsViewProps) {
  const [severityFilter, setSeverityFilter] = useState<"all" | "critical" | "warning" | "info">(
    "all",
  );
  const [sourceFilter, setSourceFilter] = useState<"all" | "icmp_probe" | "ssh_buffer">("all");
  const [buildingFilter, setBuildingFilter] = useState<BuildingCode | "all">("all");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (severityFilter !== "all" && entry.severity !== severityFilter) return false;
      if (sourceFilter !== "all" && entry.source !== sourceFilter) return false;
      if (buildingFilter !== "all" && entry.buildingCode !== buildingFilter) return false;
      if (!q) return true;
      return `${entry.hostname} ${entry.ip} ${entry.facility} ${entry.message} ${entry.building}`
        .toLowerCase()
        .includes(q);
    });
  }, [logs, severityFilter, sourceFilter, buildingFilter, query]);

  const nowMs = Date.now();

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Campus Event &amp; Read-Only SSH Buffer Logs
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] text-slate-700">
              <ScrollText className="h-3 w-3 text-slate-500" aria-hidden="true" />
              {logs.length} events
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Unified stream combining 30s ICMP state transitions and polled Read-Only SSH switch log buffers (no external syslog server required in Phase 1).
          </p>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            {(["all", "critical", "warning", "info"] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`rounded px-2.5 py-1 font-medium capitalize transition-colors whitespace-nowrap ${
                  severityFilter === sev
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {sev}
              </button>
            ))}
          </div>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as "all" | "icmp_probe" | "ssh_buffer")}
            aria-label="Filter by log source"
            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:border-slate-400 focus:bg-white focus:outline-none"
          >
            <option value="all">All Sources</option>
            <option value="icmp_probe">ICMP Probes</option>
            <option value="ssh_buffer">Read-Only SSH Buffer</option>
          </select>

          <select
            value={buildingFilter}
            onChange={(e) => setBuildingFilter(e.target.value as BuildingCode | "all")}
            aria-label="Filter by building"
            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:border-slate-400 focus:bg-white focus:outline-none"
          >
            {BUILDING_OPTIONS.map((b) => (
              <option key={b.code} value={b.code}>
                {b.label}
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search facility, message, switch..."
            aria-label="Filter logs"
            className="w-full rounded-md border border-slate-200 bg-slate-50/75 pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
          />
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-4">Time</th>
                <th className="py-2.5 px-3">Switch</th>
                <th className="py-2.5 px-3">Source</th>
                <th className="py-2.5 px-3">Facility</th>
                <th className="py-2.5 px-3">Severity</th>
                <th className="py-2.5 px-4">Message</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-xs text-slate-500">
                    No log entries match the active filters.
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                      <div>{formatClock(entry.timestamp)}</div>
                      <div className="text-[10px] text-slate-400">
                        {formatRelativeTime(entry.timestamp, nowMs)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectDevice(entry.deviceId)}
                        className="font-mono font-medium text-sky-700 hover:text-sky-900 hover:underline text-left"
                      >
                        {entry.hostname}
                      </button>
                      <div className="text-[10px] text-slate-400">
                        {entry.buildingCode.toUpperCase()} · L{entry.floor}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {entry.source === "icmp_probe" ? "ICMP 30s" : "SSH Buffer"}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                      {entry.facility}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <StatusLabel
                        status={
                          entry.severity === "critical"
                            ? "critical"
                            : entry.severity === "warning"
                              ? "warning"
                              : "up"
                        }
                        label={entry.severity}
                        compact
                      />
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 leading-relaxed min-w-[280px]">
                      {entry.message}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
