import { BUILDING_DIRECTORY } from "../utils/hostnameParser";
import { buildBuildingSummaries, buildRoleSummaries, worstIncident } from "./summaries";
import type {
  AiGatewayConfig,
  AiIncident,
  BuildingCode,
  CampusFloor,
  CampusLogEntry,
  DeviceRole,
  DeviceStatus,
  DriftFinding,
  EffectiveDeviceStatus,
  NotificationSettings,
  OverviewSummary,
  StateChangeEvent,
  SwitchConfigSnapshot,
  SwitchDevice,
} from "../types/nodeus";
import type {
  ManagedAuditLogItem,
  OnboardingStatusResponse,
  ScaleMembersQuery,
  ScaleMembersResult,
  SimulationState,
} from "./dataTypes";

/** One row of GET /api/managed/devices (server/collector.ts, LiveDevice) */
export interface ManagedDeviceApiRow {
  id: string;
  hostname: string;
  mgmt_ip: string;
  vendor: string;
  os_version: string | null;
  model: string | null;
  role: string;
  building: string | null;
  floor: string | null;
  status: string;
  parent_device_id: string | null;
  effective: string;
  down_behind: string | null;
  health: {
    last_ping_at: string | null;
    latency_ms: number | null;
    fails: number;
    last_ssh_at: string | null;
    ssh_error: string | null;
    since: string | null;
    ack_by: string | null;
    ack_note: string | null;
    ack_at: string | null;
    maint_until: string | null;
    maint_reason: string | null;
  } | null;
  samples: Array<{ at: number; ms: number | null }>;
  facts: {
    interfaces: Array<{ name: string; up: boolean; description: string; speed: string; errors: number }>;
    neighbors: Array<{ localPort: string; name: string; remotePort: string; ip: string | null }>;
  } | null;
}

export interface LiveDevicesResponse {
  devices: ManagedDeviceApiRow[];
  latency: Array<{ at: number; avg_ms: number | null; p95_ms: number | null; loss_pct: number }>;
  collector: { pingSeconds: number; sshSeconds: number; error: string | null } | null;
}

const VALID_ROLES = new Set<DeviceRole>([
  "router",
  "firewall",
  "load_balancer",
  "core",
  "distribution",
  "access",
  "wlc",
  "ap",
]);

export const VENDOR_NAMES: Record<string, string> = {
  huawei_vrp: "Huawei",
  cisco_iosxe: "Cisco",
  aruba_aoscx: "Aruba",
  dell_os10: "Dell",
  nokia_srl: "Nokia",
  linux: "Lab",
};

function buildingCodeOf(name: string | null): BuildingCode {
  // Known names map to the campus codes; any other building keeps its own code
  const n = (name ?? "").trim().toLowerCase();
  const known = Object.entries(BUILDING_DIRECTORY).find(([c, label]) => c === n || label.toLowerCase() === n);
  return (known?.[0] ?? (n || "none")) as BuildingCode;
}

const EFFECTIVE = new Set(["up", "degraded", "down", "unreachable", "maintenance", "prepared"]);

