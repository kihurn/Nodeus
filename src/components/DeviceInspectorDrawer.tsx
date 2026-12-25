import { useEffect, useState } from "react";
import { ActionError, useAction } from "../hooks/useAction";
import { useAppInfo } from "./AppContext";
import { LiveDriftTab } from "./LiveDriftTab";
import { MaintenanceForm } from "./MaintenanceForm";
import { Modal } from "./Modal";
import { PlaceForm } from "./PlaceForm";
import { createPortal } from "react-dom";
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
  Play,
  Radio,
  ScrollText,
  Server,
  Terminal,
  Thermometer,
  Wrench,
  X,
} from "lucide-react";
import {
  getRuntimeConfigSnapshots,
  getRuntimeDriftFindings,
} from "../services/runtimeDataProvider";
import type {
  DriftFinding,
  DeviceRole,
  SshTriggerType,
  SwitchConfigSnapshot,
  SwitchDevice,
} from "../types/nodeus";
import { floorLabel, ROLE_LABELS } from "../utils/hostnameParser";
import { formatRelativeTime } from "../utils/time";
import { AcknowledgeModal } from "./AcknowledgeModal";
import { ConfigDiffViewer } from "./ConfigDiffViewer";
import { NetworkDeviceIcon } from "./NetworkDeviceIcon";
import { ProposeConfigModal } from "./ProposeConfigModal";
import { DeviceStateBadges, StatusLabel } from "./StatusLabel";
import {
  CrcErrorBars,
  PingRttDetailChart,
  SnmpBandwidthChart,
} from "./TelemetryCharts";
import { UnreachableTracePanel } from "./UnreachableTracePanel";

type DrawerTab = "telemetry" | "ssh" | "config-drift" | "passive";

interface DeviceInspectorDrawerProps {
  device: SwitchDevice | null;
  parentHostname?: string;
  /** All devices, to choose an uplink from */
  devices: SwitchDevice[];
  onClose: () => void;
  onRunDiagnostic: (deviceId: string) => Promise<void>;
  /** Given in live mode, where SNMP is not used */
  onRetire?: (deviceId: string) => Promise<void>;
  /** Live mode only */
  onPlace?: (deviceId: string, role: DeviceRole, uplink: string | null) => Promise<void>;
  onToggleDeviceSnmp: (deviceId: string, enabled: boolean) => Promise<void>;
  onAcknowledgeDevice: (deviceId: string, owner: string, note: string) => Promise<void>;
  onClearDeviceAck: (deviceId: string) => Promise<void>;
  onToggleDeviceMaintenance: (
    deviceId: string,
    enabled: boolean,
    hours?: number,
    reason?: string,
  ) => Promise<void>;
}

const TRIGGER_LABELS: Record<SshTriggerType, { label: string; tone: string }> = {
  routine: {
    label: "routine",
    tone: "text-[#54514b] border-[#d7d7db] bg-[#e9e9eb]",
  },
  inventory: {
    label: "inventory",
    tone: "text-[#54514b] border-[#d7d7db] bg-[#e9e9eb]",
  },
  event_ping_fail: {
    label: "event_ping_fail",
    tone: "text-amber-800 border-amber-200 bg-amber-50",
  },
  manual_diagnostic: {
    label: "manual_diagnostic",
    tone: "text-[#0e0e10] border-[#c4c4ca] bg-[#e9e9eb]",
  },
};

