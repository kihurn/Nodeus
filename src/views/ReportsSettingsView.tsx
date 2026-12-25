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
  KeyRound,
  Laptop,
  Radar,
  Radio,
  RotateCcw,
  Server,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { AiGatewaySettingsSection } from "../components/AiGatewaySettingsSection";
import {
  SecuritySettingsSection,
  type AuthSecurityStatus,
} from "../components/SecuritySettingsSection";
import { SshAllowlistSection } from "../components/SshAllowlistSection";
import { SshHostKeysSection } from "../components/SshHostKeysSection";
import { DeviceStateBadges, StatusLabel } from "../components/StatusLabel";
import type {
  CollectorConnectionInfo,
  SimulationState,
} from "../services/dataTypes";
import type {
  AiGatewayConfig,
  AiGatewayTarget,
  NotificationSettings,
  SwitchDevice,
} from "../types/nodeus";
import { floorLabel, ROLE_LABELS } from "../utils/hostnameParser";
import { formatRelativeTime } from "../utils/time";

interface ReportsSettingsViewProps {
  devices: SwitchDevice[];
  globalSnmpEnabled: boolean;
  aiGateway: AiGatewayConfig;
  notificationSettings: NotificationSettings;
  simulationState: SimulationState;
  connectionInfo: CollectorConnectionInfo | null;
  onToggleGlobalSnmp: (enabled: boolean) => Promise<void>;
  onToggleDeviceSnmp: (deviceId: string, enabled: boolean) => Promise<void>;
  onSelectDevice: (deviceId: string) => void;
  onSetAiGatewayTarget: (target: AiGatewayTarget, endpointUrl?: string) => Promise<void>;
  onSetPushAlertsEnabled: (enabled: boolean) => Promise<void>;
  onSimulateCoreDrop: () => Promise<void>;
  onAdvanceSimulationToHard: () => Promise<void>;
  onResetSimulation: () => Promise<void>;
  onNavigateDiscovery?: () => void;
  securityStatus?: AuthSecurityStatus | null;
  onRefreshSecurityStatus?: () => Promise<void>;
  isDevPreview?: boolean;
  isSandbox?: boolean;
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
    subtitle: "Optional local MLX inference gateway on MGMT VLAN",
    defaultEndpoint: "http://10.10.99.20:8080/v1",
  },
  {
    id: "desktop-pc",
    title: "Desktop PC (Local LLM)",
    subtitle: "Workstation Ollama / OpenAI-compatible triage endpoint",
    defaultEndpoint: "http://10.10.99.45:11434/v1",
  },
  {
    id: "none",
    title: "Offline / Standalone Mode",
    subtitle: "Healthy default: pure deterministic ICMP & SSH rules",
    defaultEndpoint: "",
  },
];

const SETTINGS_TABS = [
  { id: "account", label: "Account and users" },
  { id: "switches", label: "Switch access" },
  { id: "ai", label: "AI" },
  { id: "reports", label: "Reports" },
  { id: "sample", label: "Sample data" },
] as const;

