// Invented campus for the sample sandbox. No real device, address or serial number belongs here.
import type {
  AiGatewayConfig,
  AiIncident,
  BuildingCode,
  CampusFloor,
  CampusLatencyPoint,
  CollectorComponent,
  DeviceRole,
  DeviceStatus,
  DiscoveryCandidate,
  DiscoverySource,
  NotificationRule,
  SnmpTelemetry,
  StateChangeEvent,
  SwitchDevice,
} from "../types/nodeus";
import { BUILDING_DIRECTORY, parseUniformHostname } from "../utils/hostnameParser";

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

export const CAMPUS_BUILDING_FLOORS: Record<BuildingCode, CampusFloor[]> = {
  nb: ["LG", "G", "1", "2", "3"],
  sb: ["G", "1", "2", "3"],
  nub: ["G", "1", "2", "3", "4", "5"],
  eb: ["LG", "G", "1", "2"],
  gc: ["G", "1", "2"],
};

export const SCALE_ROLE_COUNTS: Record<DeviceRole, number> = {
  router: 2,
  firewall: 2,
  load_balancer: 1,
  core: 2,
  distribution: 18,
  access: 146,
  wlc: 2,
  ap: 1056,
};

export const DEFAULT_AI_GATEWAY: AiGatewayConfig = {
  enabled: false,
  target: "none",
  status: "disabled",
  endpointUrl: "",
};

interface DeviceSeed {
  hostname: string;
  ip: string;
  role: DeviceRole;
  vendor: string;
  model: string;
  osVersion: string;
  parent?: string;
  port?: string;
  status?: DeviceStatus;
  crc?: number;
}

function buildDevice(seed: DeviceSeed): SwitchDevice {
  const place = parseUniformHostname(seed.hostname, seed.role);
  const buildingCode = place.buildingCode ?? "nb";
  const floor = place.floor ?? "G";
  const status = seed.status ?? "up";
  const down = status === "down";
  const baseMs = seed.role === "ap" ? 4.6 : 2.4;
  const latencyMs = down ? null : status === "degraded" ? 96.4 : baseMs;
  const crc = seed.crc ?? 0;
  const uplink = seed.port ?? "10GE1/0/1";
  return {
    id: seed.hostname,
    hostname: seed.hostname,
    ip: seed.ip,
    role: seed.role,
    vendor: seed.vendor,
    model: seed.model,
    osVersion: seed.osVersion,
    uplinkParentId: seed.parent,
    stateType: "hard",
    retryCount: down ? "3/3" : "0/3",
    isFlapping: status === "degraded",
    effectiveStatus: status,
    location: {
      building: BUILDING_DIRECTORY[buildingCode],
      buildingCode,
      floor,
      room: place.room ?? "Unassigned",
      mapNodeId: `${buildingCode}:${floor}`,
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status,
      intervalSeconds: 30,
      latencyMs,
      packetLossPct: down ? 100 : status === "degraded" ? 4 : 0,
      history24: Array.from({ length: 24 }, (_, i) => {
        const failed = down && i > 20;
        return {
          ts: ago((23 - i) * 60),
          latencyMs: failed ? null : Number((baseMs + ((i * 7) % 10) * 0.12).toFixed(1)),
          lossPct: failed ? 100 : 0,
          status: failed ? ("down" as const) : ("up" as const),
        };
      }),
      lastPolledAt: ago(0),
    },
    ssh: {
      cpuPct: down ? null : 18,
      memoryPct: down ? null : 41,
      uptime: down ? "—" : "84d 6h",
      reachable: !down,
      lastRoutinePollAt: ago(8),
      lastInventoryPollAt: ago(140),
      lastTriggerType: down ? "event_ping_fail" : "routine",
      interfaces: [
        {
          name: uplink,
          status: down ? "down" : "up",
          speed: "10G",
          crcErrors: crc,
          inputErrors: Math.round(crc / 4),
          description: seed.parent ? `uplink ${seed.parent}` : "wan handoff",
        },
        { name: "GE1/0/1", status: down ? "down" : "up", speed: "1G", crcErrors: 0, inputErrors: 0 },
      ],
      lldpNeighbors: seed.parent
        ? [{ localPort: uplink, neighborName: seed.parent, remotePort: "10GE1/0/8" }]
        : [],
      vlanSummary: [
        { vlanId: 10, name: "staff", portCount: 12 },
        { vlanId: 20, name: "students", portCount: 24 },
      ],
      configSummary: "2 VLANs, LLDP on, SSH only",
      recentLogs: crc
        ? [
            {
              timestamp: ago(24),
              severity: "warning",
              facility: "IFNET",
              message: `${uplink} CRC errors rising (${crc})`,
            },
          ]
        : [{ timestamp: ago(300), severity: "info", facility: "SSH", message: "Read-only poll completed" }],
      rawCliOutputs: [
        {
          command: seed.vendor === "Huawei" ? "display version" : "show version",
          collectedAt: ago(140),
          output: `${seed.vendor} ${seed.model}\nSoftware ${seed.osVersion}`,
        },
      ],
    },
  };
}