export function DeviceInspectorDrawer({
  device,
  parentHostname,
  devices,
  onClose,
  onRunDiagnostic,
  onRetire,
  onPlace,
  onToggleDeviceSnmp,
  onAcknowledgeDevice,
  onClearDeviceAck,
  onToggleDeviceMaintenance,
}: DeviceInspectorDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>("telemetry");
  const [runningDiag, setRunningDiag] = useState(false);
  const [togglingSnmp, setTogglingSnmp] = useState(false);
  const { canOperate, isLive, logs, aiGateway, sshInterval } = useAppInfo();
  const action = useAction();
  const [showMaintPopover, setShowMaintPopover] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [showAckModal, setShowAckModal] = useState(false);
  const [showTracePanel, setShowTracePanel] = useState(false);
  const [snapshot, setSnapshot] = useState<SwitchConfigSnapshot | null>(null);
  const [deviceDrifts, setDeviceDrifts] = useState<DriftFinding[]>([]);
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
    setShowMaintPopover(false);
    setPlacing(false);
    setProposeModalData(null);
    action.clear();
    setShowTracePanel(
      device?.effectiveStatus === "down" ||
        device?.effectiveStatus === "unreachable" ||
        device?.effectiveStatus === "degraded",
    );
    if (!device) {
      setSnapshot(null);
      setDeviceDrifts([]);
      return;
    }
    let cancelled = false;
    void Promise.all([
      getRuntimeConfigSnapshots(),
      getRuntimeDriftFindings(),
    ]).then(([snaps, drifts]) => {
      if (cancelled) return;
      setSnapshot(snaps.find((s) => s.deviceId === device.id) ?? null);
      setDeviceDrifts(drifts.filter((d) => d.deviceId === device.id));
    });
    return () => {
      cancelled = true;
    };
  }, [device?.id]);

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
    await action.run(() => onRunDiagnostic(device.id));
    setRunningDiag(false);
  };

  const handleSnmpToggle = async (next: boolean) => {
    setTogglingSnmp(true);
    await action.run(() => onToggleDeviceSnmp(device.id, next));
    setTogglingSnmp(false);
  };

  const neverPinged = device.effectiveStatus === "unknown" || device.effectiveStatus === "prepared";
  const deviceEvents = logs.filter((l) => l.deviceId === device.id);
  const isDown = device.effectiveStatus === "down" || device.effectiveStatus === "unreachable";
  const sshState = isDown
    ? ({ status: "down", label: "Device down" } as const)
    : device.ssh.reachable
      ? ({ status: "up", label: isLive ? "Last SSH check OK" : "SSH Reachable" } as const)
      : device.ssh.lastRoutinePollAt || device.ssh.configSummary
        ? ({ status: "down", label: isLive ? "SSH check failed" : "SSH Timeout" } as const)
        : ({ status: "unknown", label: "Not checked" } as const);

  const handleCopy = (text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedCmd(text);
    window.setTimeout(() => setCopiedCmd(null), 1500);
  };

  // Portal: the page animation would otherwise trap this full-height panel inside the page
  return createPortal(
    <Modal label={`Inspect ${device.hostname}`} onClose={onClose} className="flex justify-end">
      <div
        className="fixed inset-0 bg-[#0e0e10]/30 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-3xl h-full bg-[#f0f0f1] border-l border-[#c4c4ca] flex flex-col shadow-2xl nodeus-drawer-in [--from:100%]">
        {/* Drawer Header */}
        <div className="border-b border-[#d7d7db] px-6 py-4 space-y-3.5 bg-[#ffffff]">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#d7d7db] bg-[#e9e9eb]">
                <NetworkDeviceIcon kind={device.role} status={device.effectiveStatus} size={22} />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-mono text-base font-semibold text-[#0e0e10]">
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
                  <span className="font-mono text-xs text-[#54514b]">{device.ip}</span>
                </div>
                <p className="text-xs text-[#6e6a62]">
                  {device.location.building} · {floorLabel(device.location.floor)} {device.location.room && `· ${device.location.room} `}·{" "}
                  <span className="font-medium text-[#54514b]">{ROLE_LABELS[device.role]}</span>
                  {parentHostname ? (
                    <>
                      {" "}
                      · Uplink <span className="font-mono text-[#0e0e10]">{parentHostname}</span>
                      {device.uplinkByHand && " (set by hand)"}
                    </>
                  ) : null}{" "}
                  · {device.vendor} {device.model} ({device.osVersion})
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close device inspector"
              className="rounded-md border border-[#d7d7db] bg-[#ffffff] p-1.5 text-[#6e6a62] hover:text-[#0e0e10] hover:border-[#c4c4ca] transition-colors shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Operational Context Banners */}
          {device.unreachableParentHostname && (
            <div className="rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-3 py-2 text-xs text-[#0e0e10] flex items-center gap-2">
              <GitBranch className="h-3.5 w-3.5 text-[#6e6a62] shrink-0" aria-hidden="true" />
              <span>
                Suppressed: upstream parent{" "}
                <span className="font-mono font-semibold">{device.unreachableParentHostname}</span>{" "}
                is Down. Duplicate critical alerts are muted.
              </span>
            </div>
          )}

          {!device.ssh.reachable && device.ssh.configSummary && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-[#92400e]">
              SSH check failed: {device.ssh.configSummary}
            </p>
          )}

          {device.acknowledgement?.acknowledged && (
            <div className="rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-3 py-2 text-xs flex items-center justify-between gap-2">
              <span className="text-[#0e0e10]">
                <span className="font-semibold">Ack&apos;d by {device.acknowledgement.owner}:</span>{" "}
                {device.acknowledgement.note}
              </span>
              {canOperate && (
                <button
                  type="button"
                  onClick={() => void action.run(() => onClearDeviceAck(device.id))}
                  className="text-[11px] font-medium text-[#54514b] hover:text-[#0e0e10] shrink-0"
                >
                  Clear Ack
                </button>
              )}
            </div>
          )}

          {/* Separate Polling Tier Timestamps + Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <div>
                <span className="text-[#6e6a62]">Last Ping: </span>
                <span className="font-mono font-medium text-[#0e0e10] tabular-nums">
                  {formatRelativeTime(device.ping.lastPolledAt, nowMs)}
                </span>
              </div>
              <span className="text-[#c4c4ca] hidden sm:inline" aria-hidden="true">|</span>
              <div className="flex items-center gap-1.5">
                <span className="text-[#6e6a62]">Last SSH: </span>
                <span className="font-mono font-medium text-[#0e0e10] tabular-nums">
                  {formatRelativeTime(device.ssh.lastRoutinePollAt, nowMs)}
                </span>
                {!isLive && (
                  <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${triggerMeta.tone}`}>
                    {triggerMeta.label}
                  </span>
                )}
              </div>
              {!isLive && (
                <>
                  <span className="text-[#c4c4ca] hidden sm:inline" aria-hidden="true">|</span>
                  <div>
                    <span className="text-[#6e6a62]">Inventory: </span>
                    <span className="font-mono text-[#54514b] tabular-nums">
                      {formatRelativeTime(device.ssh.lastInventoryPollAt, nowMs)}
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canOperate && (device.effectiveStatus === "down" || device.effectiveStatus === "degraded") &&
                !isAck && (
                  <button
                    type="button"
                    onClick={() => setShowAckModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium text-[#0e0e10] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#54514b]" aria-hidden="true" />
                    <span>Acknowledge</span>
                  </button>
                )}

              {canOperate && (
              <button
                type="button"
                disabled={action.busy}
                aria-expanded={showMaintPopover}
                onClick={() => {
                  if (isMaint) {
                    void action.run(() => onToggleDeviceMaintenance(device.id, false));
                  } else {
                    setShowMaintPopover((prev) => !prev);
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  isMaint || showMaintPopover
                    ? "border-[#0e0e10] bg-[#e9e9eb] text-[#0e0e10]"
                    : "border-[#d7d7db] bg-[#ffffff] text-[#54514b] hover:text-[#0e0e10] hover:bg-[#e9e9eb]"
                }`}
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isMaint ? "End maintenance" : "Schedule Maintenance"}</span>
              </button>
              )}

              {canOperate && onPlace && (
                <button
                  type="button"
                  aria-expanded={placing}
                  onClick={() => setPlacing((v) => !v)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    placing
                      ? "border-[#0e0e10] bg-[#e9e9eb] text-[#0e0e10]"
                      : "border-[#d7d7db] bg-[#ffffff] text-[#54514b] hover:text-[#0e0e10] hover:bg-[#e9e9eb]"
                  }`}
                >
                  Role &amp; uplink
                </button>
              )}

              {!canOperate ? null : onRetire ? (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        `Retire ${device.hostname}? Nodeus stops watching it and deletes its status history. NetBox keeps the record, marked as decommissioning.`,
                      )
                    ) {
                      void action.run(() => onRetire(device.id));
                    }
                  }}
                  className="rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 text-xs font-medium text-[#b91c1c] hover:bg-red-50"
                >
                  Retire
                </button>
              ) : (
              <div className="flex items-center gap-2 rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-2.5 py-1.5">
                <span className="text-[11px] font-medium text-[#0e0e10] whitespace-nowrap">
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
                      ? "border-[#059669] bg-[#059669]"
                      : "border-[#c4c4ca] bg-[#d7d7db]"
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-2xs transition-transform ${
                      device.capabilities.snmpEnabled ? "translate-x-4.5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
              )}

              <button
                type="button"
                onClick={() => setShowTracePanel((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showTracePanel
                    ? "border-[#0e0e10] bg-[#e9e9eb] text-[#0e0e10]"
                    : "border-[#d7d7db] bg-[#ffffff] text-[#54514b] hover:text-[#0e0e10] hover:bg-[#e9e9eb]"
                }`}
              >
                <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{showTracePanel ? "Hide Trace" : "Trace"}</span>
              </button>

              {canOperate && (
              <button
                type="button"
                onClick={() => void handleRunDiagnostic()}
                disabled={runningDiag}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] border border-[#0e0e10] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a2a2e] disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Play className={`h-3 w-3 ${runningDiag ? "animate-spin" : ""}`} aria-hidden="true" />
                <span>{runningDiag ? "Running SSH..." : "Run Diagnostic"}</span>
              </button>
              )}
            </div>
          </div>

          {isMaint && device.maintenance && (
            <div className="rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#0e0e10]">
                <span className="h-2 w-2 rounded-full bg-[#6e6a62] shrink-0" aria-hidden="true" />
                <span className="font-medium">Maintenance active:</span>
                <span className="font-mono text-[#54514b]">
                  {device.maintenance.durationLabel} — {device.maintenance.reason}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#6e6a62]">Alerts muted</span>
              </div>
            </div>
          )}

          <ActionError error={action.error} />

          {showMaintPopover && !isMaint && canOperate && (
            <div className="nodeus-pop-in rounded-lg border border-[#c4c4ca] bg-[#f0f0f1] p-3.5">
              <MaintenanceForm
                onStart={(hours, reason) => onToggleDeviceMaintenance(device.id, true, hours, reason)}
                onClose={() => setShowMaintPopover(false)}
              />
            </div>
          )}

          {placing && canOperate && onPlace && (
            <div className="nodeus-pop-in rounded-lg border border-[#c4c4ca] bg-[#f0f0f1] p-3.5">
              <PlaceForm
                device={device}
                devices={devices}
                onSave={(role, uplink) => onPlace(device.id, role, uplink)}
                onClose={() => setPlacing(false)}
              />
            </div>
          )}

          {/* Drawer Tabs */}
          <div className="flex flex-wrap items-center gap-1 pt-1" role="tablist" aria-label="Device inspector sections">
            {(
              [
                { id: "telemetry", label: "Ping & Telemetry", Icon: Activity },
                { id: "ssh", label: "Read-Only SSH", Icon: Terminal },
                { id: "config-drift", label: "Config & Drift", Icon: FileDiff, count: deviceDrifts.length },
                { id: "passive", label: isLive ? "Events" : "Syslog & Traps", Icon: ScrollText },
              ] as const
            ).map(({ id, label, Icon, ...rest }) => {
              const active = activeTab === id;
              const count = "count" in rest ? rest.count : 0;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "bg-[#e9e9eb] text-[#0e0e10] border-[#c4c4ca]"
                      : "text-[#54514b] hover:text-[#0e0e10] hover:bg-[#e9e9eb]/70 border-transparent"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${active ? "text-[#0e0e10]" : "text-[#6e6a62]"}`}
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                  {count > 0 && (
                    <span className="rounded border border-amber-200/80 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#b45309]">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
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
              {/* ICMP 30-60s RTT & Loss Card */}
              <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0e0e10]">
                      ICMP Reachability &amp; RTT History
                    </h3>
                    <p className="text-xs text-[#6e6a62]">
                      {device.ping.intervalSeconds}s interval ·{" "}
                      <span className="font-mono text-[#54514b]">
                        {formatRelativeTime(device.ping.lastPolledAt, nowMs)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
                    <div>
                      <span className="text-[#6e6a62]">Now: </span>
                      <span className="text-[#0e0e10] font-semibold">
                        {device.ping.latencyMs !== null ? `${device.ping.latencyMs} ms` : device.ping.history24.length ? "timeout" : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6e6a62]">Avg: </span>
                      <span className="text-[#54514b]">{avgRtt ? `${avgRtt} ms` : "—"}</span>
                    </div>
                    <div>
                      <span className="text-[#6e6a62]">Peak: </span>
                      <span className="text-[#54514b]">{maxRtt ? `${maxRtt} ms` : "—"}</span>
                    </div>
                    <div>
                      <span className="text-[#6e6a62]">Loss: </span>
                      <span
                        className={
                          neverPinged || !device.ping.history24.length
                            ? "text-[#54514b]"
                            : device.ping.packetLossPct > 0
                              ? "text-[#dc2626] font-semibold"
                              : "text-[#059669] font-medium"
                        }
                      >
                        {neverPinged || !device.ping.history24.length ? "—" : `${device.ping.packetLossPct}%`}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3">
                  <PingRttDetailChart points={device.ping.history24} status={device.ping.status} />
                </div>
              </section>

              {/* SNMP is sample-data only for now */}
              {!onRetire && (
              <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-[#0e0e10]">
                        Extended Telemetry (SNMPv3)
                      </h3>
                      <StatusLabel
                        status={device.capabilities.snmpEnabled ? "up" : "disabled"}
                        label={device.capabilities.snmpEnabled ? "Active" : "Optional"}
                        compact
                      />
                    </div>
                    <p className="text-xs text-[#6e6a62] mt-0.5">
                      {device.capabilities.snmpEnabled
                        ? "IF-MIB throughput, chassis sensors, and SFP+ DOM optics."
                        : "ICMP + Read-Only SSH active. Enable SNMPv3 for interface bandwidth and optics."}
                    </p>
                  </div>

                  {!device.capabilities.snmpEnabled && (
                    <button
                      type="button"
                      disabled={togglingSnmp}
                      onClick={() => void handleSnmpToggle(true)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#c4c4ca] bg-[#e9e9eb] px-3 py-1.5 text-xs font-semibold text-[#0e0e10] hover:bg-[#d7d7db] transition-colors whitespace-nowrap"
                    >
                      <Radio className="h-3.5 w-3.5 text-[#d97706]" aria-hidden="true" />
                      <span>Enable SNMPv3</span>
                    </button>
                  )}
                </div>

                {!device.capabilities.snmpEnabled || !device.snmp ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {[
                      {
                        title: "Bandwidth / Traffic",
                        desc: "Ingress & egress Mbps counter curves.",
                      },
                      {
                        title: "Chassis Sensors",
                        desc: "Temperature, fan RPM, and PSU health.",
                      },
                      {
                        title: "Optical DOM (dBm)",
                        desc: "Per-port SFP+ Rx/Tx optical power levels.",
                      },
                    ].map((card) => (
                      <div
                        key={card.title}
                        className="rounded-md border border-dashed border-[#c4c4ca] bg-[#f0f0f1] p-3.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[#0e0e10]">
                          <span className="text-xs font-medium">{card.title}</span>
                          <Lock className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />
                        </div>
                        <p className="text-[11px] text-[#6e6a62] leading-relaxed">{card.desc}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#0e0e10]">
                          Aggregate Throughput (Mbps)
                        </span>
                        <div className="flex items-center gap-4 font-mono text-[11px] tabular-nums">
                          <span className="text-[#b45309] font-semibold">
                            In: {device.snmp.bandwidthInMbps[device.snmp.bandwidthInMbps.length - 1]} Mbps
                          </span>
                          <span className="text-[#059669] font-semibold">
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
                      <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3">
                        <p className="text-[11px] text-[#6e6a62] flex items-center gap-1.5">
                          <Thermometer className="h-3.5 w-3.5 text-[#d97706]" aria-hidden="true" />
                          Temperature
                        </p>
                        <p
                          className={`mt-1.5 font-mono text-lg font-semibold tabular-nums ${
                            device.snmp.sensors.tempC >= 50 ? "text-[#d97706]" : "text-[#0e0e10]"
                          }`}
                        >
                          {device.snmp.sensors.tempC}°C
                        </p>
                      </div>

                      <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3">
                        <p className="text-[11px] text-[#6e6a62] flex items-center gap-1.5">
                          <Fan className="h-3.5 w-3.5 text-[#d97706]" aria-hidden="true" />
                          Fan Speed
                        </p>
                        <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-[#0e0e10]">
                          {device.snmp.sensors.fanRpm.toLocaleString()} RPM
                        </p>
                      </div>

                      <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3">
                        <p className="text-[11px] text-[#6e6a62] flex items-center gap-1.5">
                          <Server className="h-3.5 w-3.5 text-[#d97706]" aria-hidden="true" />
                          Power Supply
                        </p>
                        <div className="mt-1.5">
                          <StatusLabel
                            status={device.snmp.sensors.psuStatus === "ok" ? "up" : "degraded"}
                            label={device.snmp.sensors.psuStatus === "ok" ? "Nominal" : "Degraded"}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="rounded-md border border-[#d7d7db] bg-[#ffffff] overflow-hidden">
                      <div className="border-b border-[#d7d7db] bg-[#e9e9eb] px-3.5 py-2 flex items-center justify-between text-xs">
                        <span className="font-medium text-[#0e0e10]">Optical DOM Readings</span>
                        <span className="font-mono text-[11px] text-[#6e6a62]">
                          {device.snmp.optics.length} transceivers
                        </span>
                      </div>
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#d7d7db] text-[11px] text-[#6e6a62] bg-[#f0f0f1]">
                            <th className="py-2 px-3.5">Port</th>
                            <th className="py-2 px-3 text-right">Rx Power</th>
                            <th className="py-2 px-3 text-right">Tx Power</th>
                            <th className="py-2 px-3.5 text-right">Signal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#d7d7db]/70 font-mono text-[11px] tabular-nums">
                          {device.snmp.optics.map((opt) => {
                            const signalStatus =
                              opt.rxDbm <= -30
                                ? "down"
                                : opt.rxDbm <= -11.5
                                  ? "degraded"
                                  : "up";
                            return (
                              <tr key={opt.port}>
                                <td className="py-2 px-3.5 text-[#0e0e10] font-medium">{opt.port}</td>
                                <td
                                  className={`py-2 px-3 text-right ${
                                    signalStatus === "down"
                                      ? "text-[#dc2626] font-semibold"
                                      : signalStatus === "degraded"
                                        ? "text-[#d97706] font-semibold"
                                        : "text-[#0e0e10]"
                                  }`}
                                >
                                  {opt.rxDbm.toFixed(1)} dBm
                                </td>
                                <td className="py-2 px-3 text-right text-[#54514b]">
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
              )}
            </>
          )}

          {activeTab === "ssh" && (
            <>
              <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0e0e10]">
                      {isLive ? `Read-only SSH facts (every ${sshInterval})` : "Routine Read-Only SSH Session (10–15m staggered)"}
                    </h3>
                    <p className="text-xs text-[#6e6a62] mt-0.5">
                      Last collected{" "}
                      <span className="font-mono text-[#0e0e10]">
                        {formatRelativeTime(device.ssh.lastRoutinePollAt, nowMs)}
                      </span>
                      {!isLive && (
                        <>
                          {" "}
                          · Trigger:{" "}
                          <span className="font-mono text-[#54514b]">{device.ssh.lastTriggerType}</span>
                        </>
                      )}
                    </p>
                  </div>
                  <StatusLabel status={sshState.status} label={sshState.label} compact />
                </div>

                {!isLive && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3">
                    <p className="text-[11px] text-[#6e6a62] flex items-center gap-1.5">
                      <Cpu className="h-3.5 w-3.5 text-[#d97706]" aria-hidden="true" />
                      Control-Plane CPU
                    </p>
                    <p
                      className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                        device.ssh.cpuPct !== null && device.ssh.cpuPct >= 70
                          ? "text-[#d97706]"
                          : "text-[#0e0e10]"
                      }`}
                    >
                      {device.ssh.cpuPct !== null ? `${device.ssh.cpuPct}%` : "Unavailable"}
                    </p>
                  </div>

                  <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3">
                    <p className="text-[11px] text-[#6e6a62]">Memory Utilization</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#0e0e10]">
                      {device.ssh.memoryPct !== null ? `${device.ssh.memoryPct}%` : "Unavailable"}
                    </p>
                  </div>

                  <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3">
                    <p className="text-[11px] text-[#6e6a62]">System Uptime</p>
                    <p className="mt-1 font-mono text-sm font-medium text-[#0e0e10] truncate">
                      {device.ssh.uptime}
                    </p>
                  </div>
                </div>
                )}
              </section>

              <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] overflow-hidden">
                <div className="border-b border-[#d7d7db] px-4 py-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#0e0e10]">
                    Interfaces &amp; Error Counters
                  </h3>
                  <span className="font-mono text-[11px] text-[#6e6a62] tabular-nums">
                    {device.ssh.interfaces.length} ports
                  </span>
                </div>

                {!isLive && (
                <div className="border-b border-[#d7d7db] bg-[#f0f0f1]/80 px-4 py-3 space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6e6a62]">
                    CRC &amp; Input Error Distribution
                  </p>
                  <CrcErrorBars interfaces={device.ssh.interfaces} />
                </div>
                )}
                {isLive && !device.ssh.lastRoutinePollAt && (
                  <p className="px-4 py-3 text-xs text-[#6e6a62]">No SSH check yet.</p>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#d7d7db] text-[11px] text-[#6e6a62] bg-[#e9e9eb]/70">
                        <th className="py-2 px-4">Interface</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Speed</th>
                        {!isLive && <th className="py-2 px-3 text-right">CRC</th>}
                        <th className="py-2 px-3 text-right">In Errors</th>
                        <th className="py-2 px-4">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#d7d7db]/60">
                      {device.ssh.interfaces.map((iface) => (
                        <tr key={iface.name} className="hover:bg-[#e9e9eb]/50">
                          <td className="py-2 px-4 font-mono font-medium text-[#0e0e10] whitespace-nowrap">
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
                          <td className="py-2 px-3 font-mono text-[11px] text-[#54514b] tabular-nums">
                            {iface.speed}
                          </td>
                          {!isLive && (
                          <td
                            className={`py-2 px-3 font-mono text-[11px] text-right tabular-nums ${
                              iface.crcErrors > 0 ? "text-[#d97706] font-semibold" : "text-[#6e6a62]"
                            }`}
                          >
                            {iface.crcErrors.toLocaleString()}
                          </td>
                          )}
                          <td
                            className={`py-2 px-3 font-mono text-[11px] text-right tabular-nums ${
                              iface.inputErrors > 0 ? "text-[#d97706] font-semibold" : "text-[#6e6a62]"
                            }`}
                          >
                            {iface.inputErrors.toLocaleString()}
                          </td>
                          <td className="py-2 px-4 text-[#6e6a62] truncate max-w-[200px]">
                            {iface.description || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {!isLive && (
              <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#0e0e10]">
                    Read-Only CLI Outputs
                  </h3>
                  {activeCli && (
                    <button
                      type="button"
                      onClick={() => handleCopy(activeCli.output)}
                      className="inline-flex items-center gap-1.5 rounded border border-[#d7d7db] bg-[#e9e9eb] px-2.5 py-1 text-[11px] text-[#0e0e10] hover:bg-[#d7d7db] transition-colors"
                    >
                      {copiedCmd === activeCli.output ? (
                        <>
                          <Check className="h-3 w-3 text-[#059669]" aria-hidden="true" />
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
                          ? "border-[#0e0e10] bg-[#0e0e10] text-white font-semibold"
                          : "border-[#d7d7db] bg-[#e9e9eb] text-[#54514b] hover:text-[#0e0e10]"
                      }`}
                    >
                      {item.command}
                    </button>
                  ))}
                </div>

                {activeCli && (
                  <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3.5 overflow-x-auto">
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#6e6a62] mb-2">
                      <span>
                        {device.hostname}# {activeCli.command}
                      </span>
                      <span>{formatRelativeTime(activeCli.collectedAt, nowMs)}</span>
                    </div>
                    <pre className="font-mono text-xs text-[#0e0e10] leading-relaxed whitespace-pre">
                      {activeCli.output}
                    </pre>
                  </div>
                )}

                <div className="border-t border-[#d7d7db] pt-3 space-y-2">
                  <p className="text-xs font-medium text-[#54514b]">Recent SSH Buffer Logs</p>
                  <div className="divide-y divide-[#d7d7db]/70 rounded-md border border-[#d7d7db] bg-[#f0f0f1]">
                    {device.ssh.recentLogs.map((log, idx) => (
                      <div key={idx} className="px-3 py-2 flex items-start justify-between gap-3 text-xs">
                        <div className="min-w-0 space-y-0.5">
                          <span className="font-mono text-[11px] text-[#6e6a62]">
                            {log.timestamp} · {log.facility}
                          </span>
                          <p className="text-[#0e0e10] leading-relaxed">{log.message}</p>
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
              )}

              <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0e0e10]">
                      {isLive ? `Neighbors (read every ${sshInterval})` : "Inventory (1–6h interval)"}
                    </h3>
                    <p className="text-xs text-[#6e6a62] mt-0.5">
                      {isLive ? "LLDP neighbors" : "LLDP neighbors & VLAN table"} ·{" "}
                      <span className="font-mono text-[#54514b]">
                        {formatRelativeTime(device.ssh.lastInventoryPollAt, nowMs)}
                      </span>
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-[#6e6a62]">
                    {device.ssh.configSummary}
                  </span>
                </div>

                <div className={`grid grid-cols-1 gap-4 ${isLive ? "" : "md:grid-cols-2"}`}>
                  <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] overflow-hidden">
                    <div className="border-b border-[#d7d7db] px-3 py-2 text-xs font-medium text-[#0e0e10] bg-[#ffffff]">
                      LLDP Neighbors ({device.ssh.lldpNeighbors.length})
                    </div>
                    {device.ssh.lldpNeighbors.length === 0 ? (
                      <p className="p-3 text-xs text-[#6e6a62]">No LLDP neighbors recorded.</p>
                    ) : (
                      <table className="w-full text-left border-collapse text-[11px] font-mono">
                        <thead>
                          <tr className="border-b border-[#d7d7db] text-[#6e6a62]">
                            <th className="py-1.5 px-3">Local</th>
                            <th className="py-1.5 px-2">Neighbor</th>
                            <th className="py-1.5 px-3">Remote</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#d7d7db]/60">
                          {device.ssh.lldpNeighbors.map((n) => (
                            <tr key={`${n.localPort}-${n.neighborName}`}>
                              <td className="py-1.5 px-3 text-[#54514b]">{n.localPort}</td>
                              <td className="py-1.5 px-2 text-[#0e0e10] font-medium">{n.neighborName}</td>
                              <td className="py-1.5 px-3 text-[#6e6a62]">{n.remotePort}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {!isLive && (
                  <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] overflow-hidden">
                    <div className="border-b border-[#d7d7db] px-3 py-2 text-xs font-medium text-[#0e0e10] bg-[#ffffff]">
                      VLAN Summary ({device.ssh.vlanSummary.length})
                    </div>
                    <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-[#d7d7db] text-[#6e6a62]">
                          <th className="py-1.5 px-3">VLAN</th>
                          <th className="py-1.5 px-2">Name</th>
                          <th className="py-1.5 px-3 text-right">Ports</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#d7d7db]/60">
                        {device.ssh.vlanSummary.map((v) => (
                          <tr key={v.vlanId}>
                            <td className="py-1.5 px-3 text-[#0e0e10] font-medium">{v.vlanId}</td>
                            <td className="py-1.5 px-2 text-[#54514b]">{v.name}</td>
                            <td className="py-1.5 px-3 text-right text-[#6e6a62]">{v.portCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  )}
                </div>
              </section>
            </>
          )}

          {activeTab === "config-drift" && isLive && (
            <LiveDriftTab key={device.id} device={device} />
          )}

          {activeTab === "config-drift" && !isLive && (
            <div className="space-y-5">
              <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0e0e10]">
                      Baseline Drift Checks
                    </h3>
                    <p className="text-xs text-[#6e6a62]">
                      Intended baseline compared against latest read-only SSH snapshot.
                    </p>
                  </div>
                  <StatusLabel
                    status={deviceDrifts.length > 0 ? "warning" : "up"}
                    label={deviceDrifts.length > 0 ? `${deviceDrifts.length} Drift` : "In Baseline"}
                    compact
                  />
                </div>

                {deviceDrifts.length === 0 ? (
                  <p className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] px-3.5 py-2.5 text-xs text-[#54514b]">
                    No configuration or OS drift detected on {device.hostname}.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {deviceDrifts.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3.5 space-y-2.5"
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
                            <span className="text-xs font-semibold text-[#0e0e10]">{item.title}</span>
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
                            className="inline-flex items-center gap-1 rounded-md border border-[#0e0e10] bg-[#0e0e10] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#2a2a2e] transition-colors"
                          >
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            <span>Preview Change</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                          <div className="rounded border border-[#d7d7db] bg-[#ffffff] p-2 text-[#54514b]">
                            <span className="block text-[10px] font-sans font-semibold uppercase text-[#6e6a62] mb-0.5">
                              Expected
                            </span>
                            {item.expectedBaseline}
                          </div>
                          <div className="rounded border border-amber-200 bg-amber-50/70 p-2 text-[#0e0e10]">
                            <span className="block text-[10px] font-sans font-semibold uppercase text-[#b45309] mb-0.5">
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

              <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] p-4 space-y-3">
                <h3 className="text-sm font-semibold text-[#0e0e10]">
                  Latest Config Snapshot &amp; Diff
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
                  <p className="text-xs text-[#6e6a62]">Loading config snapshot...</p>
                )}
              </section>
            </div>
          )}

          {activeTab === "passive" && isLive && (
            <section className="rounded-lg border border-[#d7d7db] bg-white p-4 space-y-2">
              <h3 className="text-sm font-semibold text-[#0e0e10]">Events for this device</h3>
              {deviceEvents.length === 0 ? (
                <p className="text-xs text-[#6e6a62]">No events in the loaded logs.</p>
              ) : (
                <ul className="divide-y divide-[#d7d7db]/70">
                  {deviceEvents.map((l) => (
                    <li key={l.id} className="flex items-start justify-between gap-3 py-2 text-xs">
                      <span className="text-[#0e0e10]">{l.message}</span>
                      <span className="shrink-0 font-mono text-[11px] text-[#6e6a62]">
                        {l.severity} · {formatRelativeTime(l.timestamp, nowMs)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {activeTab === "passive" && !isLive && (
            <section className="rounded-lg border border-[#d7d7db] bg-[#ffffff] p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-sm font-semibold text-[#0e0e10]">
                      Syslog &amp; SNMP Traps
                    </h3>
                    <StatusLabel status="disabled" label="Not Configured" compact />
                  </div>
                  <p className="text-xs text-[#54514b] max-w-xl leading-relaxed">
                    Passive receivers are optional.{" "}
                    <span className="font-mono text-[#0e0e10]">{device.hostname}</span> is currently
                    monitored via active ICMP probes and read-only SSH buffer snapshots with no
                    switch forwarding rules required.
                  </p>
                </div>
              </div>

              <div className="rounded-md border border-dashed border-[#c4c4ca] bg-[#f0f0f1] p-4 space-y-2">
                <p className="text-xs font-medium text-[#0e0e10]">
                  Optional Collector Endpoints
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono text-[11px] text-[#54514b]">
                  <div className="rounded border border-[#d7d7db] bg-[#ffffff] p-2.5">
                    <span className="block font-sans text-[10px] font-semibold uppercase text-[#6e6a62]">
                      Syslog
                    </span>
                    UDP/TCP 514 · TLS 6514
                  </div>
                  <div className="rounded border border-[#d7d7db] bg-[#ffffff] p-2.5">
                    <span className="block font-sans text-[10px] font-semibold uppercase text-[#6e6a62]">
                      SNMPv3 Traps
                    </span>
                    UDP 162 (linkUp / PSU)
                  </div>
                  <div className="rounded border border-[#d7d7db] bg-[#ffffff] p-2.5">
                    <span className="block font-sans text-[10px] font-semibold uppercase text-[#6e6a62]">
                      Active Source
                    </span>
                    SSH Buffer ({device.ssh.recentLogs.length} lines)
                  </div>
                </div>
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
    </Modal>,
    document.body,
  );
}
