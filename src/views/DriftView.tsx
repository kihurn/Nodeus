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
    <div className="space-y-5">
      {/* KPI Summary + Compact Category Bars */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-4">
            <p className="text-[11px] font-medium text-ink-muted">Total Findings</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-ink">
              {findings.length}
            </p>
          </div>
          <div className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-4">
            <p className="text-[11px] font-medium text-ink-muted">Critical</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-down">
              {criticalCount}
            </p>
          </div>
          <div className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-4 border-b-2 border-b-warn">
            <p className="text-[11px] font-medium text-ink-muted">Warning</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-warn">
              {warningCount}
            </p>
          </div>
          <div className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-4">
            <p className="text-[11px] font-medium text-ink-muted">Advisory</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-ink-soft">
              {infoCount}
            </p>
          </div>
        </div>

        <div className="xl:col-span-5 rounded-lg border border-hairline bg-surface nodeus-card-depth p-4 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            By Category
          </p>
          <div className="space-y-1.5">
            {categoryBreakdown.map((row, idx) => (
              <div key={row.category} className="flex items-center gap-2.5 text-[11px]">
                <span className="w-32 shrink-0 text-ink-soft truncate">{row.label}</span>
                <span className="flex-1 h-2 rounded-full bg-inset overflow-hidden">
                  <span
                    className="block h-full rounded-full bg-ink nodeus-bar-slide"
                    style={{
                      width: `${Math.max(12, (row.count / maxCatCount) * 100)}%`,
                      animationDelay: `${idx * 45}ms`,
                    }}
                  />
                </span>
                <span className="w-6 text-right font-mono font-semibold text-ink tabular-nums">
                  {row.count}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Filter Toolbar */}
      <section className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "critical", "warning", "info"] as const).map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                severityFilter === sev
                  ? "border-ink bg-ink text-white font-semibold"
                  : "border-hairline bg-inset text-ink-soft hover:text-ink"
              }`}
            >
              {sev}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter hostname, VLAN, LLDP, OS..."
            aria-label="Filter drift findings"
            className="w-full rounded-md border border-hairline bg-canvas pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-strong focus:bg-surface focus:outline-none"
          />
        </div>
      </section>

      {/* Drift Cards */}
      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-6 text-xs text-ink-muted">
            No configuration drift findings match the active filter.
          </div>
        ) : (
          filtered.map((item) => (
            <article
              key={item.id}
              className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-5 space-y-4"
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
                    <span className="inline-flex items-center gap-1 rounded border border-hairline bg-inset px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                      <FileDiff className="h-3 w-3 text-ink-muted" aria-hidden="true" />
                      {CATEGORY_LABELS[item.category]}
                    </span>
                    <span className="font-mono text-xs font-semibold text-ink">
                      {item.hostname}
                    </span>
                    <span className="font-mono text-xs text-ink-muted">{item.ip}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                  <p className="text-xs text-ink-muted">
                    {item.building} · {floorLabel(item.floor)} ·{" "}
                    <span className="font-mono text-ink-soft">
                      {formatRelativeTime(item.detectedAt, nowMs)}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onSelectDevice && (
                    <button
                      type="button"
                      onClick={() => onSelectDevice(item.deviceId)}
                      className="rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-inset transition-colors whitespace-nowrap"
                    >
                      Inspect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveProposal(item)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-hover transition-colors whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Preview Change</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-md border border-hairline bg-canvas p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 text-up" aria-hidden="true" />
                    Expected Baseline
                  </p>
                  <p className="font-mono text-xs text-ink leading-relaxed break-words">
                    {item.expectedBaseline}
                  </p>
                </div>

                <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-warn-ink flex items-center gap-1.5">
                    {item.severity === "critical" ? (
                      <ShieldAlert className="h-3.5 w-3.5 text-down" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-warn" aria-hidden="true" />
                    )}
                    Observed via SSH
                  </p>
                  <p className="font-mono text-xs text-ink leading-relaxed break-words">
                    {item.observedSsh}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-ink-muted border-t border-hairline pt-2.5">
                <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full overflow-x-auto">
                  <Terminal className="h-3.5 w-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                  <span className="text-ink-soft break-all sm:break-normal">{item.sourceCommand}</span>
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