const CORE_N = "nb-level_lg-mdf_01";
const CORE_S = "sb-level_g-mdf_01";
const HUAWEI = { vendor: "Huawei", model: "S5735-L48T4X", osVersion: "V200R022" };
const DELL = { vendor: "Dell", model: "S3148-ON", osVersion: "10.5.4" };
const AP = { vendor: "Huawei", model: "AirEngine 5761", osVersion: "V200R021", role: "ap" as const };

const DEVICE_SEEDS: DeviceSeed[] = [
  { hostname: "nb-level_lg-mdf_01-rtr", ip: "10.10.0.254", role: "router", vendor: "Huawei", model: "NE40E", osVersion: "V800R021" },
  { hostname: "nb-level_lg-mdf_01-fw", ip: "10.10.0.250", role: "firewall", vendor: "Palo Alto", model: "PA-3220", osVersion: "10.2.7", parent: "nb-level_lg-mdf_01-rtr" },
  { hostname: CORE_N, ip: "10.10.0.1", role: "core", vendor: "Huawei", model: "S12700E", osVersion: "V200R022", parent: "nb-level_lg-mdf_01-fw" },
  { hostname: CORE_S, ip: "10.10.0.2", role: "core", vendor: "Huawei", model: "S12700E", osVersion: "V200R022", parent: "nb-level_lg-mdf_01-fw" },
  { hostname: "nb-level_lg-mdf_01-wlc", ip: "10.10.0.20", role: "wlc", vendor: "Huawei", model: "AC6805", osVersion: "V200R021", parent: CORE_N },
  { hostname: "nub-level_g-mdf_01", ip: "10.10.3.2", role: "distribution", ...HUAWEI, parent: CORE_N },
  { hostname: "eb-level_lg-mdf_01", ip: "10.10.4.2", role: "distribution", ...DELL, parent: CORE_N },
  { hostname: "gc-level_g-mdf_01", ip: "10.10.5.2", role: "distribution", ...DELL, parent: CORE_S },
  { hostname: "nb-level_1-idf_01", ip: "10.10.1.11", role: "access", ...HUAWEI, parent: CORE_N },
  { hostname: "nb-level_2-idf_01", ip: "10.10.1.21", role: "access", ...HUAWEI, parent: CORE_N },
  { hostname: "sb-level_1-idf_01", ip: "10.10.2.11", role: "access", ...HUAWEI, parent: CORE_S },
  { hostname: "sb-level_2-idf_02", ip: "10.10.2.22", role: "access", ...DELL, parent: CORE_S, status: "degraded", crc: 1842 },
  { hostname: "nub-level_4-idf_04", ip: "10.10.3.44", role: "access", ...HUAWEI, parent: "nub-level_g-mdf_01", status: "down" },
  { hostname: "eb-level_1-idf_01", ip: "10.10.4.11", role: "access", ...DELL, parent: "eb-level_lg-mdf_01" },
  { hostname: "gc-level_1-idf_01", ip: "10.10.5.11", role: "access", ...DELL, parent: "gc-level_g-mdf_01" },
  { hostname: "nb-level_1-rm101-ap_01", ip: "10.20.10.11", ...AP, parent: "nb-level_1-idf_01", port: "GE0/0/0" },
  { hostname: "sb-level_2-rm204-ap_01", ip: "10.20.20.24", ...AP, parent: "sb-level_2-idf_02", port: "GE0/0/0" },
  { hostname: "nub-level_4-rm401-ap_01", ip: "10.20.30.41", ...AP, parent: "nub-level_4-idf_04", port: "GE0/0/0" },
];

