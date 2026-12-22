import { floorLabel } from "../utils/hostnameParser";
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
  os_version: "OS Version",
  lldp_undocumented: "Undocumented LLDP",
  vlan_mismatch: "VLAN Mismatch",
  duplex_policy: "Duplex / Loop-Guard",
  stp_root: "STP Root",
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

  const categoryBreakdown = useMemo(() => {
    const map = new Map<DriftCategory, number>();
    findings.forEach((f) => map.set(f.category, (map.get(f.category) ?? 0) + 1));
    return (Object.keys(CATEGORY_LABELS) as DriftCategory[])
      .map((cat) => ({ category: cat, label: CATEGORY_LABELS[cat], count: map.get(cat) ?? 0 }))
      .filter((row) => row.count > 0)
      .sort((a, b) => b.count - a.count);
  }, [findings]);

  const maxCatCount = Math.max(1, ...categoryBreakdown.map((c) => c.count));
  const criticalCount = findings.filter((f) => f.severity === "critical").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;
  const infoCount = findings.filter((f) => f.severity === "info").length;
  const nowMs = Date.now();

  return (
    <div className="space-y-5 nodeus-fade-up">
      {/* KPI Summary + Compact Category Bars */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-4">
            <p className="text-[11px] font-medium text-[#6e6a62]">Total Findings</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#21201e]">
              {findings.length}
            </p>
          </div>
          <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-4">
            <p className="text-[11px] font-medium text-[#6e6a62]">Critical</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#dc2626]">
              {criticalCount}
            </p>
          </div>
          <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-4 border-b-2 border-b-[#d97706]">
            <p className="text-[11px] font-medium text-[#6e6a62]">Warning</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#d97706]">
              {warningCount}
            </p>
          </div>
          <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-4">
            <p className="text-[11px] font-medium text-[#6e6a62]">Advisory</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#54514b]">
              {infoCount}
            </p>
          </div>
        </div>

        <div className="xl:col-span-5 rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-4 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6a62]">
            By Category
          </p>
          <div className="space-y-1.5">
            {categoryBreakdown.map((row, idx) => (
              <div key={row.category} className="flex items-center gap-2.5 text-[11px]">
                <span className="w-32 shrink-0 text-[#54514b] truncate">{row.label}</span>
                <span className="flex-1 h-2 rounded-full bg-[#e9e9eb] overflow-hidden">
                  <span
                    className="block h-full rounded-full bg-[#21201e] nodeus-bar-slide"
                    style={{
                      width: `${Math.max(12, (row.count / maxCatCount) * 100)}%`,
                      animationDelay: `${idx * 45}ms`,
                    }}
                  />
                </span>
                <span className="w-6 text-right font-mono font-semibold text-[#21201e] tabular-nums">
                  {row.count}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Filter Toolbar */}
      <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "critical", "warning", "info"] as const).map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                severityFilter === sev
                  ? "border-[#21201e] bg-[#21201e] text-white font-semibold"
                  : "border-[#d7d7db] bg-[#e9e9eb] text-[#54514b] hover:text-[#21201e]"
              }`}
            >
              {sev}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#6e6a62]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter hostname, VLAN, LLDP, OS..."
            aria-label="Filter drift findings"
            className="w-full rounded-md border border-[#d7d7db] bg-[#f0f0f1] pl-8 pr-3 py-1.5 text-xs text-[#21201e] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none"
          />
        </div>
      </section>

      {/* Drift Cards */}
      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-6 text-xs text-[#6e6a62]">
            No configuration drift findings match the active filter.
          </div>
        ) : (
          filtered.map((item) => (
            <article
              key={item.id}
              className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-5 space-y-4"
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
                    <span className="inline-flex items-center gap-1 rounded border border-[#d7d7db] bg-[#e9e9eb] px-2 py-0.5 text-[11px] font-medium text-[#54514b]">
                      <FileDiff className="h-3 w-3 text-[#6e6a62]" aria-hidden="true" />
                      {CATEGORY_LABELS[item.category]}
                    </span>
                    <span className="font-mono text-xs font-semibold text-[#21201e]">
                      {item.hostname}
                    </span>
                    <span className="font-mono text-xs text-[#6e6a62]">{item.ip}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-[#21201e]">{item.title}</h3>
                  <p className="text-xs text-[#6e6a62]">
                    {item.building} · {floorLabel(item.floor)} ·{" "}
                    <span className="font-mono text-[#54514b]">
                      {formatRelativeTime(item.detectedAt, nowMs)}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onSelectDevice && (
                    <button
                      type="button"
                      onClick={() => onSelectDevice(item.deviceId)}
                      className="rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium text-[#21201e] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
                    >
                      Inspect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveProposal(item)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#21201e] bg-[#21201e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Preview Change</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6a62] flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                    Expected Baseline
                  </p>
                  <p className="font-mono text-xs text-[#21201e] leading-relaxed break-words">
                    {item.expectedBaseline}
                  </p>
                </div>

                <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#b45309] flex items-center gap-1.5">
                    {item.severity === "critical" ? (
                      <ShieldAlert className="h-3.5 w-3.5 text-[#dc2626]" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-[#d97706]" aria-hidden="true" />
                    )}
                    Observed via SSH
                  </p>
                  <p className="font-mono text-xs text-[#21201e] leading-relaxed break-words">
                    {item.observedSsh}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#6e6a62] border-t border-[#d7d7db] pt-2.5">
                <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full overflow-x-auto">
                  <Terminal className="h-3.5 w-3.5 text-[#6e6a62] shrink-0" aria-hidden="true" />
                  <span className="text-[#54514b] break-all sm:break-normal">{item.sourceCommand}</span>
                </span>
                <span>Read-Only · Approval Required</span>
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
