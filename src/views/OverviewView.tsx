import { floorLabel, floorShort } from "../utils/hostnameParser";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, ShieldCheck, Sparkles } from "lucide-react";
import { AcknowledgeModal } from "../components/AcknowledgeModal";
import { useAppInfo } from "../components/AppContext";
import { ActionError, useAction } from "../hooks/useAction";
import { DeviceStateBadges, StatusLabel } from "../components/StatusLabel";
import { CampusLatencyAreaChart } from "../components/TelemetryCharts";
import { TopologyMiniPreview } from "../components/TopologyMiniPreview";
import type {
  BuildingCode,
  CampusFloor,
  DeviceStatus,
  NavTab,
  OverviewSummary,
  SwitchDevice,
} from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";

interface OverviewViewProps {
  overview: OverviewSummary;
  devices: SwitchDevice[];
  onNavigateTab: (tab: NavTab) => void;
  onOpenTopologyBuilding?: (buildingCode: BuildingCode) => void;
  onFilterDevicesByStatus: (status: DeviceStatus | "all") => void;
  onSelectBuildingFloor: (buildingCode: BuildingCode, floor?: CampusFloor) => void;
  onSelectDevice: (deviceId: string) => void;
  onSelectIncident: (incidentId: string) => void;
  onAcknowledgeIncident: (incidentId: string, owner: string, note: string) => Promise<void>;
  onClearIncidentAck: (incidentId: string) => Promise<void>;
  onConfigureAi: () => void;
  isLiveStream?: boolean;
}

const STATUS_RANK: Record<DeviceStatus | "unknown", number> = {
  down: 0,
  degraded: 1,
  unknown: 2,
  up: 3,
};