export function toSwitchDevice(row: ManagedDeviceApiRow): SwitchDevice {
  const h = row.health;
  const effective = (EFFECTIVE.has(row.effective) ? row.effective : "unknown") as EffectiveDeviceStatus;
  // Charts only know three states; "Not checked" has no samples to draw
  const pingStatus: DeviceStatus =
    row.status === "down" ? "down" : row.status === "degraded" ? "degraded" : "up";
  const lost = row.samples.filter((s) => s.ms === null).length;
  const code = buildingCodeOf(row.building);
  const floor = (row.floor ?? "").trim().toUpperCase() as CampusFloor;
  return {
    id: row.id,
    hostname: row.hostname,
    ip: row.mgmt_ip,
    role: VALID_ROLES.has(row.role as DeviceRole) ? (row.role as DeviceRole) : "access",
    vendor: VENDOR_NAMES[row.vendor] ?? "Unknown brand",
    model: row.model ?? "",
    osVersion: row.os_version ?? "—",
    uplinkParentId: row.parent_device_id ?? undefined,
    stateType: h && h.fails > 0 && row.status !== "down" ? "soft" : "hard",
    retryCount: h ? `${Math.min(h.fails, 3)}/3` : undefined,
    isFlapping: false,
    effectiveStatus: effective,
    unreachableParentHostname: row.down_behind ?? undefined,
    acknowledgement: h?.ack_by
      ? { acknowledged: true, owner: h.ack_by, note: h.ack_note ?? "", acknowledgedAt: h.ack_at ?? "" }
      : undefined,
    maintenance:
      effective === "maintenance" && h?.maint_until
        ? {
            enabled: true,
            durationLabel: `until ${new Date(h.maint_until).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}`,
            reason: h.maint_reason ?? "",
            startedAt: "",
          }
        : undefined,
    location: {
      building: BUILDING_DIRECTORY[code] ?? row.building ?? "No building",
      buildingCode: code,
      floor,
      room: "",
      mapNodeId: row.id,
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: pingStatus,
      intervalSeconds: 30,
      latencyMs: h?.latency_ms != null ? Math.max(0.1, Math.round(h.latency_ms * 10) / 10) : null,
      packetLossPct: row.samples.length ? Math.round((100 * lost) / row.samples.length) : 0,
      history24: row.samples.map((s) => ({
        ts: new Date(s.at).toISOString(),
        latencyMs: s.ms,
        lossPct: s.ms === null ? 100 : 0,
        status: s.ms === null ? "down" : "up",
      })),
      lastPolledAt: h?.last_ping_at ?? "",
    },
    ssh: {
      cpuPct: null,
      memoryPct: null,
      uptime: "—",
      reachable: Boolean(h?.last_ssh_at && !h.ssh_error),
      lastRoutinePollAt: h?.last_ssh_at ?? "",
      lastInventoryPollAt: h?.last_ssh_at ?? "",
      lastTriggerType: "routine",
      interfaces: (row.facts?.interfaces ?? []).map((i) => ({
        name: i.name,
        status: i.up ? "up" : "down",
        speed: i.speed,
        crcErrors: 0,
        inputErrors: i.errors,
        description: i.description,
      })),
      lldpNeighbors: (row.facts?.neighbors ?? []).map((n) => ({
        localPort: n.localPort,
        neighborName: n.name,
        remotePort: n.remotePort,
        managementIp: n.ip ?? undefined,
      })),
      vlanSummary: [],
      configSummary: h?.ssh_error ?? "",
      recentLogs: [],
      rawCliOutputs: [],
    },
  };
}

/** Problems worth an engineer's time: every device that is down or slow, not the ones behind it. */
export function buildLiveIncidents(devices: SwitchDevice[], since: Map<string, string>): AiIncident[] {
  return devices
    .filter((d) => d.effectiveStatus === "down" || d.effectiveStatus === "degraded")
    .map((d) => {
      const down = d.effectiveStatus === "down";
      const behind = devices.filter((x) => x.unreachableParentHostname === d.hostname);
      const errors = d.ssh.interfaces.filter((i) => i.inputErrors > 0);
      const parent = devices.find((x) => x.id === d.uplinkParentId);
      return {
        id: `live-${d.id}`,
        title: down ? `${d.hostname} is down` : `${d.hostname} answers slowly`,
        severity: down ? "critical" : "warning",
        status: d.acknowledgement ? "acknowledged" : "active",
        createdAt: since.get(d.id) ?? d.ping.lastPolledAt,
        rootCauseDeviceId: d.id,
        rootCauseHostname: d.hostname,
        affectedDeviceIds: [d.id, ...behind.map((x) => x.id)],
        affectedHostnames: [d.hostname, ...behind.map((x) => x.hostname)],
        affectedBuildingCodes: [d.location.buildingCode],
        suppressedChildIds: behind.map((x) => x.id),
        suppressedChildHostnames: behind.map((x) => x.hostname),
        deterministicSummary: down
          ? `No answer to 3 pings in a row on ${d.ip}.${parent ? ` Its uplink ${parent.hostname} is ${parent.effectiveStatus}.` : ""}`
          : `Response time ${d.ping.latencyMs} ms on ${d.ip}.`,
        interfaceErrorsSummary: errors.length
          ? errors.map((i) => `${i.name}: ${i.inputErrors} errors`).join(", ")
          : !d.ssh.lastRoutinePollAt
            ? "no SSH check yet"
            : d.ssh.reachable
              ? "no port errors at the last SSH check"
              : "no port errors at the last successful SSH check",
        acknowledgement: d.acknowledgement,
        remediationPreview: {
          command: down ? "Check power, then the uplink cable" : "Check the uplink for errors or overload",
          undoCommand: "",
          description: parent ? `Uplink: ${parent.hostname}` : "No uplink is recorded",
          readOnlyLocked: true,
        },
      };
    });
}

