import { useMemo, useState } from "react";
import {
  AlertTriangle,
  FileDiff,
  Info,
  Lock,
  Search,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { ProposeConfigModal } from "../components/ProposeConfigModal";
import { StatusLabel } from "../components/StatusLabel";
import type { DriftCategory, DriftFinding } from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";

interface DriftViewProps {
  findings: DriftFinding[];
  onSelectDevice?: (deviceId: string) => void;
}

const CATEGORY_LABELS: Record<DriftCategory, string> = {
  os_version: "OS Version Drift",
  lldp_undocumented: "Undocumented LLDP Link",
  vlan_mismatch: "Untagged VLAN Mismatch",
  duplex_policy: "Duplex / Loop-Guard Policy",
  stp_root: "STP Root Mismatch",
};

export function DriftView({ findings, onSelectDevice }: DriftViewProps) {
  const [severityFilter, setSeverityFilter] = useState<"all" | "critical" | "warning" | "info">(
    "all",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [activeProposal, setActiveProposal] = useState<DriftFinding | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return findings.filter((item) => {
      if (severityFilter !== "all" && item.severity !== severityFilter) return false;
      if (!q) return true;
      return `${item.hostname} ${item.ip} ${item.building} ${item.title} ${item.expectedBaseline} ${item.observedSsh}`
        .toLowerCase()
        .includes(q);
    });
  }, [findings, severityFilter, searchQuery]);

  const criticalCount = findings.filter((f) => f.severity === "critical").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;
  const infoCount = findings.filter((f) => f.severity === "info").length;
  const nowMs = Date.now();

  return (
    <div className="space-y-5">
      {/* KPI Summary */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-medium text-slate-500">Total Drift Findings</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {findings.length}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Detected via Read-Only SSH inventory</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-medium text-slate-500">Critical Mismatches</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-red-600">
            {criticalCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Port error-disabled / access VLAN risk</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-medium text-slate-500">Warning Drift</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-amber-600">
            {warningCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Undocumented LLDP / OS minor delta</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <p className="text-xs font-medium text-slate-500">Advisory Hygiene</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-700">
            {infoCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Trunk pruning &amp; hygiene checks</p>
        </div>
      </section>

      {/* Filter Toolbar */}
      <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "critical", "warning", "info"] as const).map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                severityFilter === sev
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900"
              }`}
            >
              {sev}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter hostname, VLAN, LLDP, OS..."
            aria-label="Filter drift findings"
            className="w-full rounded-md border border-slate-200 bg-slate-50/75 pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
          />
        </div>
      </section>

      {/* Drift Cards */}
      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-6 text-xs text-slate-500">
            No configuration drift findings match the active filter.
          </div>
        ) : (
          filtered.map((item) => (
            <article
              key={item.id}
              className="rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusLabel
                      status={
                        item.severity === "critical"
                          ? "critical"
                          : item.severity === "warning"
                            ? "warning"
                            : "up"
                      }
                      label={item.severity}
                      compact
                    />
                    <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                      <FileDiff className="h-3 w-3 text-slate-500" aria-hidden="true" />
                      {CATEGORY_LABELS[item.category]}
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {item.hostname}
                    </span>
                    <span className="font-mono text-xs text-slate-500">{item.ip}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                  <p className="text-xs text-slate-500">
                    {item.building} · Level {item.floor} · Detected{" "}
                    <span className="font-mono text-slate-700">
                      {formatRelativeTime(item.detectedAt, nowMs)}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onSelectDevice && (
                    <button
                      type="button"
                      onClick={() => onSelectDevice(item.deviceId)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      Inspect Switch
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveProposal(item)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Propose Config Change (Phase 3 Locked)</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    Expected Campus Baseline
                  </p>
                  <p className="font-mono text-xs text-slate-800 leading-relaxed">
                    {item.expectedBaseline}
                  </p>
                </div>

                <div className="rounded-md border border-amber-200 bg-amber-50/50 p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                    {item.severity === "critical" ? (
                      <ShieldAlert className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                    )}
                    Observed via Read-Only SSH
                  </p>
                  <p className="font-mono text-xs text-slate-900 leading-relaxed">
                    {item.observedSsh}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 border-t border-slate-100 pt-2.5">
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Source command: <span className="text-slate-700">{item.sourceCommand}</span>
                </span>
                <span>Phase 1 read-only verification</span>
              </div>
            </article>
          ))
        )}
      </div>

      {activeProposal && (
        <ProposeConfigModal
          open={Boolean(activeProposal)}
          hostname={activeProposal.hostname}
          ip={activeProposal.ip}
          title={activeProposal.title}
          summary={`Expected: ${activeProposal.expectedBaseline}. Observed: ${activeProposal.observedSsh}.`}
          cliPreview={activeProposal.proposedFixCli}
          rollbackPreview={[
            `! Revert candidate remediation on ${activeProposal.hostname}`,
            `! Verified against Read-Only SSH check: ${activeProposal.sourceCommand}`,
          ]}
          onClose={() => setActiveProposal(null)}
        />
      )}
    </div>
  );
}
