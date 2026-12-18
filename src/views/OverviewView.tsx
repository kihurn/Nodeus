import { useState } from "react";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronRight,
  GitBranch,
  Lock,
  Terminal,
} from "lucide-react";
import { AcknowledgeModal } from "../components/AcknowledgeModal";
import { DeviceStateBadges, StatusLabel } from "../components/StatusLabel";
import type {
  AiIncident,
  BuildingCode,
  CampusFloor,
  DeviceStatus,
  NavTab,
  OverviewSummary,
} from "../types/nodeus";
import { formatClock } from "../utils/time";

interface OverviewViewProps {
  overview: OverviewSummary;
  onNavigateTab: (tab: NavTab) => void;
  onFilterDevicesByStatus: (status: DeviceStatus | "all") => void;
  onSelectBuildingFloor: (buildingCode: BuildingCode, floor?: CampusFloor) => void;
  onSelectDevice: (deviceId: string) => void;
  onSelectIncident: (incidentId: string) => void;
  onAcknowledgeIncident: (incidentId: string, owner: string, note: string) => Promise<void>;
  onClearIncidentAck: (incidentId: string) => Promise<void>;
  onConfigureAi: () => void;
}

function floorButtonTone(status: DeviceStatus): string {
  if (status === "down") {
    return "border-red-200 bg-red-50 text-red-700 hover:bg-red-100/70";
  }
  if (status === "degraded") {
    return "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100/70";
  }
  return "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/70";
}

function CornerTicks() {
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1.5 left-1.5 h-2 w-2 border-t border-l border-slate-300/80"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-1.5 right-1.5 h-2 w-2 border-b border-r border-slate-300/80"
      />
    </>
  );
}