export function getEmptyAiGatewayConfig(): AiGatewayConfig {
  return {
    enabled: false,
    target: "none",
    status: "disabled",
    endpointUrl: "",
  };
}

export function getDefaultNotificationSettings(): NotificationSettings {
  return {
    pushEnabled: false,
    rules: [],
  };
}

export function getIdleSimulationState(): SimulationState {
  return { active: false, stage: "idle" };
}

export function buildLiveOverview(
  devices: SwitchDevice[],
  pendingDiscoveryCount = 0,
  latency: LiveDevicesResponse["latency"] = [],
  incidents: AiIncident[] = [],
  events: StateChangeEvent[] = [],
  pollSeconds = 30,
  sshSeconds = 300,
  aiModel = "",
): OverviewSummary {
  const count = (status: EffectiveDeviceStatus) =>
    devices.filter((d) => d.effectiveStatus === status).length;
  const rtts = devices.map((d) => d.ping.latencyMs).filter((v): v is number => v !== null);
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    totalDevices: devices.length,
    upCount: count("up"),
    degradedCount: count("degraded"),
    downCount: count("down"),
    unreachableCount: count("unreachable"),
    maintenanceCount: count("maintenance"),
    suppressedAlertsCount: count("unreachable") + count("maintenance"),
    acknowledgedCount: devices.filter((d) => d.acknowledgement).length,
    avgRttMs: rtts.length ? round(rtts.reduce((a, b) => a + b, 0) / rtts.length) : null,
    activeAlertsCount: incidents.filter((i) => !i.acknowledgement).length,
    pendingDiscoveryCount,
    lastPollIso: devices.map((d) => d.ping.lastPolledAt).sort().pop() ?? "",
    pollIntervalSeconds: pollSeconds,
    sshRoutineIntervalLabel: `${Math.round(sshSeconds / 60)}m`,
    sshInventoryIntervalLabel: `${Math.round(sshSeconds / 60)}m`,
    globalSnmpEnabled: false,
    snmpEnabledDeviceCount: 0,
    aiGateway: aiModel
      ? { enabled: true, target: "desktop-pc", status: "online", endpointUrl: "", model: aiModel }
      : getEmptyAiGatewayConfig(),
    simulationActive: false,
    buildings: buildBuildingSummaries(devices),
    roleSummaries: buildRoleSummaries(devices),
    latencySeries24h: latency.map((p) => ({
      ts: new Date(p.at).toISOString(),
      label: new Date(p.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
      avgRttMs: round(p.avg_ms ?? 0),
      p95RttMs: round(p.p95_ms ?? 0),
      lossPct: round(p.loss_pct),
    })),
    recentStateChanges: events,
    topIncident: worstIncident(incidents),
    collectors: [],
  };
}