export const MOCK_SWITCHES: SwitchDevice[] = DEVICE_SEEDS.map(buildDevice);

export const MOCK_SNMP_TELEMETRY: Record<string, SnmpTelemetry> = {
  [CORE_N]: {
    bandwidthInMbps: Array.from({ length: 24 }, (_, i) => 900 + ((i * 137) % 600)),
    bandwidthOutMbps: Array.from({ length: 24 }, (_, i) => 640 + ((i * 91) % 420)),
    sensors: { tempC: 36, fanRpm: 4200, psuStatus: "ok" },
    optics: [{ port: "10GE1/0/1", rxDbm: -4.1, txDbm: -2.3 }],
  },
};

const locked = (command: string, undoCommand: string, description: string) => ({
  command,
  undoCommand,
  description,
  readOnlyLocked: true as const,
});

export const MOCK_INCIDENTS: AiIncident[] = [
  {
    id: "inc-nub-4",
    title: "Access switch nub-level_4-idf_04 is down",
    severity: "critical",
    status: "active",
    createdAt: ago(130),
    rootCauseDeviceId: "nub-level_4-idf_04",
    rootCauseHostname: "nub-level_4-idf_04",
    affectedDeviceIds: ["nub-level_4-idf_04", "nub-level_4-rm401-ap_01"],
    affectedHostnames: ["nub-level_4-idf_04", "nub-level_4-rm401-ap_01"],
    affectedBuildingCodes: ["nub"],
    suppressedChildIds: ["nub-level_4-rm401-ap_01"],
    suppressedChildHostnames: ["nub-level_4-rm401-ap_01"],
    deterministicSummary: "3 of 3 pings failed. The access point behind it is unreachable too.",
    interfaceErrorsSummary: "10GE1/0/1: down",
    aiHypothesis: "Power loss in the level 4 rack, or a cut uplink.",
    confidence: 82,
    suggestedChecks: [
      {
        command: "display interface brief",
        purpose: "See whether the parent port is down",
        targetHostname: "nub-level_g-mdf_01",
      },
    ],
    remediationPreview: locked("display interface brief", "n/a", "Check rack power and the uplink first"),
  },
  {
    id: "inc-sb-2",
    title: "CRC errors on sb-level_2-idf_02 uplink",
    severity: "warning",
    status: "investigating",
    createdAt: ago(24),
    rootCauseDeviceId: "sb-level_2-idf_02",
    rootCauseHostname: "sb-level_2-idf_02",
    affectedDeviceIds: ["sb-level_2-idf_02"],
    affectedHostnames: ["sb-level_2-idf_02"],
    affectedBuildingCodes: ["sb"],
    suppressedChildIds: [],
    suppressedChildHostnames: [],
    deterministicSummary: "Latency 96 ms and 4% loss while CRC errors keep rising.",
    interfaceErrorsSummary: "10GE1/0/1: 1,842 CRC",
    aiHypothesis: "Dirty or damaged fibre on the uplink.",
    confidence: 77,
    suggestedChecks: [
      {
        command: "show interface status",
        purpose: "Confirm speed and duplex on the uplink",
        targetHostname: "sb-level_2-idf_02",
      },
    ],
    remediationPreview: locked("show interface status", "n/a", "Clean or replace the fibre patch"),
  },
];

function change(id: string, deviceId: string, minutes: number, to: DeviceStatus, message: string): StateChangeEvent {
  const dev = MOCK_SWITCHES.find((d) => d.id === deviceId)!;
  return {
    id,
    timestamp: ago(minutes),
    deviceId,
    hostname: dev.hostname,
    buildingCode: dev.location.buildingCode,
    building: dev.location.building,
    floor: dev.location.floor,
    previousStatus: to === "up" ? "down" : "up",
    newStatus: to,
    stateType: "hard",
    latencyMs: to === "down" ? null : dev.ping.latencyMs,
    packetLossPct: to === "down" ? 100 : dev.ping.packetLossPct,
    message,
  };
}

export const MOCK_STATE_CHANGES: StateChangeEvent[] = [
  change("ev-1", "sb-level_2-idf_02", 24, "degraded", "Latency above baseline, CRC errors rising"),
  change("ev-2", "nub-level_4-idf_04", 130, "down", "3 of 3 pings failed"),
  change("ev-3", "eb-level_1-idf_01", 610, "up", "Back up after planned power work"),
];