export function OverviewView({
  overview,
  onNavigateTab,
  onFilterDevicesByStatus,
  onSelectBuildingFloor,
  onSelectDevice,
  onSelectIncident,
  onAcknowledgeIncident,
  onClearIncidentAck,
  onConfigureAi,
}: OverviewViewProps) {
  const [ackTarget, setAckTarget] = useState<AiIncident | null>(null);
  const topInc = overview.topIncident;
  const aiOnline =
    overview.aiGateway.enabled &&
    overview.aiGateway.status === "online" &&
    overview.aiGateway.target !== "none";

  return (
    <div className="space-y-8">
      {/* Top KPI strip */}
      <section aria-label="Network summary metrics">
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("all")}
            className="relative text-left rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition-colors"
          >
            <CornerTicks />
            <p className="text-xs font-medium text-slate-500">Total Devices</p>
            <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
              {overview.totalDevices}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {overview.maintenanceCount > 0
                ? `${overview.maintenanceCount} in maintenance`
                : "Phase 1 monitored"}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("up")}
            className="relative text-left rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-emerald-300 transition-colors"
          >
            <CornerTicks />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Up</p>
              <span className="text-[11px] font-medium text-emerald-700">Nominal</span>
            </div>
            <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-[#10b981]">
              {overview.upCount}
            </p>
            <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
              0% packet loss
            </p>
          </button>

          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("degraded")}
            className="relative text-left rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-amber-300 transition-colors"
          >
            <CornerTicks />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Degraded</p>
              <span className="text-[11px] font-medium text-amber-700">Warning</span>
            </div>
            <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-[#f59e0b]">
              {overview.degradedCount}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">High RTT / loss</p>
          </button>

          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("down")}
            className="relative text-left rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-red-300 transition-colors"
          >
            <CornerTicks />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Down</p>
              <span className="text-[11px] font-medium text-red-700">Root Outage</span>
            </div>
            <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-[#ef4444]">
              {overview.downCount}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {overview.unreachableCount > 0
                ? `${overview.unreachableCount} child unreachable`
                : "100% ICMP timeout"}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab("devices")}
            className="relative text-left rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 transition-colors"
          >
            <CornerTicks />
            <p className="text-xs font-medium text-slate-500">Avg RTT</p>
            <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
              {overview.avgRttMs}
              <span className="ml-1 text-xs font-normal text-slate-500">ms</span>
            </p>
            <p className="mt-1.5 text-xs text-slate-500">Across reachable nodes</p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab("ai-diagnostics")}
            className="relative text-left rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 transition-colors"
          >
            <CornerTicks />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Active Alerts</p>
              <span className="text-[11px] font-medium text-slate-600">
                {aiOnline ? "AI Assisted" : "Standalone"}
              </span>
            </div>
            <p className="mt-2.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
              {overview.activeAlertsCount}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {overview.suppressedAlertsCount > 0
                ? `${overview.suppressedAlertsCount} suppressed`
                : "Root incidents open"}
            </p>
          </button>
        </div>
      </section>

      {/* Affected Buildings quick-jump strip */}
      <section
        aria-label="Affected buildings quick jump"
        className="rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Campus Building &amp; Floor Health
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select a building or floor pill to inspect 3D placement and switch telemetry
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("campus-map")}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 whitespace-nowrap"
          >
            <span>Open Campus Map</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5">
          {overview.buildings.map((b) => (
            <div
              key={b.buildingCode}
              className="rounded-md border border-slate-200 bg-slate-50/50 p-3.5 flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectBuildingFloor(b.buildingCode)}
                  className="text-left group min-w-0"
                >
                  <p className="text-xs font-semibold text-slate-900 group-hover:text-sky-700 transition-colors truncate">
                    {b.building}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                    {b.buildingCode.toUpperCase()} · {b.deviceCount} switches
                  </p>
                </button>
                <StatusLabel status={b.status} compact />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {b.floors.map((fl) => (
                  <button
                    key={fl.floor}
                    type="button"
                    onClick={() => onSelectBuildingFloor(b.buildingCode, fl.floor)}
                    title={`${b.building} Level ${fl.floor}: ${fl.upCount} up, ${fl.degradedCount} degraded, ${fl.downCount} down, ${fl.unreachableCount} unreachable`}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors whitespace-nowrap ${floorButtonTone(fl.status)}`}
                  >
                    <span>L{fl.floor}</span>
                    {fl.downCount > 0 && <span>· {fl.downCount} down</span>}
                    {fl.downCount === 0 && fl.unreachableCount > 0 && (
                      <span>· {fl.unreachableCount} unreach</span>
                    )}
                    {fl.downCount === 0 && fl.unreachableCount === 0 && fl.degradedCount > 0 && (
                      <span>· {fl.degradedCount} deg</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Main 2-column split: Recent State Changes Feed + Top Incident Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Recent State Changes / ICMP Alert Feed */}
        <section
          aria-label="Recent state changes and ICMP alerts"
          className="lg:col-span-7 rounded-lg border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col"
        >
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Recent State Changes &amp; ICMP Alerts
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                30s ICMP probe transitions with soft/hard retries and flapping detection
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
              {overview.recentStateChanges.length} events
            </span>
          </div>

          <div className="divide-y divide-slate-100 flex-1">
            {overview.recentStateChanges.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectDevice(ev.deviceId)}
                className="w-full px-5 py-3.5 text-left hover:bg-slate-50/90 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {ev.hostname}
                    </span>
                    <DeviceStateBadges
                      effectiveStatus={ev.newStatus}
                      stateType={ev.stateType}
                      retryCount={ev.retryCount}
                      isFlapping={Boolean(ev.isFlapping)}
                    />
                    <span className="text-xs text-slate-500">
                      {ev.building} · Level {ev.floor}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{ev.message}</p>
                </div>

                <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1.5 shrink-0">
                  <StatusLabel status={ev.newStatus} compact />
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {formatClock(ev.timestamp)}
                    {ev.latencyMs !== null ? ` · ${ev.latencyMs} ms` : " · timeout"}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Right: Top Incident Card (Standalone-First + Optional AI) */}
        <section
          aria-label="Top active incident"
          className={`lg:col-span-5 rounded-lg border bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between transition-opacity ${
            topInc?.acknowledgement?.acknowledged
              ? "border-slate-200 opacity-90"
              : "border-slate-200"
          }`}
        >
          {topInc ? (
            <>
              <div>
                <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                  <div className="flex items-center gap-2">
                    <Bot className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-slate-900">
                      {aiOnline ? "Top AI Diagnostic Incident" : "Top Active Incident"}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {topInc.acknowledgement?.acknowledged && (
                      <StatusLabel status="acknowledged" compact />
                    )}
                    <StatusLabel
                      status={topInc.acknowledgement?.acknowledged ? "disabled" : topInc.severity}
                      label={
                        topInc.acknowledgement?.acknowledged
                          ? topInc.severity === "critical"
                            ? "Critical (Muted)"
                            : "Warning (Muted)"
                          : undefined
                      }
                      compact
                    />
                  </div>
                </div>

                <div className="p-5 space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">
                        {topInc.id} · {formatClock(topInc.createdAt)}
                      </span>
                      {topInc.confidence !== undefined && (
                        <span className="font-mono tabular-nums text-sky-700 font-medium">
                          {topInc.confidence}% confidence
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 leading-snug">
                      {topInc.title}
                    </h3>
                    <p className="font-mono text-xs text-slate-500">
                      Root: {topInc.rootCauseHostname}
                      {topInc.suppressedChildHostnames.length > 0 &&
                        ` · ${topInc.suppressedChildHostnames.length} downstream suppressed`}
                    </p>
                  </div>

                  {topInc.acknowledgement?.acknowledged && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-700 truncate">
                        <span className="font-medium">Ack&apos;d by {topInc.acknowledgement.owner}:</span>{" "}
                        {topInc.acknowledgement.note}
                      </span>
                      <button
                        type="button"
                        onClick={() => void onClearIncidentAck(topInc.id)}
                        className="text-[11px] font-medium text-slate-500 hover:text-slate-900 shrink-0"
                      >
                        Clear
                      </button>
                    </div>
                  )}

                  {topInc.suppressedChildHostnames.length > 0 && (
                    <div className="rounded-md border border-slate-200 bg-slate-50/80 px-3 py-2.5 space-y-1">
                      <p className="text-[11px] font-medium text-slate-700 flex items-center gap-1.5">
                        <GitBranch className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                        Parent–child alert suppression active ({topInc.suppressedChildHostnames.length} unreachable)
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 leading-relaxed">
                        {topInc.suppressedChildHostnames.join(", ")}
                      </p>
                    </div>
                  )}

                  <div className="space-y-1.5 border-t border-slate-100 pt-3.5">
                    <p className="text-xs font-medium text-slate-700">
                      Deterministic ICMP / SSH Summary
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {topInc.deterministicSummary}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 pt-0.5">
                      {topInc.interfaceErrorsSummary}
                    </p>
                  </div>

                  {/* Optional AI Gateway Section vs Standalone Note */}
                  {topInc.aiHypothesis ? (
                    <>
                      <div className="space-y-1.5 border-t border-slate-100 pt-3.5">
                        <p className="text-xs font-medium text-sky-700">AI Root-Cause Hypothesis</p>
                        <p className="text-xs text-slate-800 leading-relaxed">
                          {topInc.aiHypothesis}
                        </p>
                      </div>

                      {topInc.suggestedChecks && topInc.suggestedChecks.length > 0 && (
                        <div className="space-y-2 border-t border-slate-100 pt-3.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-700 flex items-center gap-1.5">
                              <Terminal className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                              Suggested read-only SSH checks
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {topInc.suggestedChecks.length} commands
                            </span>
                          </div>
                          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-[11px] text-slate-800 space-y-1">
                            {topInc.suggestedChecks.slice(0, 2).map((chk) => (
                              <div key={chk.command} className="truncate">
                                <span className="text-slate-400">{chk.targetHostname}# </span>
                                <span>{chk.command}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="rounded-md border border-slate-200 bg-slate-50/75 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-slate-500">
                        AI summary unavailable in standalone mode — core rule telemetry active
                      </p>
                      <button
                        type="button"
                        onClick={onConfigureAi}
                        className="text-xs font-medium text-slate-800 underline underline-offset-2 hover:text-slate-950 whitespace-nowrap"
                      >
                        Configure AI
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-slate-600 flex items-center gap-1.5">
                        <Lock className="h-3 w-3 text-slate-400 shrink-0" aria-hidden="true" />
                        Phase 3 remediation (locked)
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 truncate mt-0.5">
                        {topInc.remediationPlaceholder.command}
                      </p>
                    </div>
                    <StatusLabel status="locked" compact />
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                {!topInc.acknowledgement?.acknowledged ? (
                  <button
                    type="button"
                    onClick={() => setAckTarget(topInc)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>Acknowledge</span>
                  </button>
                ) : (
                  <span className="text-xs text-slate-500">Alert acknowledged</span>
                )}
                <button
                  type="button"
                  onClick={() => onSelectIncident(topInc.id)}
                  className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Open Incidents</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </>
          ) : (
            <div className="p-6 text-xs text-slate-500">
              No active incidents. All monitored switches are nominal or in scheduled maintenance.
            </div>
          )}
        </section>
      </div>

      {/* Collector Pipeline Overview Strip */}
      <section
        aria-label="Collector pipeline status"
        className="rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Collector &amp; Phase Architecture Status
          </h2>
          <span className="font-mono text-xs text-slate-500">
            Last poll {formatClock(overview.lastPollIso)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {overview.collectors.map((col) => (
            <div
              key={col.id}
              className="rounded-md border border-slate-200 bg-slate-50/50 p-3.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 truncate">{col.name}</p>
                <StatusLabel
                  status={
                    col.state === "active"
                      ? "up"
                      : col.state === "mock"
                        ? "mock"
                        : col.state === "locked"
                          ? "locked"
                          : "disabled"
                  }
                  label={
                    col.state === "active"
                      ? "Active"
                      : col.state === "mock"
                        ? "Mock"
                        : col.state === "locked"
                          ? "Locked"
                          : "Standalone"
                  }
                  compact
                />
              </div>
              <p className="font-mono text-[11px] text-slate-700">{col.hardwareOrMode}</p>
              <p className="text-[11px] text-slate-500 leading-relaxed">{col.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {ackTarget && (
        <AcknowledgeModal
          targetLabel={`${ackTarget.id} · ${ackTarget.rootCauseHostname}`}
          onConfirm={(owner, note) => onAcknowledgeIncident(ackTarget.id, owner, note)}
          onClose={() => setAckTarget(null)}
        />
      )}
    </div>
  );
}