export function OverviewView({
  overview,
  devices,
  onNavigateTab,
  onOpenTopologyBuilding,
  onFilterDevicesByStatus,
  onSelectBuildingFloor,
  onSelectDevice,
  onSelectIncident,
  onAcknowledgeIncident,
  onClearIncidentAck,
  onConfigureAi,
  isLiveStream = false,
}: OverviewViewProps) {
  /** The incident the dialog was opened for: the top one can change while it is open */
  const [ackTarget, setAckTarget] = useState<{ id: string; hostname: string } | null>(null);
  const { canOperate } = useAppInfo();
  const action = useAction();
  const [rttFlashKey, setRttFlashKey] = useState(0);
  const nowMs = Date.now();

  useEffect(() => {
    setRttFlashKey((k) => k + 1);
  }, [overview.lastPollIso]);

  const notChecked = devices.filter((d) => d.effectiveStatus === "unknown").length;
  const prepared = devices.filter((d) => d.effectiveStatus === "prepared").length;

  const topInc = overview.topIncident;
  const topDevice = useMemo(
    () => (topInc ? devices.find((d) => d.id === topInc.rootCauseDeviceId) ?? null : null),
    [devices, topInc],
  );

  const aiOnline =
    overview.aiGateway.enabled &&
    overview.aiGateway.status === "online" &&
    overview.aiGateway.target !== "none";

  const sortedBuildings = useMemo(
    () => [...overview.buildings].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]),
    [overview.buildings],
  );

  return (
    <div className="space-y-4">
      {/* 1. Quiet Discovery Notice (only when pending > 0) */}
      {overview.pendingDiscoveryCount > 0 && (
        <div className="rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-1.5 w-1.5 rounded-full bg-[#fcbd1c] shrink-0 nodeus-status-degraded" aria-hidden="true" />
            <p className="text-[13px] text-[#21201e] truncate">
              <span className="font-semibold tabular-nums">
                {overview.pendingDiscoveryCount}
              </span>{" "}
              new {overview.pendingDiscoveryCount === 1 ? "device" : "devices"} awaiting placement
              approval
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("discovery")}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs font-medium text-[#21201e] hover:bg-[#f0f0f1] hover:border-[#c4c4ca] transition-colors whitespace-nowrap shrink-0"
          >
            <span>Review Queue</span>
            <ArrowRight className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 2. Unified Single-Row KPI Status Strip */}
      <section
        aria-label="Fleet summary"
        className="rounded-xl border border-[#d7d7db] bg-white nodeus-card-depth overflow-hidden"
        style={{ animationDelay: "30ms" }}
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#d7d7db]">
          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("all")}
            className="flex flex-col items-start text-left px-4 py-3.5 hover:bg-[#f0f0f1] transition-colors border-r sm:border-r-0 border-[#d7d7db]"
          >
            <p className="text-[11px] font-medium text-[#6e6a62]">Total Fleet</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#21201e]">
              <span key={overview.totalDevices} className="inline-block nodeus-rise">{overview.totalDevices}</span>
            </p>
            {notChecked + prepared > 0 && (
              <p className="text-[10px] text-[#6e6a62]">
                {[notChecked && `${notChecked} not checked`, prepared && `${prepared} ready to deploy`]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </button>

          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("up")}
            className="flex flex-col items-start text-left px-4 py-3.5 hover:bg-[#f0f0f1] transition-colors"
          >
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-[#6e6a62]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#059669] nodeus-beat" aria-hidden="true" />
              Up
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#21201e]">
              <span key={overview.upCount} className="inline-block nodeus-rise">{overview.upCount}</span>
            </p>
          </button>

          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("degraded")}
            className="flex flex-col items-start text-left px-4 py-3.5 hover:bg-[#f0f0f1] transition-colors border-r sm:border-r-0 border-[#d7d7db]"
          >
            <p className="text-[11px] font-medium text-[#6e6a62]">Degraded</p>
            <p
              className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                overview.degradedCount > 0 ? "text-[#b45309]" : "text-[#21201e]"
              }`}
            >
              <span key={overview.degradedCount} className="inline-block nodeus-rise">{overview.degradedCount}</span>
            </p>
          </button>

          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("down")}
            className="flex flex-col items-start text-left px-4 py-3.5 hover:bg-[#f0f0f1] transition-colors lg:border-t-0"
          >
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-[#6e6a62]">
              {overview.downCount > 0 && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#dc2626] nodeus-beat nodeus-beat-fast" aria-hidden="true" />
              )}
              Down
            </p>
            <p
              className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                overview.downCount > 0 ? "text-[#dc2626]" : "text-[#21201e]"
              }`}
            >
              <span key={overview.downCount} className="inline-block nodeus-rise">{overview.downCount}</span>
            </p>
          </button>

          <button
            type="button"
            onClick={() => onFilterDevicesByStatus("all")}
            className="flex flex-col items-start text-left px-4 py-3.5 hover:bg-[#f0f0f1] transition-colors border-r sm:border-r-0 sm:border-t lg:border-t-0 border-[#d7d7db]"
          >
            <p className="text-[11px] font-medium text-[#6e6a62]">Avg RTT</p>
            <p
              key={rttFlashKey}
              className="mt-1 inline-block font-mono text-2xl font-semibold tabular-nums text-[#21201e] nodeus-value-flash"
            >
              {overview.avgRttMs ?? "—"}
              {overview.avgRttMs !== null && (
                <span className="ml-0.5 text-xs font-medium text-[#6e6a62]">ms</span>
              )}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab("ai-diagnostics")}
            className="flex flex-col items-start text-left px-4 py-3.5 hover:bg-[#f0f0f1] transition-colors sm:border-t lg:border-t-0 border-[#d7d7db]"
          >
            <p className="text-[11px] font-medium text-[#6e6a62]">Open Alerts</p>
            <p
              className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                overview.activeAlertsCount > 0 ? "text-[#dc2626]" : "text-[#21201e]"
              }`}
            >
              <span key={overview.activeAlertsCount} className="inline-block nodeus-rise">{overview.activeAlertsCount}</span>
            </p>
          </button>
        </div>
      </section>

      {/* 3. Row 1 — 70 : 30 Split: Campus Topology Mini Preview + Campus Latency & Loss */}
      <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)] gap-4">
        <div
          className="rounded-xl border border-[#d7d7db] bg-white nodeus-card-depth hover:border-[#c4c4ca] transition-colors flex flex-col overflow-hidden"
          style={{ animationDelay: "60ms" }}
        >
          <div className="px-5 py-3.5 border-b border-[#d7d7db] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#21201e]">Campus Topology</h2>
              <p className="text-[11px] text-[#6e6a62]">Core and buildings, problems first</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab("topology")}
              className="inline-flex items-center gap-1 rounded-full border border-[#d7d7db] bg-white px-3 py-1 text-[11px] font-medium text-[#54514b] hover:text-[#21201e] hover:border-[#c4c4ca] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Open Topology</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
          <div className="px-3 py-3 sm:px-4 flex-1 flex items-center">
            <TopologyMiniPreview
              devices={devices}
              buildings={sortedBuildings}
              onOpenTopology={() => onNavigateTab("topology")}
              onSelectBuilding={(code) => {
                if (onOpenTopologyBuilding) {
                  onOpenTopologyBuilding(code);
                } else {
                  onNavigateTab("topology");
                }
              }}
            />
          </div>
        </div>

        <div
          className="rounded-xl border border-[#d7d7db] bg-white nodeus-card-depth p-5 flex flex-col justify-between gap-2"
          style={{ animationDelay: "90ms" }}
        >
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#21201e]">Campus Latency &amp; Loss</h2>
              {isLiveStream && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d7d7db] bg-[#f0f0f1] px-2 py-0.5 font-mono text-[10px] font-medium text-[#54514b]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#059669] nodeus-beat" aria-hidden="true" />
                  Live
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono text-[#6e6a62] flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1">
                <span className="h-[2px] w-2.5 bg-[#21201e] rounded-full" />
                P95
              </span>
              <span aria-hidden="true" className="text-[#c4c4ca]">·</span>
              <span className="inline-flex items-center gap-1">
                <span className="h-[2px] w-2.5 bg-[#fcbd1c] rounded-full" />
                Avg
              </span>
              <span aria-hidden="true" className="text-[#c4c4ca]">·</span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-[#dc2626]/75" />
                Loss
              </span>
            </p>
          </div>
          <CampusLatencyAreaChart points={overview.latencySeries24h} compact />
        </div>
      </section>

      {/* 4. Row 2 — 50 : 50 Split: Buildings & Floors + Top Incident */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div
          className="rounded-xl border border-[#d7d7db] bg-white nodeus-card-depth overflow-hidden"
          style={{ animationDelay: "120ms" }}
        >
          <div className="border-b border-[#d7d7db] px-5 py-3.5 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#21201e]">Buildings &amp; Floors</h2>
            <span className="text-[11px] font-mono text-[#6e6a62] tabular-nums">
              {sortedBuildings.length} buildings
            </span>
          </div>
          <div className="nodeus-stagger divide-y divide-[#d7d7db]">
            {sortedBuildings.map((b) => {
              const totalCount =
                devices.filter((d) => d.location.buildingCode === b.buildingCode).length ||
                b.floors.reduce((s, f) => s + f.deviceCount, 0);
              const dotClass =
                b.status === "down"
                  ? "bg-[#dc2626] nodeus-beat-fast"
                  : b.status === "degraded"
                    ? "bg-[#d97706] nodeus-status-degraded"
                    : b.status === "unknown"
                      ? "bg-[#9a968e]"
                      : "bg-[#059669]";

              return (
                <div
                  key={b.buildingCode}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-[#f0f0f1] transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 nodeus-beat ${dotClass}`}
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      onClick={() => onSelectBuildingFloor(b.buildingCode)}
                      className="text-[13px] font-medium text-[#21201e] hover:underline whitespace-nowrap"
                    >
                      {b.building}
                    </button>
                    <span className="text-[11px] font-mono text-[#6e6a62] tabular-nums whitespace-nowrap">
                      {totalCount} {totalCount === 1 ? "switch" : "switches"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {b.floors.map((f) => {
                      const cls =
                        f.status === "down"
                          ? "border-red-200 bg-red-50 text-[#b91c1c]"
                          : f.status === "degraded"
                            ? "border-amber-300/80 bg-amber-50 text-[#b45309]"
                            : f.status === "unknown"
                            ? "border-dashed border-[#c4c4ca] bg-white text-[#6e6a62] hover:border-[#6e6a62]"
                            : "border-[#d7d7db] bg-[#e9e9eb] text-[#54514b] hover:border-[#c4c4ca]";
                      return (
                        <button
                          key={f.floor}
                          type="button"
                          onClick={() => onSelectBuildingFloor(b.buildingCode, f.floor)}
                          title={`${b.building} ${floorLabel(f.floor)}: ${f.deviceCount} ${f.deviceCount === 1 ? "switch" : "switches"}${f.status === "unknown" ? ", not checked yet" : ""}`}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${cls}`}
                        >
                          {floorShort(f.floor)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div
          className="rounded-xl border border-[#d7d7db] bg-white nodeus-card-depth flex flex-col overflow-hidden"
          style={{ animationDelay: "150ms" }}
        >
          <div className="border-b border-[#d7d7db] px-5 py-3.5 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#21201e]">Top Incident</h2>
            {topInc && <StatusLabel status={topInc.severity} compact />}
          </div>

          {topInc ? (
            <div className="p-5 flex-1 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <p className="text-sm font-semibold text-[#21201e] leading-snug">
                  {topInc.title}
                </p>
                <p className="font-mono text-[11px] text-[#6e6a62] tabular-nums">
                  <span className="text-[#21201e] font-medium">{topInc.rootCauseHostname}</span>
                  {topDevice?.ip ? (
                    <>
                      {" · "}
                      <span>{topDevice.ip}</span>
                    </>
                  ) : null}
                  {" · "}
                  <span>{formatRelativeTime(topInc.createdAt, nowMs)}</span>
                </p>
                <p className="text-xs text-[#54514b] leading-relaxed">
                  {topInc.deterministicSummary}
                </p>

                {aiOnline && topInc.aiHypothesis ? (
                  <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-950">
                    <span className="inline-flex items-center gap-1 font-semibold mr-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-[#0284c7]" aria-hidden="true" />
                      AI ({topInc.confidence}%):
                    </span>
                    {topInc.aiHypothesis}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#6e6a62]">
                    {!aiOnline ? "AI is off. Rule checks still run." : canOperate ? "No AI answer yet. Open Incident Details to ask." : "No AI answer."}{" "}
                    {!aiOnline && (
                      <button
                        type="button"
                        onClick={onConfigureAi}
                        className="text-[#21201e] underline underline-offset-2 hover:text-[#54514b]"
                      >
                        Configure AI
                      </button>
                    )}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onSelectDevice(topInc.rootCauseDeviceId)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#21201e] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
                >
                  <span>Inspect Switch</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onSelectIncident(topInc.id)}
                  className="rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs font-medium text-[#54514b] hover:text-[#21201e] hover:bg-[#f0f0f1] transition-colors whitespace-nowrap"
                >
                  Incident Details
                </button>
                {!canOperate ? null : topInc.acknowledgement?.acknowledged ? (
                  <button
                    type="button"
                    onClick={() => void action.run(() => onClearIncidentAck(topInc.id))}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-3 py-1.5 text-xs font-medium text-[#21201e] hover:bg-[#d7d7db] transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#54514b]" aria-hidden="true" />
                    <span>Clear Ack</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAckTarget({ id: topInc.id, hostname: topInc.rootCauseHostname })}
                    className="rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs font-medium text-[#54514b] hover:text-[#21201e] hover:bg-[#f0f0f1] transition-colors whitespace-nowrap"
                  >
                    Acknowledge
                  </button>
                )}
              </div>
            </div>
          ) : devices.every((d) => ["up", "maintenance", "prepared"].includes(d.effectiveStatus)) &&
            devices.some((d) => d.effectiveStatus === "up") ? (
            <div className="p-5 flex items-center gap-2.5 text-xs text-[#54514b]">
              <ShieldCheck className="h-4 w-4 text-[#059669]" aria-hidden="true" />
              <span>All monitored campus nodes are healthy.</span>
            </div>
          ) : (
            <p className="p-5 text-xs text-[#54514b]">
              No incidents. Some devices are not checked yet or cannot be reached.
            </p>
          )}
          <div className="px-5 pb-3 empty:hidden">
            <ActionError error={action.error} />
          </div>
        </div>
      </section>

      {/* 5. Row 3 — Recent Changes (preserved with crisp hairline tokens) */}
      <section className="rounded-xl border border-[#d7d7db] bg-white nodeus-card-depth overflow-hidden">
        <div className="border-b border-[#d7d7db] px-5 py-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#21201e]">Recent Changes</h2>
          <button
            type="button"
            onClick={() => onNavigateTab("logs")}
            className="text-xs font-medium text-[#6e6a62] hover:text-[#21201e] transition-colors whitespace-nowrap"
          >
            View Logs →
          </button>
        </div>
        <div className="nodeus-stagger divide-y divide-[#d7d7db]">
          {overview.recentStateChanges.slice(0, 5).map((ev) => {
            const dev = devices.find((d) => d.id === ev.deviceId);
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectDevice(ev.deviceId)}
                className="w-full px-5 py-2.5 text-left flex flex-wrap items-center justify-between gap-3 hover:bg-[#f0f0f1] transition-colors"
              >
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  {ev.newStatus ? (
                    <StatusLabel status={ev.newStatus} compact past />
                  ) : (
                    <StatusLabel
                      status={ev.severity === "critical" || ev.severity === "warning" ? ev.severity : "disabled"}
                      label={ev.severity}
                      compact
                      past
                    />
                  )}
                  <span className="font-mono text-xs font-medium text-[#21201e] truncate">
                    {ev.hostname}
                  </span>
                  {dev && (
                    <DeviceStateBadges
                      effectiveStatus={dev.effectiveStatus}
                      stateType={dev.stateType}
                      retryCount={dev.retryCount}
                      isFlapping={dev.isFlapping}
                      acknowledged={Boolean(dev.acknowledgement?.acknowledged)}
                    />
                  )}
                  <span className="text-xs text-[#54514b] truncate">{ev.message}</span>
                </div>
                <span className="font-mono text-[11px] text-[#6e6a62] tabular-nums whitespace-nowrap">
                  {formatRelativeTime(ev.timestamp, nowMs)}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {ackTarget && (
        <AcknowledgeModal
          targetLabel={ackTarget.hostname}
          onConfirm={(owner, note) => onAcknowledgeIncident(ackTarget.id, owner, note)}
          onClose={() => setAckTarget(null)}
        />
      )}
    </div>
  );
}
