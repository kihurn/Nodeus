import { useEffect, useState } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Fan,
  FileDiff,
  GitBranch,
  Lock,
  MinusCircle,
  Play,
  Radio,
  Server,
  Terminal,
  Thermometer,
  Wrench,
  X,
} from "lucide-react";
import { dataService } from "../services/dataService";
import type {
  AiGatewayConfig,
  DriftFinding,
  SshTriggerType,
  SwitchConfigSnapshot,
  SwitchDevice,
} from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";
import { AcknowledgeModal } from "./AcknowledgeModal";
import { ConfigDiffViewer } from "./ConfigDiffViewer";
import { ProposeConfigModal } from "./ProposeConfigModal";
import { DeviceStateBadges, StatusLabel } from "./StatusLabel";
import { PingRttDetailChart, SnmpBandwidthChart } from "./TelemetryCharts";
import { UnreachableTracePanel } from "./UnreachableTracePanel";

type DrawerTab = "telemetry" | "ssh" | "config-drift" | "passive";

interface DeviceInspectorDrawerProps {
  device: SwitchDevice | null;
  parentHostname?: string;
  onClose: () => void;
  onRunDiagnostic: (deviceId: string) => Promise<void>;
  onToggleDeviceSnmp: (deviceId: string, enabled: boolean) => Promise<void>;
  onAcknowledgeDevice: (deviceId: string, owner: string, note: string) => Promise<void>;
  onClearDeviceAck: (deviceId: string) => Promise<void>;
  onToggleDeviceMaintenance: (
    deviceId: string,
    enabled: boolean,
    durationLabel?: string,
    reason?: string,
  ) => Promise<void>;
}

const TRIGGER_LABELS: Record<SshTriggerType, { label: string; tone: string }> = {
  routine: {
    label: "routine",
    tone: "text-slate-600 border-slate-200 bg-slate-100",
  },
  inventory: {
    label: "inventory",
    tone: "text-slate-600 border-slate-200 bg-slate-100",
  },
  event_ping_fail: {
    label: "event_ping_fail",
    tone: "text-amber-700 border-amber-200 bg-amber-50",
  },
  manual_diagnostic: {
    label: "manual_diagnostic",
    tone: "text-sky-700 border-sky-200 bg-sky-50",
  },
};