export function ReportsSettingsView({
  devices,
  globalSnmpEnabled,
  aiGateway,
  notificationSettings,
  simulationState,
  connectionInfo,
  onToggleGlobalSnmp,
  onToggleDeviceSnmp,
  onSelectDevice,
  onSetAiGatewayTarget,
  onSetPushAlertsEnabled,
  onSimulateCoreDrop,
  onAdvanceSimulationToHard,
  onResetSimulation,
  onNavigateDiscovery,
  securityStatus = null,
  onRefreshSecurityStatus,
  isDevPreview = false,
  isSandbox = false,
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
  const isLive = connectionInfo?.mode === "live";
  const [tab, setTab] = useState<(typeof SETTINGS_TABS)[number]["id"]>("account");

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
    const title = "Nodeus NOC Alert · nub-level_4-mdf_01";
    const body =
      "Hard Down (3/3 ICMP misses) — Upstream XGigabitEthernet0/0/2 PHY DOWN. Rule telemetry active.";

    let sentNative = false;
    if (typeof window !== "undefined" && "Notification" in window) {
      try {
        let perm = Notification.permission;
        if (perm === "default") {
          perm = await Notification.requestPermission();
        }
        if (perm === "granted") {
          new Notification(title, { body });
          sentNative = true;
        }
      } catch {
        sentNative = false;
      }
    }

    setTestToast(
      sentNative
        ? {
            kind: "native",
            message: "Browser notification dispatched.",
          }
        : {
            kind: "fallback",
            message: `${title}: ${body} (Preview iframe or blocked permission — in-app fallback shown.)`,
          },
    );

    window.setTimeout(() => setTestToast(null), 6500);
  };

  const handleExportCsv = () => {
    const header = [
      "hostname",
      "ip",
      "building",
      "floor",
      "room",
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
        `"${d.location.room}"`,
        d.role,
        d.effectiveStatus,
        d.stateType,
        d.isFlapping ? "true" : "false",
        d.ping.latencyMs ?? (d.ping.history24.length ? "timeout" : ""),
        d.ping.history24.length ? d.ping.packetLossPct : "",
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
          mode: connectionInfo?.mode ?? "demo",
          aiGateway,
          telemetryMode: globalSnmpEnabled ? "icmp_ssh_snmpv3" : "icmp_ssh_only",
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
    <div className="space-y-6 nodeus-fade-up">
      <div role="tablist" aria-label="Settings" className="flex flex-wrap gap-1 border-b border-[#d7d7db]">
        {SETTINGS_TABS.filter((t) => t.id !== "sample" || !isLive).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3.5 py-2 text-xs font-medium transition-colors ${
              tab === t.id
                ? "border-[#fcbd1c] text-[#21201e]"
                : "border-transparent text-[#6e6a62] hover:text-[#21201e]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "account" && (
        <>
      {/* Row -1: Authentication, MFA, RBAC & Security Audit Log */}
      <SecuritySettingsSection
        securityStatus={securityStatus}
        onRefreshSecurityStatus={onRefreshSecurityStatus ?? (async () => {})}
        isDevPreview={isDevPreview}
      />
        </>
      )}

      {tab === "ai" && (
        <>
      {/* Row -0.5: Hardened AI Gateway, 3-Layer Privacy Airlock & Scrubber Lab */}
      <AiGatewaySettingsSection
        isAdmin={securityStatus?.role === "admin"}
        isOfflineOrPreview={isDevPreview || !securityStatus}
      />
        </>
      )}

      {tab === "switches" && (
        <>
      {/* Row -0.25: Strict Read-Only SSH Command Guardrail */}
      <SshAllowlistSection
        canInspect={
          isDevPreview ||
          !securityStatus ||
          securityStatus.role === "admin" ||
          securityStatus.role === "operator"
        }
        isOfflineOrPreview={isDevPreview || !securityStatus}
      />

      {/* Row -0.1: SSH Host-Key Pinning (TOFU) */}
      <SshHostKeysSection
        isAdmin={securityStatus?.role === "admin"}
        isOfflineOrPreview={isDevPreview || !securityStatus}
        isSandbox={isSandbox}
      />

      {/* Row 0: Live Collector Connection Card (Plug-and-Play Readiness) */}
      <section
        aria-label="Live collector connection"
        className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <Server className="h-4 w-4 text-[#d97706] shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#21201e]">
                Live Collector Setup
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  isLive
                    ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                    : "border-[#c4c4ca] bg-[#e9e9eb] text-[#21201e]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isLive ? "bg-[#059669]" : "bg-[#d97706]"}`}
                />
                {isLive ? "LIVE MODE" : "DEMO DATASET"}
              </span>
            </div>
            <p className="text-xs text-[#54514b] leading-relaxed">
              Subnets, seed switches and read-only credentials are set in Discovery. Credentials are
              encrypted on the server and never sent back to the browser.
            </p>
          </div>

          {onNavigateDiscovery && (
            <button
              type="button"
              onClick={onNavigateDiscovery}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#21201e] bg-[#21201e] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
            >
              <Radar className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Auto-Discovery</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6e6a62]">
              Seed Subnets (CIDR)
            </p>
            <p className="font-mono text-xs text-[#21201e] truncate">
              {connectionInfo?.seedCidrs.length
                ? connectionInfo.seedCidrs.join(", ")
                : "Not configured"}
            </p>
          </div>

          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6e6a62]">
              Seed Core Routers
            </p>
            <p className="font-mono text-xs text-[#21201e] truncate">
              {connectionInfo?.seedRouters.length
                ? connectionInfo.seedRouters.join(", ")
                : "Not configured"}
            </p>
          </div>

          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6e6a62] flex items-center gap-1">
              <KeyRound className="h-3 w-3" aria-hidden="true" />
              Read-Only SSH
            </p>
            <p className="font-mono text-xs text-[#21201e]">
              <span
                className={
                  connectionInfo?.sshKeyConfigured ? "text-[#059669] font-semibold" : "text-[#6e6a62]"
                }
              >
                {connectionInfo?.sshKeyConfigured ? "Stored in vault" : "Not configured"}
              </span>
            </p>
          </div>

          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6e6a62]">
              Optional Integrations
            </p>
            <p className="font-mono text-xs text-[#21201e]">
              SNMPv3: {connectionInfo?.snmpConfigured ? "Configured" : "Off"}
            </p>
          </div>
        </div>

      </section>
        </>
      )}

      {tab === "sample" && (
        <>
      {/* Row 1: AI Assistant (Optional) + Outage Simulation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section
          aria-label="Optional AI assistant gateway"
          className="lg:col-span-7 rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-6 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-[#21201e] shrink-0" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-[#21201e]">
                    AI Assistant (Optional)
                  </h2>
                  <StatusLabel
                    status={aiOnline ? "ai" : "disabled"}
                    label={aiOnline ? "Connected" : "Standalone"}
                    compact
                  />
                </div>
                <p className="text-xs text-[#54514b] leading-relaxed">
                  Nodeus operates standalone-first on ICMP probes, read-only SSH counters, and
                  parent–child reachability rules. Optionally connect a local LLM gateway.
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
                        ? "border-[#c4c4ca] bg-[#f0f0f1]"
                        : "border-[#d7d7db] bg-[#f0f0f1] hover:border-[#c4c4ca]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          selected ? "text-[#21201e]" : "text-[#6e6a62]"
                        }`}
                        aria-hidden="true"
                      />
                      {selected && (
                        <span className="font-mono text-[10px] font-bold text-[#21201e]">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-[#21201e] leading-snug">
                      {mode.title}
                    </p>
                    <p className="text-[11px] text-[#6e6a62] leading-relaxed">
                      {mode.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {aiGateway.target !== "none" ? (
            <div className="border-t border-[#d7d7db] pt-3.5 flex flex-wrap items-center gap-2">
              <label htmlFor="ai-endpoint-input" className="text-xs font-medium text-[#54514b]">
                Endpoint URL
              </label>
              <input
                id="ai-endpoint-input"
                type="url"
                value={endpointDraft}
                onChange={(e) => setEndpointDraft(e.target.value)}
                className="flex-1 min-w-[200px] rounded-md border border-[#d7d7db] bg-[#f0f0f1] px-3 py-1.5 font-mono text-xs text-[#21201e] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none"
              />
              <button
                type="button"
                disabled={updatingAi}
                onClick={() => void handleSaveEndpoint()}
                className="rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-3 py-1.5 text-xs font-medium text-[#21201e] hover:bg-[#d7d7db] transition-colors"
              >
                Update
              </button>
            </div>
          ) : (
            <div className="border-t border-[#d7d7db] pt-3 text-xs text-[#6e6a62]">
              Standalone mode active — zero external inference calls, full rule alerting intact.
            </div>
          )}
        </section>

        {/* Outage & Reachability Simulation Control */}
        <section
          aria-label="Outage simulation"
          className="lg:col-span-5 rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-6 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-[#d97706] shrink-0" aria-hidden="true" />
                <h2 className="text-base font-semibold text-[#21201e]">Outage Simulation</h2>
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
            <p className="text-xs text-[#54514b] leading-relaxed">
              Test parent–child suppression, <span className="font-mono">Soft 2/3 → Hard Down</span>{" "}
              escalation, and incident triage on the live canvas.
            </p>

            {simulationState.active && (
              <div className="rounded-md border border-[#c4c4ca] bg-[#f0f0f1] px-3 py-2.5 text-xs text-[#21201e] space-y-1">
                <p className="font-semibold">
                  nb-level_lg-mdf_01 simulated Down (
                  {simulationState.stage === "soft" ? "Soft 2/3" : "Hard 3/3"})
                </p>
                <p className="font-mono text-[11px] text-[#54514b]">
                  {unreachableCount} downstream devices marked Unreachable &amp; suppressed.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 border-t border-[#d7d7db] pt-3.5">
            {!simulationState.active ? (
              <button
                type="button"
                onClick={() => void onSimulateCoreDrop()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#21201e] bg-[#21201e] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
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
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#21201e] bg-[#21201e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
                  >
                    <span>Escalate to Hard Down</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void onResetSimulation()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-3.5 py-2 text-xs font-semibold text-[#21201e] hover:bg-[#d7d7db] transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              </>
            )}
          </div>
        </section>
      </div>

      {/* Row 2: Browser Notifications & Alert Rules */}
      <section
        aria-label="Notifications and alert rules"
        className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-[#21201e] shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#21201e]">
                Notifications &amp; Alert Rules
              </h2>
              <StatusLabel
                status={notificationSettings.pushEnabled ? "up" : "disabled"}
                label={notificationSettings.pushEnabled ? "Active" : "Muted"}
                compact
              />
            </div>
            <p className="text-xs text-[#54514b] leading-relaxed">
              Send native desktop browser alerts on Hard Down, link degradation, and flapping
              transitions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="flex items-center gap-2.5 rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-3.5 py-2">
              <span className="text-xs font-semibold text-[#21201e] whitespace-nowrap">
                Browser Alerts
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={notificationSettings.pushEnabled}
                aria-label="Toggle browser notifications"
                onClick={() => void handleTogglePush()}
                className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                  notificationSettings.pushEnabled
                    ? "border-[#059669] bg-[#059669]"
                    : "border-[#c4c4ca] bg-[#d7d7db]"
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
              className="inline-flex items-center gap-1.5 rounded-md border border-[#21201e] bg-[#21201e] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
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
                : "border-[#c4c4ca] bg-[#f0f0f1] text-[#21201e]"
            }`}
          >
            <div className="space-y-0.5">
              <p className="font-semibold">
                {testToast.kind === "native" ? "Alert Dispatched" : "In-App Alert Preview"}
              </p>
              <p className="text-[#54514b] leading-relaxed">{testToast.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setTestToast(null)}
              aria-label="Dismiss test alert"
              className="rounded p-1 text-[#6e6a62] hover:bg-white/70 hover:text-[#21201e]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="border-t border-[#d7d7db] pt-4 space-y-2.5">
          <p className="text-xs font-medium text-[#54514b]">
            Threshold &amp; Suppression Rules (Read-Only)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {notificationSettings.rules.map((rule) => (
              <div
                key={rule.id}
                className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3 space-y-1"
              >
                <p className="text-xs font-semibold text-[#21201e]">{rule.label}</p>
                <p className="font-mono text-[11px] text-[#54514b]">{rule.condition}</p>
                <p className="text-[11px] text-[#6e6a62]">→ {rule.action}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Row 3: Telemetry Mode & Global SNMPv3 Toggle */}
      <section
        aria-label="Telemetry mode and polling tiers"
        className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold text-[#21201e]">
                Telemetry &amp; Polling Tiers
              </h2>
              <StatusLabel
                status={globalSnmpEnabled ? "up" : "disabled"}
                label={globalSnmpEnabled ? "SNMPv3 Active" : "ICMP + SSH"}
                compact
              />
            </div>
            <p className="text-xs text-[#54514b] leading-relaxed">
              Zero-touch ICMP reachability probes paired with staggered read-only SSH sessions.
              Toggle SNMPv3 to unlock throughput graphs, chassis sensors, and SFP+ DOM optics.
            </p>
          </div>

          <div className="flex items-center gap-3.5 rounded-lg border border-[#d7d7db] bg-[#e9e9eb] px-4 py-3 shrink-0">
            <div className="text-right">
              <p className="text-xs font-semibold text-[#21201e]">Global SNMPv3</p>
              <p className="font-mono text-[11px] text-[#6e6a62] tabular-nums">
                {globalSnmpEnabled
                  ? `Enabled (${devices.length}/${devices.length})`
                  : snmpCount > 0
                    ? `Custom (${snmpCount}/${devices.length})`
                    : "Off · ICMP + SSH only"}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={globalSnmpEnabled}
              aria-label="Global SNMPv3 Telemetry toggle"
              disabled={updatingGlobal}
              onClick={() => void handleGlobalToggle()}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                globalSnmpEnabled
                  ? "border-[#059669] bg-[#059669]"
                  : "border-[#c4c4ca] bg-[#d7d7db]"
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

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 border-t border-[#d7d7db] pt-5">
          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#21201e]">
                <Activity className="h-3.5 w-3.5 text-[#059669] shrink-0" aria-hidden="true" />
                ICMP Ping
              </span>
              <span className="font-mono text-[11px] text-[#059669] font-semibold tabular-nums">
                30–60s
              </span>
            </div>
            <p className="text-[11px] text-[#6e6a62] leading-relaxed">
              RTT, jitter, and packet-loss probes across {devices.length} devices.
            </p>
          </div>

          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#21201e]">
                <Terminal className="h-3.5 w-3.5 text-[#d97706] shrink-0" aria-hidden="true" />
                SSH Routine
              </span>
              <span className="font-mono text-[11px] text-[#b45309] font-semibold tabular-nums">
                10–15m
              </span>
            </div>
            <p className="text-[11px] text-[#6e6a62] leading-relaxed">
              CPU, memory, interface errors, and log buffers (event-triggered on ping fail).
            </p>
          </div>

          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#21201e]">
                <Clock className="h-3.5 w-3.5 text-[#6e6a62] shrink-0" aria-hidden="true" />
                SSH Inventory
              </span>
              <span className="font-mono text-[11px] text-[#54514b] tabular-nums">1–6h</span>
            </div>
            <p className="text-[11px] text-[#6e6a62] leading-relaxed">
              LLDP neighbors, VLAN tables, and running config snapshots.
            </p>
          </div>

          <div
            className={`rounded-md border p-3.5 space-y-1.5 transition-colors ${
              snmpCount > 0
                ? "border-emerald-200 bg-emerald-50/50"
                : "border-[#d7d7db] bg-[#f0f0f1]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#21201e]">
                <Radio
                  className={`h-3.5 w-3.5 shrink-0 ${
                    snmpCount > 0 ? "text-[#059669]" : "text-[#6e6a62]"
                  }`}
                  aria-hidden="true"
                />
                SNMPv3
              </span>
              <span className="font-mono text-[11px] text-[#54514b] tabular-nums">
                {snmpCount}/{devices.length} on
              </span>
            </div>
            <p className="text-[11px] text-[#6e6a62] leading-relaxed">
              Optional Mbps curves, PSU/fan/temp sensors, and SFP+ optics.
            </p>
          </div>
        </div>
      </section>
        </>
      )}

      {tab === "reports" && (
        <>
      {/* Row 4: Fleet Polling Audit & Export Report */}
      <section
        aria-label="Campus telemetry audit and export"
        className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d7d7db] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-[#21201e]">
              Fleet Polling Audit &amp; Export
            </h2>
            <p className="text-xs text-[#6e6a62] mt-0.5">
              {isLive ? "CSV / JSON handover snapshots" : "Per-device SNMPv3 overrides and CSV / JSON handover snapshots"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-[#f0f0f1] px-3 py-1.5 text-xs font-medium text-[#21201e] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-[#54514b]" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#21201e] bg-[#21201e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
            >
              <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export JSON</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#d7d7db] text-[11px] font-medium text-[#6e6a62] bg-[#e9e9eb]/70">
                <th className="py-2.5 px-4">Device</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3">Location</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Last Ping</th>
                <th className="py-2.5 px-3">Last SSH</th>
                <th className="py-2.5 px-3">Inventory</th>
                {!isLive && <th className="py-2.5 px-4 text-right">SNMPv3</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#d7d7db]/60 text-xs">
              {devices.map((d) => (
                <tr key={d.id} className="hover:bg-[#e9e9eb]/50 transition-colors">
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSelectDevice(d.id)}
                      className="text-left group"
                    >
                      <span className="font-mono font-semibold text-[#21201e] group-hover:text-[#b45309] transition-colors">
                        {d.hostname}
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-[#6e6a62]">{d.ip}</span>
                    </button>
                  </td>
                  <td className="py-2.5 px-3 text-[#54514b] whitespace-nowrap">
                    {ROLE_LABELS[d.role]}
                  </td>
                  <td className="py-2.5 px-3 text-[#54514b] whitespace-nowrap">
                    {d.location.building} · {floorLabel(d.location.floor)}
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
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#059669] font-medium tabular-nums whitespace-nowrap">
                    {formatRelativeTime(d.ping.lastPolledAt, nowMs)}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#21201e] tabular-nums whitespace-nowrap">
                    {formatRelativeTime(d.ssh.lastRoutinePollAt, nowMs)}
                    {!isLive && <span className="ml-1.5 text-[#6e6a62]">({d.ssh.lastTriggerType})</span>}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#6e6a62] tabular-nums whitespace-nowrap">
                    {formatRelativeTime(d.ssh.lastInventoryPollAt, nowMs)}
                  </td>
                  {!isLive && (
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={d.capabilities.snmpEnabled}
                      aria-label={`Toggle SNMPv3 for ${d.hostname}`}
                      onClick={() => void onToggleDeviceSnmp(d.id, !d.capabilities.snmpEnabled)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors ${
                        d.capabilities.snmpEnabled
                          ? "border-emerald-200 bg-emerald-50 text-[#059669] font-medium"
                          : "border-[#d7d7db] bg-[#e9e9eb] text-[#54514b] hover:text-[#21201e]"
                      }`}
                    >
                      {d.capabilities.snmpEnabled ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          <span>On</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Off</span>
                        </>
                      )}
                    </button>
                  </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
        </>
      )}
    </div>
  );
}