export const MOCK_LATENCY_24H: CampusLatencyPoint[] = Array.from({ length: 24 }, (_, i) => {
  const avgRttMs = Number((5.2 + ((i * 5) % 9) * 0.3).toFixed(1));
  return {
    ts: ago((23 - i) * 60),
    label: `${String(new Date(NOW - (23 - i) * 3_600_000).getHours()).padStart(2, "0")}:00`,
    avgRttMs,
    p95RttMs: Number((avgRttMs * 2.4).toFixed(1)),
    lossPct: i > 20 ? 0.6 : 0,
  };
});

export const MOCK_COLLECTORS: CollectorComponent[] = [
  { id: "col-gateway", name: "Optional AI Gateway", hardwareOrMode: "Off", kind: "gateway", state: "disabled", detail: "Not connected" },
  { id: "col-polling", name: "Ping and SSH polling", hardwareOrMode: "Sample data", kind: "polling", state: "mock", intervalLabel: "30s", detail: "Simulated polling" },
  { id: "col-changes", name: "Change control", hardwareOrMode: "Read-only", kind: "change_control", state: "locked", detail: "Changes are previews only" },
];

export const MOCK_NOTIFICATION_RULES: NotificationRule[] = [
  { id: "rule-down", label: "Device down", condition: "3 of 3 pings fail", action: "Notify the on-call engineer" },
  { id: "rule-core", label: "Core problem", condition: "A core switch is down or degraded", action: "Notify everyone" },
];

interface DiscoverySeed {
  rawHostname: string;
  hintRole: DeviceRole;
  source: DiscoverySource;
  ip: string;
  mac: string;
  vendor: string;
  model: string;
  osVersion: string;
  observedUplinkDeviceId: string;
  observedUplinkPort: string;
}

export const SIMULATION_DISCOVERY_POOL: DiscoverySeed[] = [
  { rawHostname: "nb-level_3-idf_01", hintRole: "access", source: "lldp", ip: "10.10.1.31", mac: "02:00:00:00:01:31", ...HUAWEI, observedUplinkDeviceId: CORE_N, observedUplinkPort: "10GE1/0/12" },
  { rawHostname: "gc-level_2-idf_01", hintRole: "access", source: "icmp_sweep", ip: "10.10.5.21", mac: "02:00:00:00:05:21", ...DELL, observedUplinkDeviceId: "gc-level_g-mdf_01", observedUplinkPort: "ethernet1/1/4" },
];

function candidate(id: string, seed: DiscoverySeed): DiscoveryCandidate {
  const { hintRole, ...rest } = seed;
  const { role, confidence, reason, ...parsedLocation } = parseUniformHostname(seed.rawHostname, hintRole);
  return {
    ...rest,
    id,
    detectedAt: ago(45),
    suggestedRole: role,
    parsedLocation,
    parseConfidence: confidence,
    parseReason: reason,
    status: "pending",
  };
}

export const MOCK_DISCOVERY_CANDIDATES: DiscoveryCandidate[] = [
  candidate("disc-1", { ...SIMULATION_DISCOVERY_POOL[0], rawHostname: "sb-level_3-idf_01", ip: "10.10.2.31", mac: "02:00:00:00:02:31", observedUplinkDeviceId: CORE_S }),
  candidate("disc-2", { ...SIMULATION_DISCOVERY_POOL[1], rawHostname: "switch-lab-7", ip: "10.10.4.77", mac: "02:00:00:00:04:77" }),
];

export function createDeviceFromApprovedCandidate(
  source: DiscoveryCandidate,
  place: {
    hostname: string;
    buildingCode: BuildingCode;
    building: string;
    floor: CampusFloor;
    room: string;
    role: DeviceRole;
    uplinkParentId?: string;
  },
): SwitchDevice {
  const device = buildDevice({
    hostname: place.hostname,
    ip: source.ip,
    role: place.role,
    vendor: source.vendor,
    model: source.model,
    osVersion: source.osVersion,
    parent: place.uplinkParentId,
    port: "10GE1/0/1",
  });
  device.location = {
    building: place.building,
    buildingCode: place.buildingCode,
    floor: place.floor,
    room: place.room,
    mapNodeId: `${place.buildingCode}:${place.floor}`,
  };
  return device;
}