/**
 * Pure live API adapter. Contains ZERO imports from mockData or assuranceData.
 * Honest failure rule: non-2xx responses throw; zero DB rows return empty arrays.
 */
export async function fetchLiveOnboardingStatus(
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<OnboardingStatusResponse> {
  const res = await fetchFn("/api/onboarding/status");
  if (!res.ok) {
    throw new Error(`Onboarding status unavailable (HTTP ${res.status})`);
  }
  return (await res.json()) as OnboardingStatusResponse;
}

export async function fetchLiveDevices(
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<LiveDevicesResponse> {
  const res = await fetchFn("/api/managed/devices");
  if (!res.ok) throw new Error(`Failed to load managed devices (HTTP ${res.status})`);
  return (await res.json()) as LiveDevicesResponse;
}

interface DeviceEventRow {
  id: string;
  at: string;
  device_id: string;
  severity: "info" | "warning" | "critical";
  message: string;
  hostname: string;
  mgmt_ip: string;
  building: string | null;
  floor: string | null;
}

export async function fetchLiveLogs(
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<CampusLogEntry[]> {
  const res = await fetchFn("/api/managed/logs");
  if (!res.ok) throw new Error(`Failed to load logs (HTTP ${res.status})`);
  const data = (await res.json()) as { events: ManagedAuditLogItem[]; deviceEvents: DeviceEventRow[] };
  const fromDevices = data.deviceEvents.map((e): CampusLogEntry => {
    const code = buildingCodeOf(e.building);
    return {
      id: e.id,
      timestamp: e.at,
      deviceId: e.device_id,
      hostname: e.hostname,
      ip: e.mgmt_ip,
      building: BUILDING_DIRECTORY[code] ?? e.building ?? "No building",
      buildingCode: code,
      floor: (e.floor ?? "") as CampusFloor,
      source: "icmp_probe",
      facility: "DEVICE",
      severity: e.severity,
      message: e.message,
    };
  });
  return [...fromDevices, ...mapAuditLogsToCampusLogs(data.events)].sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp),
  );
}

/** Newest status messages for the Overview */
export function toStateChanges(logs: CampusLogEntry[], devices: SwitchDevice[]): StateChangeEvent[] {
  const byId = new Map(devices.map((d) => [d.id, d]));
  return logs
    .filter((l) => l.facility === "DEVICE")
    .slice(0, 8)
    .map((l) => ({
      id: l.id,
      timestamp: l.timestamp,
      deviceId: l.deviceId,
      hostname: l.hostname,
      buildingCode: l.buildingCode,
      building: l.building,
      floor: l.floor,
      severity: l.severity,
      stateType: "hard",
      latencyMs: byId.get(l.deviceId)?.ping.latencyMs ?? null,
      message: l.message,
    }));
}

function mapAuditLogsToCampusLogs(events: ManagedAuditLogItem[]): CampusLogEntry[] {
  return events.map((ev) => ({
    id: ev.id,
    timestamp: ev.timestamp,
    deviceId: "",
    hostname: ev.target || "nodeus-server",
    ip: "",
    building: "Nodeus",
    buildingCode: "nodeus" as BuildingCode,
    floor: "" as CampusFloor,
    source: "discovery",
    facility: "AUDIT",
    severity: ev.outcome === "denied" || ev.outcome === "failure" ? "warning" : "info",
    message: `${ev.action}${ev.actorEmail ? ` by ${ev.actorEmail}` : ""} (${ev.outcome})`,
  }));
}

export function emptyLiveConfigSnapshots(): SwitchConfigSnapshot[] {
  return [];
}

export function emptyLiveDriftFindings(): DriftFinding[] {
  return [];
}

export function emptyLiveScaleMembers(_query: ScaleMembersQuery): ScaleMembersResult {
  return {
    items: [],
    total: 0,
    page: 1,
    pageSize: 25,
    upCount: 0,
    degradedCount: 0,
    downCount: 0,
  };
}
