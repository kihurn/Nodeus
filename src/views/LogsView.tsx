import { useMemo, useState } from "react";
import { ScrollText, Search } from "lucide-react";
import { StatusLabel } from "../components/StatusLabel";
import { EventVolumeBars } from "../components/TelemetryCharts";
import type { BuildingCode, CampusLogEntry } from "../types/nodeus";
import { floorShort } from "../utils/hostnameParser";
import { formatClock, formatRelativeTime } from "../utils/time";

interface LogsViewProps {
  logs: CampusLogEntry[];
  onSelectDevice: (deviceId: string) => void;
}

type SourceFilter = "all" | CampusLogEntry["source"];

const SOURCE_LABELS: Record<CampusLogEntry["source"], string> = {
  icmp_probe: "Ping and ports",
  ssh_buffer: "Switch log",
  ssh_inventory: "SSH inventory",
  discovery: "Nodeus activity",
};

export function LogsView({ logs, onSelectDevice }: LogsViewProps) {
  const [severityFilter, setSeverityFilter] = useState<"all" | "critical" | "warning" | "info">(
    "all",
  );
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [buildingFilter, setBuildingFilter] = useState<BuildingCode | "all">("all");
  const [query, setQuery] = useState("");

  const buildingOptions = useMemo(
    () => [...new Map(logs.map((l) => [l.buildingCode, l.building]))],
    [logs],
  );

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
  const criticalCount = filtered.filter((e) => e.severity === "critical").length;
  const warningCount = filtered.filter((e) => e.severity === "warning").length;

  return (
    <div className="space-y-5 nodeus-fade-up">
      {/* Header + Event Volume Chart */}
      <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-6 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[#21201e]">Event Logs</h2>
            <span className="inline-flex items-center gap-1 rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-2.5 py-0.5 font-mono text-[11px] text-[#54514b]">
              <ScrollText className="h-3 w-3 text-[#6e6a62]" aria-hidden="true" />
              {filtered.length} / {logs.length}
            </span>
          </div>
          <p className="text-xs text-[#6e6a62]">
            Status changes, switch logs, and who did what in Nodeus.
          </p>
        </div>

        <div className="lg:col-span-6 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono text-[#6e6a62]">
            <span>2h Event Volume</span>
            <div className="flex items-center gap-3 tabular-nums">
              {criticalCount > 0 && (
                <span className="text-[#dc2626] font-semibold">{criticalCount} crit</span>
              )}
              {warningCount > 0 && (
                <span className="text-[#d97706] font-semibold">{warningCount} warn</span>
              )}
              <span>{filtered.length} shown</span>
            </div>
          </div>
          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] px-3 py-2">
            <EventVolumeBars logs={filtered} />
          </div>
        </div>
      </section>

      {/* Filter Toolbar */}
      <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-[#d7d7db] bg-[#e9e9eb] p-0.5 text-xs">
            {(["all", "critical", "warning", "info"] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`rounded px-2.5 py-1 font-medium capitalize transition-colors whitespace-nowrap ${
                  severityFilter === sev
                    ? "bg-[#21201e] text-white font-semibold shadow-2xs"
                    : "text-[#54514b] hover:text-[#21201e]"
                }`}
              >
                {sev}
              </button>
            ))}
          </div>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
            aria-label="Filter by log source"
            className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] px-2.5 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none"
          >
            <option value="all">All Sources</option>
            <option value="icmp_probe">ICMP Probes</option>
            <option value="ssh_buffer">SSH Buffer</option>
            <option value="ssh_inventory">SSH Inventory</option>
            <option value="discovery">Discovery</option>
          </select>

          <select
            value={buildingFilter}
            onChange={(e) => setBuildingFilter(e.target.value as BuildingCode | "all")}
            aria-label="Filter by building"
            className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] px-2.5 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none"
          >
            <option value="all">All buildings</option>
            {buildingOptions.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#6e6a62]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search facility, message, device..."
            aria-label="Filter logs"
            className="w-full rounded-md border border-[#d7d7db] bg-[#f0f0f1] pl-8 pr-3 py-1.5 text-xs text-[#21201e] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none"
          />
        </div>
      </section>

      {/* Log Table */}
      <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#d7d7db] bg-[#e9e9eb]/70 text-[11px] font-semibold uppercase tracking-wider text-[#6e6a62]">
                <th className="py-2.5 px-4">Time</th>
                <th className="py-2.5 px-3">Device</th>
                <th className="py-2.5 px-3">Source</th>
                <th className="py-2.5 px-3">Facility</th>
                <th className="py-2.5 px-3">Severity</th>
                <th className="py-2.5 px-4">Message</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#d7d7db]/60">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-xs text-[#6e6a62]">
                    No log entries match the active filters.
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#e9e9eb]/50 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-[11px] text-[#54514b] whitespace-nowrap tabular-nums">
                      <div>{formatClock(entry.timestamp)}</div>
                      <div className="text-[10px] text-[#6e6a62]">
                        {formatRelativeTime(entry.timestamp, nowMs)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {entry.deviceId ? (
                        <button
                          type="button"
                          onClick={() => onSelectDevice(entry.deviceId)}
                          className="font-mono font-semibold text-[#21201e] hover:text-[#b45309] hover:underline decoration-[#c4c4ca] decoration-2 underline-offset-2 text-left"
                        >
                          {entry.hostname}
                        </button>
                      ) : (
                        <span className="font-mono font-semibold text-[#21201e]">{entry.hostname}</span>
                      )}
                      <div className="text-[10px] text-[#6e6a62]">
                        {entry.buildingCode.toUpperCase()} · {floorShort(entry.floor)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 text-[10px] ${
                          entry.source === "discovery"
                            ? "border-[#c4c4ca] bg-[#e9e9eb] text-[#21201e] font-semibold"
                            : "border-[#d7d7db] bg-[#f0f0f1] text-[#54514b]"
                        }`}
                      >
                        {SOURCE_LABELS[entry.source]}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#54514b] whitespace-nowrap">
                      {entry.facility}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <StatusLabel
                        past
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
                    <td className="py-2.5 px-4 text-[#21201e] leading-relaxed min-w-[280px]">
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
