import type {
  AiGatewayConfig,
  BuildingCode,
  CampusFloor,
  CampusLogEntry,
  DeviceRole,
  DriftFinding,
  NotificationSettings,
  OverviewSummary,
  SearchHit,
  SwitchConfigSnapshot,
  SwitchDevice,
  UnreachableTraceResult,
} from "../types/nodeus";
import type {
  CollectorConnectionInfo,
  ManagedAuditLogItem,
  OnboardingStatusResponse,
  ScaleMembersQuery,
  ScaleMembersResult,
  SimulationState,
} from "./dataTypes";

export interface ManagedDeviceApiRow {
  id: string;
  hostname: string;
  mgmt_ip: string;
  chassis_serial: string | null;
  vendor: string;
  os_version: string | null;
  model: string | null;
  role: string;
  building: string | null;
  floor: string | null;
  status: string;
  parent_device_id: string | null;
  approved_batch_id: string | null;
  manual_notes: string | null;
  polling_enabled: number;
  source: string;
  created_at: string;
  updated_at: string;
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

function normalizeDeviceRole(raw: string): DeviceRole {
  return VALID_ROLES.has(raw as DeviceRole) ? (raw as DeviceRole) : "access";
}

function normalizeBuildingCode(raw: string | null): BuildingCode {
  const s = (raw ?? "nb").trim().toLowerCase();
  if (s === "nb" || s === "sb" || s === "nub" || s === "eb" || s === "gc") return s;
  return "nb";
}

function normalizeFloor(raw: string | null): CampusFloor {
  const s = (raw ?? "G").trim().toUpperCase();
  if (s === "LG" || s === "G" || s === "1" || s === "2" || s === "3" || s === "4" || s === "5") {
    return s;
  }
  return "G";
}

function mapManagedRowToSwitchDevice(row: ManagedDeviceApiRow): SwitchDevice {
  const isUp = row.status !== "down" && row.status !== "degraded";
  const status: "up" | "degraded" | "down" =
    row.status === "down" ? "down" : row.status === "degraded" ? "degraded" : "up";
  return {
    id: row.id,
    hostname: row.hostname,
    ip: row.mgmt_ip,
    role: normalizeDeviceRole(row.role),
    vendor: row.vendor || "Unknown",
    model: row.model || "Managed Node",
    osVersion: row.os_version || "—",
    uplinkParentId: row.parent_device_id ?? undefined,
    stateType: "hard",
    retryCount: "0/3",
    isFlapping: false,
    effectiveStatus: status,
    location: {
      building: row.building || "Unassigned Site",
      buildingCode: normalizeBuildingCode(row.building),
      floor: normalizeFloor(row.floor),
      room: row.building && row.floor ? `${row.building}-L${row.floor}` : "Unassigned",
      mapNodeId: row.id,
    },
    capabilities: {
      snmpEnabled: false,
    },
    ping: {
      status,
      intervalSeconds: 30,
      latencyMs: null,
      packetLossPct: isUp ? 0 : 100,
      history24: [],
      lastPolledAt: row.updated_at,
    },
    ssh: {
      cpuPct: null,
      memoryPct: null,
      uptime: "—",
      reachable: false,
      lastRoutinePollAt: row.updated_at,
      lastInventoryPollAt: row.updated_at,
      lastTriggerType: "routine",
      interfaces: [],
      lldpNeighbors: [],
      vlanSummary: [],
      configSummary: "No snapshot collected yet.",
      recentLogs: [],
      rawCliOutputs: [],
    },
  };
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

export function buildEmptyLiveOverview(
  devices: SwitchDevice[],
  pendingDiscoveryCount = 0,
  aiGateway: AiGatewayConfig = getEmptyAiGatewayConfig(),
): OverviewSummary {
  const upCount = devices.filter((d) => d.effectiveStatus === "up").length;
  const degradedCount = devices.filter((d) => d.effectiveStatus === "degraded").length;
  const downCount = devices.filter((d) => d.effectiveStatus === "down").length;
  const unreachableCount = devices.filter((d) => d.effectiveStatus === "unreachable").length;

  return {
    totalDevices: devices.length,
    upCount,
    degradedCount,
    downCount,
    unreachableCount,
    maintenanceCount: 0,
    suppressedAlertsCount: 0,
    acknowledgedCount: 0,
    avgRttMs: 0,
    activeAlertsCount: downCount + degradedCount,
    pendingDiscoveryCount,
    lastPollIso: new Date().toISOString(),
    pollIntervalSeconds: 30,
    sshRoutineIntervalLabel: "10–15m",
    sshInventoryIntervalLabel: "1–6h",
    globalSnmpEnabled: false,
    snmpEnabledDeviceCount: 0,
    aiGateway,
    simulationActive: false,
    buildings: [],
    roleSummaries: [],
    latencySeries24h: [],
    recentStateChanges: [],
    topIncident: null,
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

export async function fetchLiveManagedDevices(
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<SwitchDevice[]> {
  const res = await fetchFn("/api/managed/devices");
  if (!res.ok) {
    throw new Error(`Failed to load managed devices (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { devices?: ManagedDeviceApiRow[] };
  const rows = Array.isArray(data.devices) ? data.devices : [];
  return rows.map(mapManagedRowToSwitchDevice);
}

export async function fetchLiveAuditLogs(
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<ManagedAuditLogItem[]> {
  const res = await fetchFn("/api/managed/logs");
  if (!res.ok) {
    throw new Error(`Failed to load setup/audit logs (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { events?: ManagedAuditLogItem[] };
  return Array.isArray(data.events) ? data.events : [];
}

export async function fetchLiveConnectionInfo(
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<CollectorConnectionInfo> {
  const res = await fetchFn("/api/nodeus/status");
  if (!res.ok) {
    throw new Error(`Collector status unavailable (HTTP ${res.status})`);
  }
  return (await res.json()) as CollectorConnectionInfo;
}

export function mapAuditLogsToCampusLogs(events: ManagedAuditLogItem[]): CampusLogEntry[] {
  return events.map((ev) => ({
    id: ev.id,
    timestamp: ev.timestamp,
    deviceId: "",
    hostname: ev.target || "nodeus-server",
    ip: "127.0.0.1",
    building: "Local System",
    buildingCode: "nb",
    floor: "G",
    source: "discovery",
    facility: "AUDIT",
    severity: ev.outcome === "denied" || ev.outcome === "failure" ? "warning" : "info",
    message: `${ev.action}${ev.actorEmail ? ` by ${ev.actorEmail}` : ""} (${ev.outcome})`,
  }));
}

export function emptyLiveSearch(_query: string): SearchHit[] {
  return [];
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

export function emptyLiveTrace(deviceId: string): UnreachableTraceResult {
  return {
    deviceId,
    hostname: deviceId,
    ip: "—",
    effectiveStatus: "up",
    tracedAt: new Date().toISOString(),
    steps: [],
    verdict:
      "Live transport not attached — attach the read-only SSH/ICMP collector worker to run live reachability traces.",
  };
}