export function DeviceInspectorDrawer({
  device,
  parentHostname,
  onClose,
  onRunDiagnostic,
  onToggleDeviceSnmp,
  onAcknowledgeDevice,
  onClearDeviceAck,
  onToggleDeviceMaintenance,
}: DeviceInspectorDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>("telemetry");
  const [runningDiag, setRunningDiag] = useState(false);
  const [togglingSnmp, setTogglingSnmp] = useState(false);
  const [togglingMaint, setTogglingMaint] = useState(false);
  const [maintDuration, setMaintDuration] = useState("2h remaining");
  const [maintReason, setMaintReason] = useState("firmware upgrade");
  const [showAckModal, setShowAckModal] = useState(false);
  const [showTracePanel, setShowTracePanel] = useState(false);
  const [snapshot, setSnapshot] = useState<SwitchConfigSnapshot | null>(null);
  const [deviceDrifts, setDeviceDrifts] = useState<DriftFinding[]>([]);
  const [aiGateway, setAiGateway] = useState<AiGatewayConfig>(() => dataService.getAiGateway());
  const [proposeModalData, setProposeModalData] = useState<{
    title: string;
    summary: string;
    cliPreview: string[];
    rollbackPreview?: string[];
  } | null>(null);
  const [selectedCliIndex, setSelectedCliIndex] = useState(0);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  useEffect(() => {
    setSelectedCliIndex(0);
    setCopiedCmd(null);
    setShowAckModal(false);
    setProposeModalData(null);
    setShowTracePanel(
      device?.effectiveStatus === "down" ||
        device?.effectiveStatus === "unreachable" ||
        device?.effectiveStatus === "degraded",
    );
    setAiGateway(dataService.getAiGateway());
    if (device?.maintenance) {
      setMaintDuration(device.maintenance.durationLabel);
      setMaintReason(device.maintenance.reason);
    } else {
      setMaintDuration("2h remaining");
      setMaintReason("firmware upgrade");
    }
    if (!device) {
      setSnapshot(null);
      setDeviceDrifts([]);
      return;
    }
    let cancelled = false;
    void Promise.all([
      dataService.getConfigSnapshots(),
      dataService.getDriftFindings(),
    ]).then(([snaps, drifts]) => {
      if (cancelled) return;
      setSnapshot(snaps.find((s) => s.deviceId === device.id) ?? null);
      setDeviceDrifts(drifts.filter((d) => d.deviceId === device.id));
    });
    return () => {
      cancelled = true;
    };
  }, [device?.id, device?.maintenance, device?.effectiveStatus]);

  useEffect(() => {
    if (!device) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [device, onClose]);

  if (!device) return null;

  const nowMs = Date.now();
  const triggerMeta = TRIGGER_LABELS[device.ssh.lastTriggerType];
  const validLatencies = device.ping.history24
    .map((p) => p.latencyMs)
    .filter((v): v is number => v !== null);
  const avgRtt = validLatencies.length
    ? (validLatencies.reduce((s, v) => s + v, 0) / validLatencies.length).toFixed(1)
    : null;
  const maxRtt = validLatencies.length ? Math.max(...validLatencies).toFixed(1) : null;

  const activeCli = device.ssh.rawCliOutputs[selectedCliIndex] ?? device.ssh.rawCliOutputs[0];
  const isAck = Boolean(device.acknowledgement?.acknowledged);
  const isMaint = Boolean(device.maintenance?.enabled);

  const handleRunDiagnostic = async () => {
    setRunningDiag(true);
    try {
      await onRunDiagnostic(device.id);
    } finally {
      setRunningDiag(false);
    }
  };

  const handleSnmpToggle = async (next: boolean) => {
    setTogglingSnmp(true);
    try {
      await onToggleDeviceSnmp(device.id, next);
    } finally {
      setTogglingSnmp(false);
    }
  };

  const handleMaintToggle = async () => {
    setTogglingMaint(true);
    try {
      await onToggleDeviceMaintenance(device.id, !isMaint, maintDuration, maintReason);
    } finally {
      setTogglingMaint(false);
    }
  };

  const handleCopy = (text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedCmd(text);
    window.setTimeout(() => setCopiedCmd(null), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`Inspect ${device.hostname}`}
    >
      <div
        className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-3xl h-full bg-[#f8fafc] border-l border-slate-200 flex flex-col shadow-2xl">
        {/* Drawer Header */}
        <div className="border-b border-slate-200 px-6 py-4 space-y-3.5 bg-white">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-mono text-base font-semibold text-slate-900">
                  {device.hostname}
                </h2>
                <StatusLabel status={device.effectiveStatus} />
                <DeviceStateBadges
                  effectiveStatus={device.effectiveStatus}
                  stateType={device.stateType}
                  retryCount={device.retryCount}
                  isFlapping={device.isFlapping}
                  acknowledged={isAck}
                />
                <span className="font-mono text-xs text-slate-600">{device.ip}</span>
              </div>
              <p className="text-xs text-slate-500">
                {device.location.building} · Level {device.location.floor} · {device.location.room} ·{" "}
                <span className="font-mono text-slate-700">{device.location.mapNodeId}</span> ·{" "}
                <span className="capitalize text-slate-700">{device.role}</span>
                {parentHostname ? (
                  <>
                    {" "}
                    · Uplink <span className="font-mono text-slate-700">{parentHostname}</span>
                  </>
                ) : null}{" "}
                · {device.vendor} {device.model} ({device.osVersion})
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close device inspector"
              className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-900 hover:border-slate-300 transition-colors shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Operational Context Banners (Reachability Suppression / Maintenance / Ack) */}
          {device.unreachableParentHostname && (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex items-center gap-2">
              <GitBranch className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <span>
                Reachability suppressed: parent switch{" "}
                <span className="font-mono font-semibold">{device.unreachableParentHostname}</span>{" "}
                is Down. Duplicate Critical alerts are muted.
              </span>
            </div>
          )}

          {device.acknowledgement?.acknowledged && (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex items-center justify-between gap-2">
              <span className="text-slate-700">
                <span className="font-semibold">Ack&apos;d by {device.acknowledgement.owner}:</span>{" "}
                {device.acknowledgement.note}
              </span>
              <button
                type="button"
                onClick={() => void onClearDeviceAck(device.id)}
                className="text-[11px] font-medium text-slate-500 hover:text-slate-900 shrink-0"
              >
                Clear Ack
              </button>
            </div>
          )}

          {/* Separate Polling Tier Timestamps + Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <div>
                <span className="text-slate-500">Last Ping: </span>
                <span className="font-mono font-medium text-emerald-700 tabular-nums">
                  {formatRelativeTime(device.ping.lastPolledAt, nowMs)}
                </span>
              </div>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">|</span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Last SSH (Routine): </span>
                <span className="font-mono font-medium text-slate-800 tabular-nums">
                  {formatRelativeTime(device.ssh.lastRoutinePollAt, nowMs)}
                </span>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${triggerMeta.tone}`}
                >
                  {triggerMeta.label}
                </span>
              </div>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">|</span>
              <div>
                <span className="text-slate-500">Last Inventory: </span>
                <span className="font-mono text-slate-700 tabular-nums">
                  {formatRelativeTime(device.ssh.lastInventoryPollAt, nowMs)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(device.effectiveStatus === "down" || device.effectiveStatus === "degraded") &&
                !isAck && (
                  <button
                    type="button"
                    onClick={() => setShowAckModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>Acknowledge</span>
                  </button>
                )}

              {/* Quick Maintenance toggle */}
              <button
                type="button"
                disabled={togglingMaint}
                onClick={() => void handleMaintToggle()}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  isMaint
                    ? "border-slate-300 bg-slate-200/80 text-slate-900"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Wrench className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>{isMaint ? "Exit Maintenance" : "Maintenance"}</span>
              </button>

              {/* Per-device SNMPv3 toggle */}
              <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                <span className="text-[11px] font-medium text-slate-700 whitespace-nowrap">
                  SNMPv3
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={device.capabilities.snmpEnabled}
                  aria-label="Toggle SNMPv3 for this device"
                  disabled={togglingSnmp}
                  onClick={() => void handleSnmpToggle(!device.capabilities.snmpEnabled)}
                  className={`relative inline-flex h-4.5 w-8.5 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                    device.capabilities.snmpEnabled
                      ? "border-emerald-500 bg-[#10b981]"
                      : "border-slate-300 bg-slate-200"
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-2xs transition-transform ${
                      device.capabilities.snmpEnabled ? "translate-x-4.5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowTracePanel((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showTracePanel
                    ? "border-slate-900 bg-slate-100 text-slate-900"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <GitBranch className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>{showTracePanel ? "Hide Trace" : "Trace / Diagnose"}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleRunDiagnostic()}
                disabled={runningDiag}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Play className={`h-3 w-3 ${runningDiag ? "animate-spin" : ""}`} aria-hidden="true" />
                <span>{runningDiag ? "Running SSH..." : "Run Diagnostic"}</span>
              </button>
            </div>
          </div>

          {/* Maintenance detail bar when active or editing */}
          {isMaint && device.maintenance && (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-700">
                <span className="h-2 w-2 rounded-full bg-[#64748b] shrink-0" aria-hidden="true" />
                <span className="font-medium">Maintenance window active:</span>
                <span className="font-mono text-slate-600">
                  {device.maintenance.durationLabel} — {device.maintenance.reason}
                </span>
              </div>
              <span className="text-[11px] text-slate-500">Alerts suppressed</span>
            </div>
          )}

          {/* Drawer Tabs */}
          <div className="flex flex-wrap items-center gap-1 pt-1" role="tablist" aria-label="Device inspector sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "telemetry"}
              onClick={() => setActiveTab("telemetry")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === "telemetry"
                  ? "bg-slate-100 text-slate-900 border border-slate-200"
                  : "text-slate-500 hover:text-slate-900 border border-transparent"
              }`}
            >
              <Activity className="h-3.5 w-3.5 text-[#10b981]" aria-hidden="true" />
              <span>Ping &amp; Telemetry</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "ssh"}
              onClick={() => setActiveTab("ssh")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === "ssh"
                  ? "bg-slate-100 text-slate-900 border border-slate-200"
                  : "text-slate-500 hover:text-slate-900 border border-transparent"
              }`}
            >
              <Terminal className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
              <span>Read-Only SSH</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "config-drift"}
              onClick={() => setActiveTab("config-drift")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === "config-drift"
                  ? "bg-slate-100 text-slate-900 border border-slate-200"
                  : "text-slate-500 hover:text-slate-900 border border-transparent"
              }`}
            >
              <FileDiff className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
              <span>Config &amp; Drift</span>
              {deviceDrifts.length > 0 && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                  {deviceDrifts.length}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "passive"}
              onClick={() => setActiveTab("passive")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === "passive"
                  ? "bg-slate-100 text-slate-900 border border-slate-200"
                  : "text-slate-500 hover:text-slate-900 border border-transparent"
              }`}
            >
              <MinusCircle className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>Passive Logs / Traps (Phase 2)</span>
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {showTracePanel && (
            <UnreachableTracePanel
              deviceId={device.id}
              aiGateway={aiGateway}
              compact
            />
          )}
          {activeTab === "telemetry" && (
            <>
              {/* Scheduled Maintenance Configuration */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Scheduled Maintenance / Downtime Mute
                    </h3>
                    <p className="text-xs text-slate-500">
                      Suppress alerts and show a muted slate status dot during planned switch work
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={togglingMaint}
                    onClick={() => void handleMaintToggle()}
                    className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      isMaint
                        ? "border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200"
                        : "border-slate-900 bg-slate-900 text-white hover:bg-slate-800"
                    }`}
                  >
                    {isMaint ? "Disable Maintenance" : "Enable Maintenance"}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Duration Label
                    </label>
                    <input
                      type="text"
                      value={maintDuration}
                      onChange={(e) => setMaintDuration(e.target.value)}
                      placeholder="2h remaining"
                      className="w-full rounded-md border border-slate-200 bg-slate-50/75 px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-slate-400 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Reason
                    </label>
                    <input
                      type="text"
                      value={maintReason}
                      onChange={(e) => setMaintReason(e.target.value)}
                      placeholder="firmware upgrade"
                      className="w-full rounded-md border border-slate-200 bg-slate-50/75 px-2.5 py-1.5 text-xs text-slate-800 focus:border-slate-400 focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* ICMP 30-60s RTT & Loss Card */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      ICMP Reachability &amp; RTT History
                    </h3>
                    <p className="text-xs text-slate-500">
                      {device.ping.intervalSeconds}s probe interval · Last polled{" "}
                      <span className="font-mono text-slate-700">
                        {formatRelativeTime(device.ping.lastPolledAt, nowMs)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
                    <div>
                      <span className="text-slate-500">Current: </span>
                      <span className="text-slate-900 font-semibold">
                        {device.ping.latencyMs !== null ? `${device.ping.latencyMs} ms` : "timeout"}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Avg: </span>
                      <span className="text-slate-700">{avgRtt ? `${avgRtt} ms` : "—"}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Peak: </span>
                      <span className="text-slate-700">{maxRtt ? `${maxRtt} ms` : "—"}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Loss: </span>
                      <span
                        className={
                          device.ping.packetLossPct > 0
                            ? "text-red-600 font-semibold"
                            : "text-emerald-700 font-medium"
                        }
                      >
                        {device.ping.packetLossPct}%
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3">
                  <PingRttDetailChart points={device.ping.history24} status={device.ping.status} />
                </div>
              </section>

              {/* Extended Telemetry (SNMPv3) */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Extended Telemetry (SNMPv3)
                      </h3>
                      <StatusLabel
                        status={device.capabilities.snmpEnabled ? "up" : "disabled"}
                        label={device.capabilities.snmpEnabled ? "SNMPv3 Active" : "Disabled"}
                        compact
                      />
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {device.capabilities.snmpEnabled
                        ? "High-resolution IF-MIB bandwidth, chassis sensors, and SFP+ DOM optics"
                        : "Phase 1 default uses ICMP + Read-Only SSH only (zero switch config required)"}
                    </p>
                  </div>

                  {!device.capabilities.snmpEnabled && (
                    <button
                      type="button"
                      disabled={togglingSnmp}
                      onClick={() => void handleSnmpToggle(true)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap"
                    >
                      <Radio className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                      <span>Enable SNMPv3 to unlock</span>
                    </button>
                  )}
                </div>

                {!device.capabilities.snmpEnabled || !device.snmp ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/70 p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-slate-700">
                        <span className="text-xs font-medium">Bandwidth / Traffic</span>
                        <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Ingress &amp; egress Mbps counter curves locked. Enable SNMPv3 to unlock.
                      </p>
                    </div>

                    <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/70 p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-slate-700">
                        <span className="text-xs font-medium">PSU / Fan / Temp Sensors</span>
                        <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Chassis thermal, fan RPM, and redundant PSU health locked. Enable SNMPv3 to unlock.
                      </p>
                    </div>

                    <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/70 p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-slate-700">
                        <span className="text-xs font-medium">Optical DOM (dBm)</span>
                        <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Per-port SFP+ Rx/Tx optical power thresholds locked. Enable SNMPv3 to unlock.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800">
                          Aggregate Switch Throughput (Mbps)
                        </span>
                        <div className="flex items-center gap-4 font-mono text-[11px] tabular-nums">
                          <span className="text-sky-700 font-medium">
                            In: {device.snmp.bandwidthInMbps[device.snmp.bandwidthInMbps.length - 1]} Mbps
                          </span>
                          <span className="text-emerald-700 font-medium">
                            Out: {device.snmp.bandwidthOutMbps[device.snmp.bandwidthOutMbps.length - 1]} Mbps
                          </span>
                        </div>
                      </div>
                      <SnmpBandwidthChart
                        inSeries={device.snmp.bandwidthInMbps}
                        outSeries={device.snmp.bandwidthOutMbps}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
                        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <Thermometer className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                          Chassis Temperature
                        </p>
                        <p
                          className={`mt-1.5 font-mono text-lg font-semibold tabular-nums ${
                            device.snmp.sensors.tempC >= 50 ? "text-amber-600" : "text-slate-900"
                          }`}
                        >
                          {device.snmp.sensors.tempC}°C
                        </p>
                      </div>

                      <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
                        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <Fan className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                          Fan Speed
                        </p>
                        <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-slate-900">
                          {device.snmp.sensors.fanRpm.toLocaleString()} RPM
                        </p>
                      </div>

                      <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
                        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <Server className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                          Power Supply Unit
                        </p>
                        <div className="mt-1.5">
                          <StatusLabel
                            status={device.snmp.sensors.psuStatus === "ok" ? "up" : "degraded"}
                            label={device.snmp.sensors.psuStatus === "ok" ? "PSU Nominal" : "PSU Degraded"}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="rounded-md border border-slate-200 bg-white overflow-hidden">
                      <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2 flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800">Optical DOM Readings</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {device.snmp.optics.length} transceivers
                        </span>
                      </div>
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] text-slate-500 bg-slate-50/50">
                            <th className="py-2 px-3.5">Port</th>
                            <th className="py-2 px-3 text-right">Rx Power</th>
                            <th className="py-2 px-3 text-right">Tx Power</th>
                            <th className="py-2 px-3.5 text-right">Signal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                          {device.snmp.optics.map((opt) => {
                            const signalStatus =
                              opt.rxDbm <= -30
                                ? "down"
                                : opt.rxDbm <= -11.5
                                  ? "degraded"
                                  : "up";
                            return (
                              <tr key={opt.port}>
                                <td className="py-2 px-3.5 text-slate-900 font-medium">{opt.port}</td>
                                <td
                                  className={`py-2 px-3 text-right ${
                                    signalStatus === "down"
                                      ? "text-red-600 font-semibold"
                                      : signalStatus === "degraded"
                                        ? "text-amber-600 font-semibold"
                                        : "text-slate-800"
                                  }`}
                                >
                                  {opt.rxDbm.toFixed(1)} dBm
                                </td>
                                <td className="py-2 px-3 text-right text-slate-600">
                                  {opt.txDbm.toFixed(1)} dBm
                                </td>
                                <td className="py-2 px-3.5 text-right">
                                  <StatusLabel
                                    status={signalStatus}
                                    label={
                                      signalStatus === "down"
                                        ? "LoS"
                                        : signalStatus === "degraded"
                                          ? "Low Rx"
                                          : "Nominal"
                                    }
                                    compact
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}

          {activeTab === "ssh" && (
            <>
              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Routine Read-Only SSH Session (10–15m staggered)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Last collected{" "}
                      <span className="font-mono text-slate-800">
                        {formatRelativeTime(device.ssh.lastRoutinePollAt, nowMs)}
                      </span>{" "}
                      · Trigger:{" "}
                      <span className="font-mono text-slate-700">{device.ssh.lastTriggerType}</span>
                    </p>
                  </div>
                  <StatusLabel
                    status={device.ssh.reachable ? "up" : "down"}
                    label={device.ssh.reachable ? "SSH Reachable" : "SSH Timeout"}
                    compact
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3">
                    <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                      <Cpu className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                      Control-Plane CPU
                    </p>
                    <p
                      className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                        device.ssh.cpuPct !== null && device.ssh.cpuPct >= 70
                          ? "text-amber-600"
                          : "text-slate-900"
                      }`}
                    >
                      {device.ssh.cpuPct !== null ? `${device.ssh.cpuPct}%` : "Unavailable"}
                    </p>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3">
                    <p className="text-[11px] text-slate-500">Memory Utilization</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {device.ssh.memoryPct !== null ? `${device.ssh.memoryPct}%` : "Unavailable"}
                    </p>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3">
                    <p className="text-[11px] text-slate-500">System Uptime</p>
                    <p className="mt-1 font-mono text-sm font-medium text-slate-800 truncate">
                      {device.ssh.uptime}
                    </p>
                  </div>
                </div>
              </section>

              <section className="rounded-lg border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
                <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Interfaces &amp; Error Counters
                  </h3>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {device.ssh.interfaces.length} monitored ports
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] text-slate-500 bg-slate-50/80">
                        <th className="py-2 px-4">Interface</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Speed</th>
                        <th className="py-2 px-3 text-right">CRC</th>
                        <th className="py-2 px-3 text-right">In Errors</th>
                        <th className="py-2 px-4">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {device.ssh.interfaces.map((iface) => (
                        <tr key={iface.name} className="hover:bg-slate-50/80">
                          <td className="py-2 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                            {iface.name}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <StatusLabel
                              status={
                                iface.status === "up"
                                  ? "up"
                                  : iface.status === "err-disabled"
                                    ? "degraded"
                                    : "down"
                              }
                              label={iface.status}
                              compact
                            />
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-700 tabular-nums">
                            {iface.speed}
                          </td>
                          <td
                            className={`py-2 px-3 font-mono text-[11px] text-right tabular-nums ${
                              iface.crcErrors > 0 ? "text-amber-600 font-semibold" : "text-slate-500"
                            }`}
                          >
                            {iface.crcErrors.toLocaleString()}
                          </td>
                          <td
                            className={`py-2 px-3 font-mono text-[11px] text-right tabular-nums ${
                              iface.inputErrors > 0 ? "text-amber-600 font-semibold" : "text-slate-500"
                            }`}
                          >
                            {iface.inputErrors.toLocaleString()}
                          </td>
                          <td className="py-2 px-4 text-slate-500 truncate max-w-[200px]">
                            {iface.description || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Batched Read-Only CLI Outputs
                  </h3>
                  {activeCli && (
                    <button
                      type="button"
                      onClick={() => handleCopy(activeCli.output)}
                      className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-100 transition-colors"
                    >
                      {copiedCmd === activeCli.output ? (
                        <>
                          <Check className="h-3 w-3 text-[#10b981]" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>Copy output</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {device.ssh.rawCliOutputs.map((item, idx) => (
                    <button
                      key={item.command}
                      type="button"
                      onClick={() => setSelectedCliIndex(idx)}
                      className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors whitespace-nowrap ${
                        idx === selectedCliIndex
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {item.command}
                    </button>
                  ))}
                </div>

                {activeCli && (
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 overflow-x-auto">
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 mb-2">
                      <span>
                        {device.hostname}# {activeCli.command}
                      </span>
                      <span>collected {formatRelativeTime(activeCli.collectedAt, nowMs)}</span>
                    </div>
                    <pre className="font-mono text-xs text-slate-800 leading-relaxed whitespace-pre">
                      {activeCli.output}
                    </pre>
                  </div>
                )}

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <p className="text-xs font-medium text-slate-700">Recent SSH Buffer Logs</p>
                  <div className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50/50">
                    {device.ssh.recentLogs.map((log, idx) => (
                      <div key={idx} className="px-3 py-2 flex items-start justify-between gap-3 text-xs">
                        <div className="min-w-0 space-y-0.5">
                          <span className="font-mono text-[11px] text-slate-500">
                            {log.timestamp} · {log.facility}
                          </span>
                          <p className="text-slate-800 leading-relaxed">{log.message}</p>
                        </div>
                        <StatusLabel
                          status={
                            log.severity === "critical"
                              ? "critical"
                              : log.severity === "warning"
                                ? "warning"
                                : "up"
                          }
                          label={log.severity}
                          compact
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Inventory (1–6h interval)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      LLDP neighbor topology, VLAN membership, and config summary · Collected{" "}
                      <span className="font-mono text-slate-700">
                        {formatRelativeTime(device.ssh.lastInventoryPollAt, nowMs)}
                      </span>
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    {device.ssh.configSummary}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-md border border-slate-200 bg-slate-50/50 overflow-hidden">
                    <div className="border-b border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white">
                      LLDP Neighbors ({device.ssh.lldpNeighbors.length})
                    </div>
                    {device.ssh.lldpNeighbors.length === 0 ? (
                      <p className="p-3 text-xs text-slate-500">
                        No active LLDP neighbors recorded in latest inventory poll.
                      </p>
                    ) : (
                      <table className="w-full text-left border-collapse text-[11px] font-mono">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-1.5 px-3">Local</th>
                            <th className="py-1.5 px-2">Neighbor</th>
                            <th className="py-1.5 px-3">Remote</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {device.ssh.lldpNeighbors.map((n) => (
                            <tr key={`${n.localPort}-${n.neighborName}`}>
                              <td className="py-1.5 px-3 text-slate-700">{n.localPort}</td>
                              <td className="py-1.5 px-2 text-sky-700 font-medium">{n.neighborName}</td>
                              <td className="py-1.5 px-3 text-slate-500">{n.remotePort}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50/50 overflow-hidden">
                    <div className="border-b border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white">
                      VLAN Summary ({device.ssh.vlanSummary.length})
                    </div>
                    <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1.5 px-3">VLAN</th>
                          <th className="py-1.5 px-2">Name</th>
                          <th className="py-1.5 px-3 text-right">Ports</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {device.ssh.vlanSummary.map((v) => (
                          <tr key={v.vlanId}>
                            <td className="py-1.5 px-3 text-slate-900 font-medium">{v.vlanId}</td>
                            <td className="py-1.5 px-2 text-slate-700">{v.name}</td>
                            <td className="py-1.5 px-3 text-right text-slate-500">{v.portCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            </>
          )}

          {activeTab === "config-drift" && (
            <div className="space-y-5">
              {/* Baseline Drift Findings for this device */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Baseline Drift Checks (Read-Only SSH)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Expected campus baseline compared against latest 1–6h SSH inventory snapshot
                    </p>
                  </div>
                  <StatusLabel
                    status={deviceDrifts.length > 0 ? "warning" : "up"}
                    label={deviceDrifts.length > 0 ? `${deviceDrifts.length} Drift Item(s)` : "In Baseline"}
                    compact
                  />
                </div>

                {deviceDrifts.length === 0 ? (
                  <p className="rounded-md border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-600">
                    No configuration or OS drift detected on {device.hostname}.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {deviceDrifts.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-md border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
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
                            <span className="text-xs font-semibold text-slate-900">{item.title}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setProposeModalData({
                                title: item.title,
                                summary: `Expected: ${item.expectedBaseline}. Observed: ${item.observedSsh}.`,
                                cliPreview: item.proposedFixCli,
                                rollbackPreview: [`! Revert candidate fix via ${item.sourceCommand}`],
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                          >
                            <Lock className="h-3 w-3 text-slate-500" aria-hidden="true" />
                            <span>Propose Config Change (Phase 3 Locked)</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                          <div className="rounded border border-slate-200 bg-white p-2 text-slate-700">
                            <span className="block text-[10px] font-sans font-semibold uppercase text-slate-400 mb-0.5">
                              Expected
                            </span>
                            {item.expectedBaseline}
                          </div>
                          <div className="rounded border border-amber-200 bg-amber-50/60 p-2 text-slate-900">
                            <span className="block text-[10px] font-sans font-semibold uppercase text-amber-700 mb-0.5">
                              Observed
                            </span>
                            {item.observedSsh}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Running Config Snapshot + Diff */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Latest Read-Only SSH Config Snapshot &amp; Diff
                </h3>
                {snapshot ? (
                  <ConfigDiffViewer
                    snapshot={snapshot}
                    onOpenProposeModal={() =>
                      setProposeModalData({
                        title: `Candidate Config Change — ${snapshot.hostname}`,
                        summary:
                          snapshot.proposedChange?.summary ??
                          `Align ${snapshot.hostname} running config to ${snapshot.baselineTag}.`,
                        cliPreview: snapshot.proposedChange?.cliPreview ?? [
                          `! Read-only preview for ${snapshot.hostname}`,
                          `display current-configuration`,
                        ],
                        rollbackPreview: snapshot.proposedChange?.rollbackPreview,
                      })
                    }
                  />
                ) : (
                  <p className="text-xs text-slate-500">Loading config snapshot...</p>
                )}
              </section>
            </div>
          )}

          {activeTab === "passive" && (
            <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Passive Syslog &amp; SNMP Trap Stream (Phase 2)
                    </h3>
                    <StatusLabel status="disabled" label="Disabled / Placeholder" compact />
                  </div>
                  <p className="text-xs text-slate-600 max-w-xl leading-relaxed">
                    Phase 2 passive syslog and trap ingestion is currently disabled. Nodeus Phase 1 monitors{" "}
                    <span className="font-mono text-slate-800">{device.hostname}</span> exclusively via 30s ICMP probes and read-only SSH buffer snapshots without requiring switch syslog destination changes.
                  </p>
                </div>
              </div>

              <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/70 p-4 space-y-2">
                <p className="text-xs font-medium text-slate-800">
                  Planned Phase 2 Passive Collector Bindings
                </p>
                <ul className="text-xs text-slate-600 space-y-1 list-disc list-inside">
                  <li>Real-time UDP/TCP 514 &amp; TLS 6514 syslog forwarding from campus switches</li>
                  <li>SNMPv3 trap receiver for immediate linkUp / linkDown &amp; PSU fail events</li>
                  <li>Optional correlation into C0RE AI Gateway incident timelines</li>
                </ul>
              </div>
            </section>
          )}
        </div>
      </div>

      {showAckModal && (
        <AcknowledgeModal
          targetLabel={`${device.hostname} (${device.ip})`}
          onConfirm={(owner, note) => onAcknowledgeDevice(device.id, owner, note)}
          onClose={() => setShowAckModal(false)}
        />
      )}

      {proposeModalData && (
        <ProposeConfigModal
          open={Boolean(proposeModalData)}
          hostname={device.hostname}
          ip={device.ip}
          title={proposeModalData.title}
          summary={proposeModalData.summary}
          cliPreview={proposeModalData.cliPreview}
          rollbackPreview={proposeModalData.rollbackPreview}
          onClose={() => setProposeModalData(null)}
        />
      )}
    </div>
  );
}
