import { useState } from "react";
import {
  Activity,
  Bell,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FileJson,
  FlaskConical,
  Laptop,
  Radio,
  RotateCcw,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { PWAInstallButton } from "../components/PWAInstallButton";
import { DeviceStateBadges, StatusLabel } from "../components/StatusLabel";
import type { SimulationState } from "../services/dataService";
import type {
  AiGatewayConfig,
  AiGatewayTarget,
  NotificationSettings,
  SwitchDevice,
} from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";

interface ReportsSettingsViewProps {
  devices: SwitchDevice[];
  globalSnmpEnabled: boolean;
  aiGateway: AiGatewayConfig;
  notificationSettings: NotificationSettings;
  simulationState: SimulationState;
  onToggleGlobalSnmp: (enabled: boolean) => Promise<void>;
  onToggleDeviceSnmp: (deviceId: string, enabled: boolean) => Promise<void>;
  onSelectDevice: (deviceId: string) => void;
  onSetAiGatewayTarget: (target: AiGatewayTarget, endpointUrl?: string) => Promise<void>;
  onSetPushAlertsEnabled: (enabled: boolean) => Promise<void>;
  onSimulateCoreDrop: () => Promise<void>;
  onAdvanceSimulationToHard: () => Promise<void>;
  onResetSimulation: () => Promise<void>;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const AI_MODES: Array<{
  id: AiGatewayTarget;
  title: string;
  subtitle: string;
  defaultEndpoint: string;
}> = [
  {
    id: "mac-studio",
    title: "Mac Studio (M5 Max · C0RE)",
    subtitle: "Optional local MLX inference gateway on campus MGMT VLAN",
    defaultEndpoint: "http://10.10.99.20:8080/v1",
  },
  {
    id: "desktop-pc",
    title: "Desktop PC (Local LLM)",
    subtitle: "Workstation Ollama / OpenAI-compatible local triage endpoint",
    defaultEndpoint: "http://10.10.99.45:11434/v1",
  },
  {
    id: "none",
    title: "Offline / Standalone Mode",
    subtitle: "Healthy default: pure deterministic ICMP, SSH & Nagios-parity rules",
    defaultEndpoint: "",
  },
];

export function ReportsSettingsView({
  devices,
  globalSnmpEnabled,
  aiGateway,
  notificationSettings,
  simulationState,
  onToggleGlobalSnmp,
  onToggleDeviceSnmp,
  onSelectDevice,
  onSetAiGatewayTarget,
  onSetPushAlertsEnabled,
  onSimulateCoreDrop,
  onAdvanceSimulationToHard,
  onResetSimulation,
}: ReportsSettingsViewProps) {
  const [updatingGlobal, setUpdatingGlobal] = useState(false);
  const [updatingAi, setUpdatingAi] = useState(false);
  const [endpointDraft, setEndpointDraft] = useState(aiGateway.endpointUrl);
  const [testToast, setTestToast] = useState<{
    kind: "native" | "fallback";
    message: string;
  } | null>(null);

  const snmpCount = devices.filter((d) => d.capabilities.snmpEnabled).length;
  const unreachableCount = devices.filter((d) => d.effectiveStatus === "unreachable").length;
  const nowMs = Date.now();

  const handleGlobalToggle = async () => {
    setUpdatingGlobal(true);
    try {
      await onToggleGlobalSnmp(!globalSnmpEnabled);
    } finally {
      setUpdatingGlobal(false);
    }
  };

  const handleSelectAiTarget = async (target: AiGatewayTarget, defaultUrl: string) => {
    setUpdatingAi(true);
    try {
      const nextUrl = target === "none" ? endpointDraft : defaultUrl;
      if (target !== "none") setEndpointDraft(defaultUrl);
      await onSetAiGatewayTarget(target, nextUrl);
    } finally {
      setUpdatingAi(false);
    }
  };

  const handleSaveEndpoint = async () => {
    if (aiGateway.target === "none") return;
    setUpdatingAi(true);
    try {
      await onSetAiGatewayTarget(aiGateway.target, endpointDraft);
    } finally {
      setUpdatingAi(false);
    }
  };

  const handleTogglePush = async () => {
    const next = !notificationSettings.pushEnabled;
    if (next && typeof window !== "undefined" && "Notification" in window) {
      try {
        if (Notification.permission === "default") {
          await Notification.requestPermission();
        }
      } catch {
        // Sandboxed preview frames may block permission prompts
      }
    }
    await onSetPushAlertsEnabled(next);
  };

  const handleSendTestAlert = async () => {
    const title = "Nodeus NOC Alert · nub-l4-acc-01";
    const body =
      "Hard Down (3/3 ICMP misses) — Upstream XGigabitEthernet0/0/2 PHY DOWN. Core rule telemetry active.";

    let sentNative = false;
    if (typeof window !== "undefined" && "Notification" in window) {
      try {
        let perm = Notification.permission;
        if (perm === "default") {
          perm = await Notification.requestPermission();
        }
        if (perm === "granted") {
          if ("serviceWorker" in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg && "showNotification" in reg) {
              await reg.showNotification(title, {
                body,
                icon: "/pwa-192x192.png",
                tag: "nodeus-test-alert",
              });
              sentNative = true;
            }
          }
          if (!sentNative) {
            new Notification(title, { body, icon: "/pwa-192x192.png" });
            sentNative = true;
          }
        }
      } catch {
        sentNative = false;
      }
    }

    if (sentNative) {
      setTestToast({
        kind: "native",
        message: "Native browser notification dispatched (plus in-app confirmation).",
      });
    } else {
      setTestToast({
        kind: "fallback",
        message: `${title}: ${body} (Preview iframe or blocked permission — showing in-app fallback toast.)`,
      });
    }

    window.setTimeout(() => {
      setTestToast(null);
    }, 6500);
  };

  const handleExportCsv = () => {
    const header = [
      "hostname",
      "ip",
      "building",
      "floor",
      "role",
      "effective_status",
      "state_type",
      "is_flapping",
      "latency_ms",
      "packet_loss_pct",
      "last_ping_iso",
      "last_ssh_routine_iso",
      "ssh_trigger",
      "last_inventory_iso",
      "snmp_v3_enabled",
    ].join(",");
    const rows = devices.map((d) =>
      [
        d.hostname,
        d.ip,
        `"${d.location.building}"`,
        d.location.floor,
        d.role,
        d.effectiveStatus,
        d.stateType,
        d.isFlapping ? "true" : "false",
        d.ping.latencyMs ?? "timeout",
        d.ping.packetLossPct,
        d.ping.lastPolledAt,
        d.ssh.lastRoutinePollAt,
        d.ssh.lastTriggerType,
        d.ssh.lastInventoryPollAt,
        d.capabilities.snmpEnabled ? "true" : "false",
      ].join(","),
    );
    triggerDownload(
      "nodeus-campus-telemetry.csv",
      [header, ...rows].join("\n"),
      "text/csv;charset=utf-8",
    );
  };

  const handleExportJson = () => {
    triggerDownload(
      "nodeus-campus-telemetry.json",
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          aiGateway,
          telemetryMode: globalSnmpEnabled ? "phase1_plus_snmpv3" : "phase1_icmp_ssh_only",
          deviceCount: devices.length,
          devices,
        },
        null,
        2,
      ),
      "application/json;charset=utf-8",
    );
  };

  const aiOnline =
    aiGateway.enabled && aiGateway.status === "online" && aiGateway.target !== "none";

  return (
    <div className="space-y-6">
      {/* Row 1: AI Assistant (Optional) + Outage Simulation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* AI Assistant (Optional) Card */}
        <section
          aria-label="Optional AI assistant gateway"
          className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-slate-700 shrink-0" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-slate-900">
                    AI Assistant (Optional)
                  </h2>
                  <StatusLabel
                    status={aiOnline ? "ai" : "disabled"}
                    label={aiOnline ? "Gateway Online" : "Standalone Mode"}
                    compact
                  />
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Nodeus operates standalone-first on deterministic ICMP probes, read-only SSH
                  counters, and parent–child reachability rules. Connect an optional local LLM
                  gateway for root-cause hypotheses when available.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {AI_MODES.map((mode) => {
                const selected = aiGateway.target === mode.id;
                const Icon =
                  mode.id === "mac-studio"
                    ? Cpu
                    : mode.id === "desktop-pc"
                      ? Laptop
                      : ShieldCheck;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={updatingAi}
                    onClick={() => void handleSelectAiTarget(mode.id, mode.defaultEndpoint)}
                    className={`text-left rounded-md border p-3 transition-colors space-y-1 ${
                      selected
                        ? "border-slate-900 bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          selected ? "text-slate-900" : "text-slate-400"
                        }`}
                        aria-hidden="true"
                      />
                      {selected && (
                        <span className="font-mono text-[10px] font-semibold text-slate-900">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-slate-900 leading-snug">
                      {mode.title}
                    </p>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      {mode.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {aiGateway.target !== "none" ? (
            <div className="border-t border-slate-100 pt-3.5 flex flex-wrap items-center gap-2">
              <label htmlFor="ai-endpoint-input" className="text-xs font-medium text-slate-600">
                Endpoint URL
              </label>
              <input
                id="ai-endpoint-input"
                type="url"
                value={endpointDraft}
                onChange={(e) => setEndpointDraft(e.target.value)}
                className="flex-1 min-w-[200px] rounded-md border border-slate-200 bg-slate-50/75 px-3 py-1.5 font-mono text-xs text-slate-800 focus:border-slate-400 focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                disabled={updatingAi}
                onClick={() => void handleSaveEndpoint()}
                className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
              >
                Update
              </button>
            </div>
          ) : (
            <div className="border-t border-slate-100 pt-3 text-xs text-slate-500">
              Standalone mode active — zero external inference calls, full Nagios-parity alerting intact.
            </div>
          )}
        </section>

        {/* Outage & Reachability Simulation Control */}
        <section
          aria-label="Live outage simulation"
          className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-slate-700 shrink-0" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900">
                  Live Outage Simulation
                </h2>
              </div>
              <StatusLabel
                status={
                  simulationState.active
                    ? simulationState.stage === "soft"
                      ? "warning"
                      : "down"
                    : "up"
                }
                label={
                  simulationState.active
                    ? simulationState.stage === "soft"
                      ? "Soft · 2/3"
                      : "Core Down"
                    : "Baseline"
                }
                compact
              />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Test parent–child suppression (<span className="font-mono">Unreachable (Parent Down)</span>),{" "}
              <span className="font-mono">Soft 2/3 → Hard Down</span> retry transitions, and
              standalone-vs-AI incident triage directly in the preview.
            </p>

            {simulationState.active && (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700 space-y-1">
                <p className="font-medium text-slate-900">
                  nb-lg-core-01 is simulated Down ({simulationState.stage === "soft" ? "Soft 2/3" : "Hard 3/3"})
                </p>
                <p className="font-mono text-[11px] text-slate-500">
                  {unreachableCount} downstream switches automatically marked Unreachable (Parent Down) &amp; suppressed.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-3.5">
            {!simulationState.active ? (
              <button
                type="button"
                onClick={() => void onSimulateCoreDrop()}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Simulate Core Drop</span>
              </button>
            ) : (
              <>
                {simulationState.stage === "soft" && (
                  <button
                    type="button"
                    onClick={() => void onAdvanceSimulationToHard()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 transition-colors whitespace-nowrap"
                  >
                    <span>Escalate to Hard Down</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void onResetSimulation()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset Simulation</span>
                </button>
              </>
            )}
          </div>
        </section>
      </div>

      {/* Row 2: Notifications & Alert Rules (PWA Push) */}
      <section
        aria-label="Notifications and alert rules"
        className="rounded-lg border border-slate-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-slate-700 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Notifications &amp; Alert Rules
              </h2>
              <StatusLabel
                status={notificationSettings.pushEnabled ? "up" : "disabled"}
                label={notificationSettings.pushEnabled ? "Push Enabled" : "Push Off"}
                compact
              />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Install Nodeus to your phone&apos;s Home Screen (PWA) to receive mobile push alerts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <PWAInstallButton />

            <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2">
              <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                Web Push / Mobile Alerts
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={notificationSettings.pushEnabled}
                aria-label="Toggle Web Push and Mobile Web App Alerts"
                onClick={() => void handleTogglePush()}
                className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                  notificationSettings.pushEnabled
                    ? "border-emerald-500 bg-[#10b981]"
                    : "border-slate-300 bg-slate-200"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                    notificationSettings.pushEnabled ? "translate-x-5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleSendTestAlert()}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Send Test Alert</span>
            </button>
          </div>
        </div>

        {testToast && (
          <div
            role="status"
            className={`rounded-md border px-4 py-3 flex items-start justify-between gap-3 text-xs ${
              testToast.kind === "native"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-sky-200 bg-sky-50 text-slate-800"
            }`}
          >
            <div className="space-y-0.5">
              <p className="font-semibold">
                {testToast.kind === "native"
                  ? "Test Alert Dispatched"
                  : "In-App Alert Fallback Toast"}
              </p>
              <p className="text-slate-700 leading-relaxed">{testToast.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setTestToast(null)}
              aria-label="Dismiss test alert"
              className="rounded p-1 text-slate-500 hover:bg-white/70 hover:text-slate-900"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Read-only Threshold Rules */}
        <div className="border-t border-slate-200 pt-4 space-y-2.5">
          <p className="text-xs font-medium text-slate-700">
            Deterministic Threshold &amp; Suppression Rules (Read-Only)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {notificationSettings.rules.map((rule) => (
              <div
                key={rule.id}
                className="rounded-md border border-slate-200 bg-slate-50/60 p-3 space-y-1"
              >
                <p className="text-xs font-semibold text-slate-900">{rule.label}</p>
                <p className="font-mono text-[11px] text-slate-700">{rule.condition}</p>
                <p className="text-[11px] text-slate-500">→ {rule.action}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Row 3: Telemetry Mode & Global SNMPv3 Toggle */}
      <section
        aria-label="Telemetry mode and polling tiers"
        className="rounded-lg border border-slate-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900">
                Telemetry Mode &amp; Polling Tiers
              </h2>
              <StatusLabel
                status={globalSnmpEnabled ? "up" : "disabled"}
                label={globalSnmpEnabled ? "SNMPv3 Active" : "Phase 1 Only"}
                compact
              />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Phase 1 runs zero-touch ICMP reachability probes paired with staggered read-only SSH{" "}
              <span className="font-mono text-slate-800">show</span> /{" "}
              <span className="font-mono text-slate-800">display</span> sessions—requiring zero
              configuration changes on campus switches. Enable SNMPv3 below when you want
              high-resolution interface throughput, hardware sensors, and optical DOM power
              telemetry.
            </p>
          </div>

          <div className="flex items-center gap-3.5 rounded-lg border border-slate-200 bg-slate-50/80 px-4 py-3 shrink-0">
            <div className="text-right">
              <p className="text-xs font-semibold text-slate-900">Global SNMPv3 Telemetry</p>
              <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                {globalSnmpEnabled
                  ? `Enabled across all ${devices.length} switches`
                  : snmpCount > 0
                    ? `Custom (${snmpCount}/${devices.length} switches active)`
                    : "Off · Phase 1 (ICMP + SSH only)"}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={globalSnmpEnabled}
              aria-label="Global SNMPv3 Telemetry toggle"
              disabled={updatingGlobal}
              onClick={() => void handleGlobalToggle()}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-slate-900 ${
                globalSnmpEnabled
                  ? "border-emerald-500 bg-[#10b981]"
                  : "border-slate-300 bg-slate-200"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                  globalSnmpEnabled ? "translate-x-5.5" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        </div>

        {/* 4 Polling Tiers breakdown */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 border-t border-slate-200 pt-5">
          <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Activity className="h-3.5 w-3.5 text-[#10b981] shrink-0" aria-hidden="true" />
                Tier 1 · ICMP Ping
              </span>
              <span className="font-mono text-[11px] text-emerald-700 font-medium tabular-nums">
                30–60s
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Continuous RTT, jitter, and packet-loss probes across all {devices.length} campus switches.
            </p>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Terminal className="h-3.5 w-3.5 text-sky-600 shrink-0" aria-hidden="true" />
                Tier 2 · SSH Routine
              </span>
              <span className="font-mono text-[11px] text-sky-700 font-medium tabular-nums">
                10–15m
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Staggered read-only CLI batches for CPU, memory, interface errors, and log buffers (plus event-triggered checks on ping fail).
            </p>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Clock className="h-3.5 w-3.5 text-slate-600 shrink-0" aria-hidden="true" />
                Tier 3 · SSH Inventory
              </span>
              <span className="font-mono text-[11px] text-slate-700 tabular-nums">1–6h</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Low-frequency collection of LLDP neighbor tables, VLAN memberships, and running config summaries.
            </p>
          </div>

          <div
            className={`rounded-md border p-3.5 space-y-1.5 transition-colors ${
              snmpCount > 0
                ? "border-emerald-200 bg-emerald-50/50"
                : "border-slate-200 bg-slate-50/60"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Radio
                  className={`h-3.5 w-3.5 shrink-0 ${
                    snmpCount > 0 ? "text-[#10b981]" : "text-slate-400"
                  }`}
                  aria-hidden="true"
                />
                Optional · SNMPv3
              </span>
              <span className="font-mono text-[11px] text-slate-700 tabular-nums">
                {snmpCount}/{devices.length} on
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Unlocks interface Mbps throughput curves, PSU/fan/temp sensors, and SFP+ optical dBm tables.
            </p>
          </div>
        </div>
      </section>

      {/* Row 4: Fleet Telemetry & Export Report */}
      <section
        aria-label="Campus telemetry audit and export"
        className="rounded-lg border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Fleet Polling Audit &amp; Shift Handover Export
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Per-device SNMPv3 capability overrides and deterministic CSV / JSON snapshots
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <FileJson className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
              <span>Export JSON</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500 bg-slate-50/80">
                <th className="py-2.5 px-4">Device</th>
                <th className="py-2.5 px-3">Location</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Last Ping</th>
                <th className="py-2.5 px-3">Last SSH Routine</th>
                <th className="py-2.5 px-3">Last Inventory</th>
                <th className="py-2.5 px-4 text-right">SNMPv3</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {devices.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50/90 transition-colors">
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSelectDevice(d.id)}
                      className="text-left group"
                    >
                      <span className="font-mono font-semibold text-slate-900 group-hover:text-sky-700 transition-colors">
                        {d.hostname}
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-slate-500">{d.ip}</span>
                    </button>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                    {d.location.building} · L{d.location.floor}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusLabel status={d.effectiveStatus} compact />
                      <DeviceStateBadges
                        effectiveStatus={d.effectiveStatus}
                        stateType={d.stateType}
                        retryCount={d.retryCount}
                        isFlapping={d.isFlapping}
                        acknowledged={Boolean(d.acknowledgement?.acknowledged)}
                      />
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-emerald-700 font-medium tabular-nums whitespace-nowrap">
                    {formatRelativeTime(d.ping.lastPolledAt, nowMs)}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                    {formatRelativeTime(d.ssh.lastRoutinePollAt, nowMs)}
                    <span className="ml-1.5 text-slate-400">({d.ssh.lastTriggerType})</span>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                    {formatRelativeTime(d.ssh.lastInventoryPollAt, nowMs)}
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={d.capabilities.snmpEnabled}
                      aria-label={`Toggle SNMPv3 for ${d.hostname}`}
                      onClick={() => void onToggleDeviceSnmp(d.id, !d.capabilities.snmpEnabled)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors ${
                        d.capabilities.snmpEnabled
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 font-medium"
                          : "border-slate-200 bg-slate-100 text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {d.capabilities.snmpEnabled ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          <span>SNMPv3 On</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Off</span>
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
