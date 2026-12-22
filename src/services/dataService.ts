import {
  buildMockConfigSnapshots,
  MOCK_DRIFT_FINDINGS,
} from "../data/assuranceData";
import {
  CAMPUS_BUILDING_FLOORS,
  createDeviceFromApprovedCandidate,
  DEFAULT_AI_GATEWAY,
  MOCK_COLLECTORS,
  MOCK_DISCOVERY_CANDIDATES,
  MOCK_INCIDENTS,
  MOCK_LATENCY_24H,
  MOCK_NOTIFICATION_RULES,
  MOCK_SNMP_TELEMETRY,
  MOCK_STATE_CHANGES,
  MOCK_SWITCHES,
  SCALE_ROLE_COUNTS,
  SIMULATION_DISCOVERY_POOL,
} from "../data/mockData";
import type {
  AcknowledgementInfo,
  AiGatewayConfig,
  AiGatewayTarget,
  AiIncident,
  BuildingCode,
  BuildingHealthSummary,
  CampusFloor,
  CampusLogEntry,
  CollectorComponent,
  DeviceRole,
  DeviceStatus,
  DiscoveryCandidate,
  DriftFinding,
  FleetRoleSummary,
  FloorHealthSummary,
  NotificationSettings,
  OverviewSummary,
  ScaleClusterMember,
  SearchHit,
  StateChangeEvent,
  SwitchConfigSnapshot,
  SwitchDevice,
  TraceCheckStep,
  UnreachableTraceResult,
} from "../types/nodeus";
import {
  BUILDING_DIRECTORY,
  buildUniformHostname,
  parseUniformHostname,
  ROLE_PLURAL_LABELS,
} from "../utils/hostnameParser";

export interface SimulationState {
  active: boolean;
  stage: "idle" | "soft" | "hard";
}

export interface CollectorConnectionInfo {
  mode: "demo" | "live";
  collectorReady: boolean;
  seedCidrs: string[];
  seedRouters: string[];
  sshUser: string;
  sshPort: number;
  sshKeyConfigured: boolean;
  snmpConfigured: boolean;
  aiGatewayConfigured: boolean;
}

export interface NetworkScanResult {
  startedAt: string;
  completedAt: string;
  mode: "demo" | "live";
  subnetsScanned: string[];
  hostsProbed: number;
  lldpNeighborsFound: number;
  sshReadOnlyVerified: number;
  newCandidatesCount: number;
  newCandidateIds: string[];
  stages: Array<{ label: string; detail: string; durationMs: number }>;
}

export interface ApproveDiscoveryOverride {
  buildingCode: BuildingCode;
  floor: CampusFloor;
  room: string;
  role: DeviceRole;
  uplinkParentId?: string;
}

export interface ScaleMembersQuery {
  buildingCode?: BuildingCode;
  role?: DeviceRole;
  floor?: CampusFloor;
  query?: string;
  page?: number;
  pageSize?: number;
}

export interface ScaleMembersResult {
  items: ScaleClusterMember[];
  total: number;
  page: number;
  pageSize: number;
  upCount: number;
  degradedCount: number;
  downCount: number;
}

const CORE_DROP_DEVICE_ID = "nb-level_lg-mdf_01";

const ROLE_ORDER: DeviceRole[] = [
  "router",
  "firewall",
  "load_balancer",
  "core",
  "distribution",
  "access",
  "wlc",
  "ap",
];

const FLOOR_ORDER: Record<string, number> = {
  LG: 0,
  G: 1,
  "1": 2,
  "2": 3,
  "3": 4,
  "4": 5,
  "5": 6,
};

function worstStatus(statuses: DeviceStatus[]): DeviceStatus {
  if (statuses.includes("down")) return "down";
  if (statuses.includes("degraded")) return "degraded";
  return "up";
}

function effectiveToBuildingStatus(dev: SwitchDevice): DeviceStatus {
  if (dev.effectiveStatus === "maintenance") return "up";
  if (dev.effectiveStatus === "down" || dev.effectiveStatus === "unreachable") return "down";
  if (dev.effectiveStatus === "degraded") return "degraded";
  return "up";
}

function buildBuildingSummaries(devices: SwitchDevice[]): BuildingHealthSummary[] {
  const byBuilding = new Map<BuildingCode, SwitchDevice[]>();
  for (const d of devices) {
    const list = byBuilding.get(d.location.buildingCode) ?? [];
    list.push(d);
    byBuilding.set(d.location.buildingCode, list);
  }

  const summaries: BuildingHealthSummary[] = [];
  for (const [code, list] of byBuilding) {
    const byFloor = new Map<string, SwitchDevice[]>();
    for (const d of list) {
      const fList = byFloor.get(d.location.floor) ?? [];
      fList.push(d);
      byFloor.set(d.location.floor, fList);
    }

    const floors: FloorHealthSummary[] = [...byFloor.entries()]
      .sort(([a], [b]) => (FLOOR_ORDER[a] ?? 99) - (FLOOR_ORDER[b] ?? 99))
      .map(([, fDevs]) => ({
        floor: fDevs[0].location.floor,
        deviceCount: fDevs.length,
        upCount: fDevs.filter((x) => x.effectiveStatus === "up").length,
        degradedCount: fDevs.filter((x) => x.effectiveStatus === "degraded").length,
        downCount: fDevs.filter((x) => x.effectiveStatus === "down").length,
        unreachableCount: fDevs.filter((x) => x.effectiveStatus === "unreachable").length,
        maintenanceCount: fDevs.filter((x) => x.effectiveStatus === "maintenance").length,
        status: worstStatus(fDevs.map(effectiveToBuildingStatus)),
      }));

    summaries.push({
      buildingCode: code,
      building: list[0].location.building,
      deviceCount: list.length,
      upCount: list.filter((x) => x.effectiveStatus === "up").length,
      degradedCount: list.filter((x) => x.effectiveStatus === "degraded").length,
      downCount: list.filter((x) => x.effectiveStatus === "down").length,
      unreachableCount: list.filter((x) => x.effectiveStatus === "unreachable").length,
      maintenanceCount: list.filter((x) => x.effectiveStatus === "maintenance").length,
      status: worstStatus(list.map(effectiveToBuildingStatus)),
      floors,
    });
  }

  const rank = { down: 0, degraded: 1, up: 2 };
  return summaries.sort(
    (a, b) => rank[a.status] - rank[b.status] || a.building.localeCompare(b.building),
  );
}

function buildRoleSummaries(devices: SwitchDevice[]): FleetRoleSummary[] {
  return ROLE_ORDER.map((role) => {
    const group = devices.filter((d) => d.role === role);
    return {
      role,
      label: ROLE_PLURAL_LABELS[role],
      count: group.length,
      upCount: group.filter((x) => x.effectiveStatus === "up" || x.effectiveStatus === "maintenance").length,
      degradedCount: group.filter((x) => x.effectiveStatus === "degraded").length,
      downCount: group.filter((x) => x.effectiveStatus === "down" || x.effectiveStatus === "unreachable").length,
      scaleCount: Math.max(SCALE_ROLE_COUNTS[role], group.length),
    };
  });
}

function cloneDevice(d: SwitchDevice): SwitchDevice {
  return {
    ...d,
    acknowledgement: d.acknowledgement ? { ...d.acknowledgement } : undefined,
    maintenance: d.maintenance ? { ...d.maintenance } : undefined,
    location: { ...d.location },
    capabilities: { ...d.capabilities },
    ping: {
      ...d.ping,
      history24: d.ping.history24.map((pt) => ({ ...pt })),
    },
    ssh: {
      ...d.ssh,
      interfaces: d.ssh.interfaces.map((i) => ({ ...i })),
      lldpNeighbors: d.ssh.lldpNeighbors.map((n) => ({ ...n })),
      vlanSummary: d.ssh.vlanSummary.map((v) => ({ ...v })),
      recentLogs: d.ssh.recentLogs.map((l) => ({ ...l })),
      rawCliOutputs: d.ssh.rawCliOutputs.map((c) => ({ ...c })),
    },
    snmp: d.snmp
      ? {
          bandwidthInMbps: [...d.snmp.bandwidthInMbps],
          bandwidthOutMbps: [...d.snmp.bandwidthOutMbps],
          sensors: { ...d.snmp.sensors },
          optics: d.snmp.optics.map((o) => ({ ...o })),
        }
      : undefined,
  };
}

function cloneIncident(inc: AiIncident): AiIncident {
  return {
    ...inc,
    affectedDeviceIds: [...inc.affectedDeviceIds],
    affectedHostnames: [...inc.affectedHostnames],
    affectedBuildingCodes: [...inc.affectedBuildingCodes],
    suppressedChildIds: [...inc.suppressedChildIds],
    suppressedChildHostnames: [...inc.suppressedChildHostnames],
    acknowledgement: inc.acknowledgement ? { ...inc.acknowledgement } : undefined,
    suggestedChecks: inc.suggestedChecks
      ? inc.suggestedChecks.map((chk) => ({ ...chk }))
      : undefined,
    remediationPreview: { ...inc.remediationPreview },
  };
}

function cloneCandidate(c: DiscoveryCandidate): DiscoveryCandidate {
  return {
    ...c,
    parsedLocation: { ...c.parsedLocation },
  };
}

function applySnmpState(device: SwitchDevice, enabled: boolean): SwitchDevice {
  const next = cloneDevice(device);
  if (enabled) {
    next.capabilities = { snmpEnabled: true, snmpVersion: "v3" };
    const snmpSeed = MOCK_SNMP_TELEMETRY[device.id];
    next.snmp = snmpSeed
      ? {
          bandwidthInMbps: [...snmpSeed.bandwidthInMbps],
          bandwidthOutMbps: [...snmpSeed.bandwidthOutMbps],
          sensors: { ...snmpSeed.sensors },
          optics: snmpSeed.optics.map((o) => ({ ...o })),
        }
      : {
          bandwidthInMbps: new Array(24).fill(210),
          bandwidthOutMbps: new Array(24).fill(150),
          sensors: { tempC: 38, fanRpm: 3500, psuStatus: "ok" },
          optics: [],
        };
  } else {
    next.capabilities = { snmpEnabled: false };
    delete next.snmp;
  }
  return next;
}

function buildSyntheticFleet(): ScaleClusterMember[] {
  const members: ScaleClusterMember[] = [];
  const buildings: Array<{ code: BuildingCode; octet: number; apCount: number; swCount: number }> = [
    { code: "nb", octet: 1, apCount: 320, swCount: 52 },
    { code: "sb", octet: 2, apCount: 286, swCount: 44 },
    { code: "nub", octet: 3, apCount: 224, swCount: 34 },
    { code: "eb", octet: 4, apCount: 146, swCount: 22 },
    { code: "gc", octet: 5, apCount: 80, swCount: 12 },
  ];

  for (const b of buildings) {
    const floors = CAMPUS_BUILDING_FLOORS[b.code];
    for (let i = 1; i <= b.swCount; i++) {
      const floor = floors[(i - 1) % floors.length];
      const room = `idf_${String(i).padStart(2, "0")}`;
      const isDown = b.code === "nub" && floor === "4" && i === 4;
      const isDeg =
        (b.code === "sb" && floor === "2" && i === 2) ||
        (b.code === "eb" && floor === "LG" && i === 1);
      members.push({
        hostname: `${b.code}-level_${floor.toLowerCase()}-${room}`,
        ip: `10.10.${b.octet}.${10 + i}`,
        role: i % 9 === 0 ? "distribution" : "access",
        buildingCode: b.code,
        floor,
        room: `${b.code.toUpperCase()}-${floor}IDF-${String(i).padStart(2, "0")}`,
        status: isDown ? "down" : isDeg ? "degraded" : "up",
        latencyMs: isDown ? null : isDeg ? 96.4 : Number((2.8 + ((i * 7) % 24) * 0.1).toFixed(1)),
      });
    }

    for (let i = 1; i <= b.apCount; i++) {
      const floor = floors[(i - 1) % floors.length];
      const rmNum = 100 + ((i - 1) % 38) + 1;
      const isDeg = b.code === "sb" && floor === "2" && (i === 2 || i === 18);
      members.push({
        hostname: `${b.code}-level_${floor.toLowerCase()}-rm${rmNum}-ap_${String(((i - 1) % 4) + 1).padStart(2, "0")}`,
        ip: `10.20.${b.octet * 10 + Math.floor(i / 250)}.${(i % 240) + 10}`,
        role: "ap",
        buildingCode: b.code,
        floor,
        room: `${b.code.toUpperCase()}-${floor}RM${rmNum}`,
        status: isDeg ? "degraded" : "up",
        latencyMs: isDeg ? 148.2 : Number((3.9 + ((i * 5) % 19) * 0.12).toFixed(1)),
        clients: 6 + ((i * 13) % 42),
      });
    }
  }

  return members;
}

const SYNTHETIC_FLEET = buildSyntheticFleet();

export interface DataService {
  readonly isMockMode: boolean;
  isGlobalSnmpEnabled(): boolean;
  getAiGateway(): AiGatewayConfig;
  setAiGatewayTarget(target: AiGatewayTarget, endpointUrl?: string): Promise<AiGatewayConfig>;
  getNotificationSettings(): NotificationSettings;
  setPushAlertsEnabled(enabled: boolean): Promise<NotificationSettings>;
  getSimulationState(): SimulationState;
  simulateCoreDrop(): Promise<OverviewSummary>;
  advanceSimulationToHard(): Promise<OverviewSummary>;
  resetSimulation(): Promise<OverviewSummary>;
  acknowledgeDevice(deviceId: string, owner: string, note: string): Promise<SwitchDevice | null>;
  clearDeviceAcknowledgement(deviceId: string): Promise<SwitchDevice | null>;
  acknowledgeIncident(incidentId: string, owner: string, note: string): Promise<AiIncident | null>;
  clearIncidentAcknowledgement(incidentId: string): Promise<AiIncident | null>;
  setDeviceMaintenance(
    deviceId: string,
    enabled: boolean,
    durationLabel?: string,
    reason?: string,
  ): Promise<SwitchDevice | null>;
  getOverview(): Promise<OverviewSummary>;
  getDevices(): Promise<SwitchDevice[]>;
  getDeviceById(id: string): Promise<SwitchDevice | null>;
  getIncidents(): Promise<AiIncident[]>;
  getConfigSnapshots(): Promise<SwitchConfigSnapshot[]>;
  getDriftFindings(): Promise<DriftFinding[]>;
  getCampusLogs(): Promise<CampusLogEntry[]>;
  getDiscoveryCandidates(): Promise<DiscoveryCandidate[]>;
  approveDiscoveryCandidate(
    id: string,
    override?: ApproveDiscoveryOverride,
  ): Promise<{ device: SwitchDevice; candidate: DiscoveryCandidate } | null>;
  dismissDiscoveryCandidate(id: string): Promise<DiscoveryCandidate | null>;
  restoreDiscoveryCandidate(id: string): Promise<DiscoveryCandidate | null>;
  simulateNewDiscovery(): Promise<DiscoveryCandidate>;
  getConnectionInfo(): Promise<CollectorConnectionInfo>;
  runNetworkScan(subnets?: string[]): Promise<NetworkScanResult>;
  getScaleClusterMembers(query?: ScaleMembersQuery): ScaleMembersResult;
  traceDeviceReachability(deviceId: string): Promise<UnreachableTraceResult | null>;
  getCollectorStatus(): Promise<CollectorComponent[]>;
  getStateChanges(): Promise<StateChangeEvent[]>;
  search(query: string): Promise<SearchHit[]>;
  setGlobalSnmpEnabled(enabled: boolean): Promise<SwitchDevice[]>;
  setDeviceSnmpEnabled(deviceId: string, enabled: boolean): Promise<SwitchDevice | null>;
  runManualDiagnostic(deviceId: string): Promise<SwitchDevice | null>;
  triggerIcmpPoll(): Promise<OverviewSummary>;
}

class MockDataService implements DataService {
  readonly isMockMode: boolean = true;
  private globalSnmpEnabled = false;
  private aiGateway: AiGatewayConfig = { ...DEFAULT_AI_GATEWAY };
  private pushAlertsEnabled = false;
  private simulationState: SimulationState = { active: false, stage: "idle" };
  private devices: SwitchDevice[] = MOCK_SWITCHES.map((d) => cloneDevice(d));
  private discoveryCandidates: DiscoveryCandidate[] = MOCK_DISCOVERY_CANDIDATES.map(cloneCandidate);
  private simDiscoveryCursor = 0;
  private incidentAcknowledgements = new Map<string, AcknowledgementInfo>();
  private extraEvents: StateChangeEvent[] = [];
  private extraDiscoveryLogs: CampusLogEntry[] = [];
  private lastPollIso = new Date().toISOString();

  private getEffectiveDevices(): SwitchDevice[] {
    const byId = new Map(this.devices.map((d) => [d.id, d]));

    const findDownRootAncestor = (dev: SwitchDevice): SwitchDevice | null => {
      let curId = dev.uplinkParentId;
      const visited = new Set<string>([dev.id]);
      let highestDown: SwitchDevice | null = null;
      while (curId && !visited.has(curId)) {
        visited.add(curId);
        const parent = byId.get(curId);
        if (!parent) break;
        if (!parent.maintenance?.enabled && parent.ping.status === "down") {
          highestDown = parent;
        }
        curId = parent.uplinkParentId;
      }
      return highestDown;
    };

    return this.devices.map((d) => {
      const next = cloneDevice(d);
      if (next.maintenance?.enabled) {
        next.effectiveStatus = "maintenance";
        next.unreachableParentHostname = undefined;
        return next;
      }
      const downAncestor = findDownRootAncestor(next);
      if (downAncestor) {
        next.effectiveStatus = "unreachable";
        next.unreachableParentHostname = downAncestor.hostname;
        return next;
      }
      next.effectiveStatus = next.ping.status;
      next.unreachableParentHostname = undefined;
      return next;
    });
  }

  private buildActiveIncidents(effectiveDevices: SwitchDevice[]): AiIncident[] {
    const byId = new Map(effectiveDevices.map((d) => [d.id, d]));
    const aiOnline = this.aiGateway.enabled && this.aiGateway.status === "online";

    const rawIncidents: AiIncident[] = MOCK_INCIDENTS.map((inc) => cloneIncident(inc));

    if (this.simulationState.active) {
      const core = byId.get(CORE_DROP_DEVICE_ID);
      const suppressedChildren = effectiveDevices.filter(
        (d) =>
          d.effectiveStatus === "unreachable" &&
          d.unreachableParentHostname === CORE_DROP_DEVICE_ID,
      );
      const isSoft = this.simulationState.stage === "soft";
      const simIncident: AiIncident = {
        id: "inc-sim-core-01",
        title: isSoft
          ? `Core ${CORE_DROP_DEVICE_ID} Soft Down (2/3 Retries)`
          : `Core ${CORE_DROP_DEVICE_ID} Hard Down — Downstream Suppressed`,
        severity: "critical",
        status: "active",
        createdAt: new Date().toISOString(),
        rootCauseDeviceId: CORE_DROP_DEVICE_ID,
        rootCauseHostname: CORE_DROP_DEVICE_ID,
        affectedDeviceIds: [CORE_DROP_DEVICE_ID, ...suppressedChildren.map((c) => c.id)],
        affectedHostnames: [CORE_DROP_DEVICE_ID, ...suppressedChildren.map((c) => c.hostname)],
        affectedBuildingCodes: ["nb", "nub", "eb"],
        suppressedChildIds: suppressedChildren.map((c) => c.id),
        suppressedChildHostnames: suppressedChildren.map((c) => c.hostname),
        deterministicSummary: isSoft
          ? `${CORE_DROP_DEVICE_ID} (10.10.0.1) missed 2/3 ICMP probes (Soft state). ${suppressedChildren.length} downstream nodes pre-flagged as Unreachable (Parent Down).`
          : `${CORE_DROP_DEVICE_ID} (10.10.0.1) failed 3/3 ICMP probes (Hard Down, 100% loss). Suppressed ${suppressedChildren.length} duplicate alerts across North, University, and East buildings.`,
        interfaceErrorsSummary:
          core?.ssh.interfaces
            .map((i) => `${i.name}: ${i.status} (${i.crcErrors} CRC)`)
            .slice(0, 2)
            .join(" · ") || `${CORE_DROP_DEVICE_ID} ICMP/SSH unreachable`,
        aiHypothesis:
          "Primary core chassis power or supervisor failover in NB-LGMDF-01; peer sb-level_g-mdf_01 remains healthy.",
        confidence: 96,
        suggestedChecks: [
          {
            command: "display interface 10GE1/0/1",
            purpose: "Verify cross-campus core peer link from sb-level_g-mdf_01",
            targetHostname: "sb-level_g-mdf_01",
          },
          {
            command: "display ospf peer brief",
            purpose: `Confirm OSPF Area 0 adjacency loss toward ${CORE_DROP_DEVICE_ID}`,
            targetHostname: "sb-level_g-mdf_01",
          },
        ],
        remediationPreview: {
          command: "display alarm active ; display power",
          undoCommand: "n/a (physical console / UPS inspection)",
          description: "Verify NB-LGMDF-01 rack PDU & supervisor LED status before failback",
          readOnlyLocked: true,
        },
      };
      rawIncidents.unshift(simIncident);
    }

    const filtered: AiIncident[] = [];
    for (const inc of rawIncidents) {
      const rootDev = byId.get(inc.rootCauseDeviceId);
      if (rootDev) {
        if (rootDev.effectiveStatus === "maintenance" || rootDev.effectiveStatus === "unreachable") {
          continue;
        }
        if (rootDev.effectiveStatus === "up" && !this.simulationState.active) {
          continue;
        }
      }

      const incAck =
        this.incidentAcknowledgements.get(inc.id) ?? rootDev?.acknowledgement ?? undefined;
      if (incAck?.acknowledged) {
        inc.acknowledgement = { ...incAck };
        inc.status = "acknowledged";
      }

      if (!aiOnline) {
        delete inc.aiHypothesis;
        delete inc.confidence;
        delete inc.suggestedChecks;
      }

      filtered.push(inc);
    }

    return filtered;
  }

  private buildCollectors(effectiveDevices: SwitchDevice[]): CollectorComponent[] {
    const gateway = this.aiGateway;
    const targetLabel =
      gateway.target === "mac-studio"
        ? "Mac Studio M5 Max · C0RE"
        : gateway.target === "desktop-pc"
          ? "Desktop PC · Local LLM"
          : "Offline (Standalone Mode)";

    const gatewayCollector: CollectorComponent = {
      id: "col-gateway",
      name: "Optional AI Gateway",
      hardwareOrMode:
        gateway.enabled && gateway.status === "online"
          ? `${targetLabel} — Connected`
          : targetLabel,
      kind: "gateway",
      state:
        gateway.enabled && gateway.status === "online"
          ? "active"
          : gateway.target === "none"
            ? "disabled"
            : "mock",
      detail:
        gateway.enabled && gateway.status === "online"
          ? `Optional AI hypotheses active via ${gateway.endpointUrl}`
          : "Deterministic ICMP + SSH telemetry runs standalone",
    };

    const maintCount = effectiveDevices.filter((d) => d.effectiveStatus === "maintenance").length;
    const supCount = effectiveDevices.filter((d) => d.effectiveStatus === "unreachable").length;

    return MOCK_COLLECTORS.map((col) => {
      if (col.id === "col-gateway") return gatewayCollector;
      if (col.id === "col-polling") {
        return {
          ...col,
          detail: `${col.detail}${maintCount > 0 ? ` · ${maintCount} in maintenance` : ""}${supCount > 0 ? ` · ${supCount} suppressed` : ""}`,
        };
      }
      return { ...col };
    });
  }

  isGlobalSnmpEnabled(): boolean {
    return this.globalSnmpEnabled;
  }

  getAiGateway(): AiGatewayConfig {
    return { ...this.aiGateway };
  }

  async setAiGatewayTarget(
    target: AiGatewayTarget,
    endpointUrl?: string,
  ): Promise<AiGatewayConfig> {
    if (target === "none") {
      this.aiGateway = {
        enabled: false,
        target: "none",
        status: "disabled",
        endpointUrl: endpointUrl ?? this.aiGateway.endpointUrl,
      };
    } else if (target === "mac-studio") {
      this.aiGateway = {
        enabled: true,
        target: "mac-studio",
        status: "online",
        endpointUrl: endpointUrl ?? "http://10.10.99.20:8080/v1",
      };
    } else {
      this.aiGateway = {
        enabled: true,
        target: "desktop-pc",
        status: "online",
        endpointUrl: endpointUrl ?? "http://10.10.99.45:11434/v1",
      };
    }
    return this.getAiGateway();
  }

  getNotificationSettings(): NotificationSettings {
    return {
      pushEnabled: this.pushAlertsEnabled,
      rules: MOCK_NOTIFICATION_RULES.map((r) => ({ ...r })),
    };
  }

  async setPushAlertsEnabled(enabled: boolean): Promise<NotificationSettings> {
    this.pushAlertsEnabled = enabled;
    return this.getNotificationSettings();
  }

  getSimulationState(): SimulationState {
    return { ...this.simulationState };
  }

  async simulateCoreDrop(): Promise<OverviewSummary> {
    const nowIso = new Date().toISOString();
    this.simulationState = { active: true, stage: "soft" };

    this.devices = this.devices.map((d) => {
      if (d.id !== CORE_DROP_DEVICE_ID) return d;
      const next = cloneDevice(d);
      next.ping.status = "down";
      next.ping.latencyMs = null;
      next.ping.packetLossPct = 100;
      next.ping.lastPolledAt = nowIso;
      next.ping.history24 = [
        ...next.ping.history24.slice(1),
        { ts: nowIso, latencyMs: null, lossPct: 100, status: "down" },
      ];
      next.stateType = "soft";
      next.retryCount = "2/3";
      next.ssh.reachable = false;
      next.ssh.lastTriggerType = "event_ping_fail";
      return next;
    });

    const suppressedCount = this.getEffectiveDevices().filter(
      (d) => d.effectiveStatus === "unreachable",
    ).length;

    this.extraEvents = [
      {
        id: `ev-sim-${Date.now()}`,
        timestamp: nowIso,
        deviceId: CORE_DROP_DEVICE_ID,
        hostname: CORE_DROP_DEVICE_ID,
        buildingCode: "nb",
        building: "North Building",
        floor: "LG",
        previousStatus: "up",
        newStatus: "down",
        stateType: "soft",
        retryCount: "2/3",
        isFlapping: false,
        latencyMs: null,
        packetLossPct: 100,
        message: `Core Drop (Soft 2/3) · ${suppressedCount} downstream devices marked Unreachable`,
      },
      ...this.extraEvents,
    ];

    return this.getOverview();
  }

  async advanceSimulationToHard(): Promise<OverviewSummary> {
    if (!this.simulationState.active || this.simulationState.stage === "hard") {
      return this.getOverview();
    }
    const nowIso = new Date().toISOString();
    this.simulationState = { active: true, stage: "hard" };

    this.devices = this.devices.map((d) => {
      if (d.id !== CORE_DROP_DEVICE_ID) return d;
      const next = cloneDevice(d);
      next.stateType = "hard";
      next.retryCount = "3/3";
      next.ping.lastPolledAt = nowIso;
      return next;
    });

    const suppressedCount = this.getEffectiveDevices().filter(
      (d) => d.effectiveStatus === "unreachable",
    ).length;

    this.extraEvents = [
      {
        id: `ev-sim-hard-${Date.now()}`,
        timestamp: nowIso,
        deviceId: CORE_DROP_DEVICE_ID,
        hostname: CORE_DROP_DEVICE_ID,
        buildingCode: "nb",
        building: "North Building",
        floor: "LG",
        previousStatus: "down",
        newStatus: "down",
        stateType: "hard",
        retryCount: "3/3",
        isFlapping: false,
        latencyMs: null,
        packetLossPct: 100,
        message: `Escalated to Hard Down (3/3) · ${suppressedCount} child alerts suppressed`,
      },
      ...this.extraEvents,
    ];

    return this.getOverview();
  }

  async resetSimulation(): Promise<OverviewSummary> {
    this.simulationState = { active: false, stage: "idle" };
    this.extraEvents = [];
    const baselineCore = MOCK_SWITCHES.find((d) => d.id === CORE_DROP_DEVICE_ID);
    if (baselineCore) {
      this.devices = this.devices.map((d) => {
        if (d.id !== CORE_DROP_DEVICE_ID) return d;
        const restored = cloneDevice(baselineCore);
        return this.globalSnmpEnabled ? applySnmpState(restored, true) : restored;
      });
    }
    this.incidentAcknowledgements.delete("inc-sim-core-01");
    return this.getOverview();
  }

  async acknowledgeDevice(
    deviceId: string,
    owner: string,
    note: string,
  ): Promise<SwitchDevice | null> {
    const ack: AcknowledgementInfo = {
      acknowledged: true,
      owner: owner.trim() || "NOC Engineer",
      note: note.trim() || "Investigating alert",
      acknowledgedAt: new Date().toISOString(),
    };
    this.devices = this.devices.map((d) => {
      if (d.id !== deviceId) return d;
      const next = cloneDevice(d);
      next.acknowledgement = ack;
      return next;
    });
    return this.getDeviceById(deviceId);
  }

  async clearDeviceAcknowledgement(deviceId: string): Promise<SwitchDevice | null> {
    this.devices = this.devices.map((d) => {
      if (d.id !== deviceId) return d;
      const next = cloneDevice(d);
      delete next.acknowledgement;
      return next;
    });
    return this.getDeviceById(deviceId);
  }

  async acknowledgeIncident(
    incidentId: string,
    owner: string,
    note: string,
  ): Promise<AiIncident | null> {
    const ack: AcknowledgementInfo = {
      acknowledged: true,
      owner: owner.trim() || "NOC Engineer",
      note: note.trim() || "Acknowledged by operator",
      acknowledgedAt: new Date().toISOString(),
    };
    this.incidentAcknowledgements.set(incidentId, ack);

    const target = (await this.getIncidents()).find((i) => i.id === incidentId);
    if (target) {
      await this.acknowledgeDevice(target.rootCauseDeviceId, ack.owner, ack.note);
    }
    return (await this.getIncidents()).find((i) => i.id === incidentId) ?? null;
  }

  async clearIncidentAcknowledgement(incidentId: string): Promise<AiIncident | null> {
    const existing = (await this.getIncidents()).find((i) => i.id === incidentId);
    this.incidentAcknowledgements.delete(incidentId);
    if (existing) {
      await this.clearDeviceAcknowledgement(existing.rootCauseDeviceId);
    }
    return (await this.getIncidents()).find((i) => i.id === incidentId) ?? null;
  }

  async setDeviceMaintenance(
    deviceId: string,
    enabled: boolean,
    durationLabel = "2h remaining",
    reason = "firmware upgrade",
  ): Promise<SwitchDevice | null> {
    const nowIso = new Date().toISOString();
    this.devices = this.devices.map((d) => {
      if (d.id !== deviceId) return d;
      const next = cloneDevice(d);
      if (enabled) {
        next.maintenance = {
          enabled: true,
          durationLabel: durationLabel.trim() || "2h remaining",
          reason: reason.trim() || "scheduled maintenance",
          startedAt: nowIso,
        };
      } else {
        delete next.maintenance;
      }
      return next;
    });
    return this.getDeviceById(deviceId);
  }

  async getDiscoveryCandidates(): Promise<DiscoveryCandidate[]> {
    return this.discoveryCandidates.map(cloneCandidate);
  }

  async approveDiscoveryCandidate(
    id: string,
    override?: ApproveDiscoveryOverride,
  ): Promise<{ device: SwitchDevice; candidate: DiscoveryCandidate } | null> {
    const candidate = this.discoveryCandidates.find((c) => c.id === id);
    if (!candidate) return null;

    const buildingCode = override?.buildingCode ?? candidate.parsedLocation.buildingCode ?? "nb";
    const floor = override?.floor ?? candidate.parsedLocation.floor ?? "G";
    const role = override?.role ?? candidate.suggestedRole;
    const roomInput =
      override?.room ??
      candidate.parsedLocation.room ??
      `${buildingCode.toUpperCase()}-${floor}IDF-01`;
    const building = BUILDING_DIRECTORY[buildingCode];

    let hostname = buildUniformHostname(buildingCode, floor, roomInput, role, 1);
    if (candidate.parseConfidence === "exact" && !override) {
      hostname = candidate.rawHostname.toLowerCase();
    }
    // Avoid ID collisions
    let suffix = 2;
    const baseName = hostname;
    while (this.devices.some((d) => d.id === hostname)) {
      hostname = `${baseName}_${suffix++}`;
    }

    const uplinkParentId =
      override?.uplinkParentId ??
      candidate.observedUplinkDeviceId ??
      this.devices.find(
        (d) =>
          d.location.buildingCode === buildingCode &&
          (d.role === "distribution" || d.role === "core"),
      )?.id;

    const newDevice = createDeviceFromApprovedCandidate(candidate, {
      hostname,
      buildingCode,
      building,
      floor,
      room: roomInput.toUpperCase(),
      role,
      uplinkParentId,
    });

    if (this.globalSnmpEnabled) {
      this.devices.push(applySnmpState(newDevice, true));
    } else {
      this.devices.push(newDevice);
    }

    const nowIso = new Date().toISOString();
    this.discoveryCandidates = this.discoveryCandidates.map((c) =>
      c.id === id
        ? {
            ...c,
            status: "approved",
            reviewedAt: nowIso,
            reviewedBy: "NOC Engineer",
            parsedLocation: {
              building,
              buildingCode,
              floor,
              room: roomInput.toUpperCase(),
              mapNodeId: `${buildingCode}:${floor}`,
            },
            suggestedRole: role,
          }
        : c,
    );

    this.extraDiscoveryLogs.unshift({
      id: `log-disc-app-${Date.now()}`,
      timestamp: nowIso,
      deviceId: newDevice.id,
      hostname: newDevice.hostname,
      ip: newDevice.ip,
      buildingCode,
      building,
      floor,
      severity: "info",
      facility: "DISCOVERY",
      source: "discovery",
      message: `Approved ${candidate.rawHostname} into inventory as ${newDevice.hostname}`,
    });

    const updated = this.discoveryCandidates.find((c) => c.id === id)!;
    return { device: cloneDevice(newDevice), candidate: cloneCandidate(updated) };
  }

  async dismissDiscoveryCandidate(id: string): Promise<DiscoveryCandidate | null> {
    const nowIso = new Date().toISOString();
    const target = this.discoveryCandidates.find((c) => c.id === id);
    if (!target) return null;
    this.discoveryCandidates = this.discoveryCandidates.map((c) =>
      c.id === id ? { ...c, status: "dismissed", reviewedAt: nowIso, reviewedBy: "NOC Engineer" } : c,
    );
    const updated = this.discoveryCandidates.find((c) => c.id === id)!;
    return cloneCandidate(updated);
  }

  async restoreDiscoveryCandidate(id: string): Promise<DiscoveryCandidate | null> {
    const target = this.discoveryCandidates.find((c) => c.id === id);
    if (!target) return null;
    this.discoveryCandidates = this.discoveryCandidates.map((c) =>
      c.id === id ? { ...c, status: "pending", reviewedAt: undefined, reviewedBy: undefined } : c,
    );
    const updated = this.discoveryCandidates.find((c) => c.id === id)!;
    return cloneCandidate(updated);
  }

  async simulateNewDiscovery(): Promise<DiscoveryCandidate> {
    const seed = SIMULATION_DISCOVERY_POOL[this.simDiscoveryCursor % SIMULATION_DISCOVERY_POOL.length];
    this.simDiscoveryCursor += 1;
    const parsed = parseUniformHostname(seed.rawHostname, seed.hintRole);
    const nowIso = new Date().toISOString();

    const candidate: DiscoveryCandidate = {
      id: `disc-sim-${Date.now()}`,
      detectedAt: nowIso,
      source: seed.source,
      rawHostname:
        this.simDiscoveryCursor > SIMULATION_DISCOVERY_POOL.length
          ? `${seed.rawHostname}_${this.simDiscoveryCursor}`
          : seed.rawHostname,
      ip: seed.ip,
      mac: seed.mac,
      vendor: seed.vendor,
      model: seed.model,
      osVersion: seed.osVersion,
      observedUplinkDeviceId: seed.observedUplinkDeviceId,
      observedUplinkPort: seed.observedUplinkPort,
      suggestedRole: parsed.role,
      parsedLocation: {
        building: parsed.building,
        buildingCode: parsed.buildingCode,
        floor: parsed.floor,
        room: parsed.room,
        mapNodeId: parsed.mapNodeId,
      },
      parseConfidence: parsed.confidence,
      parseReason: parsed.reason,
      status: "pending",
    };

    this.discoveryCandidates = [candidate, ...this.discoveryCandidates];
    this.extraDiscoveryLogs.unshift({
      id: `log-disc-${Date.now()}`,
      timestamp: nowIso,
      deviceId: candidate.id,
      hostname: candidate.rawHostname,
      ip: candidate.ip,
      buildingCode: parsed.buildingCode ?? "nb",
      building: parsed.building ?? "Unassigned",
      floor: parsed.floor ?? "G",
      severity: "info",
      facility: "DISCOVERY",
      source: "discovery",
      message: `Detected via ${candidate.source.toUpperCase()} · ${parsed.reason}`,
    });

    return cloneCandidate(candidate);
  }

  getScaleClusterMembers(params: ScaleMembersQuery = {}): ScaleMembersResult {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.max(5, Math.min(50, params.pageSize ?? 12));
    const q = (params.query ?? "").trim().toLowerCase();

    const filtered = SYNTHETIC_FLEET.filter((m) => {
      if (params.buildingCode && m.buildingCode !== params.buildingCode) return false;
      if (params.role && m.role !== params.role) return false;
      if (params.floor && m.floor !== params.floor) return false;
      if (q && !`${m.hostname} ${m.ip} ${m.room}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const start = (page - 1) * pageSize;
    return {
      items: filtered.slice(start, start + pageSize),
      total: filtered.length,
      page,
      pageSize,
      upCount: filtered.filter((m) => m.status === "up").length,
      degradedCount: filtered.filter((m) => m.status === "degraded").length,
      downCount: filtered.filter((m) => m.status === "down").length,
    };
  }

  async getDevices(): Promise<SwitchDevice[]> {
    return this.getEffectiveDevices();
  }

  async getDeviceById(id: string): Promise<SwitchDevice | null> {
    const found = this.getEffectiveDevices().find((d) => d.id === id);
    return found ? cloneDevice(found) : null;
  }

  async getIncidents(): Promise<AiIncident[]> {
    return this.buildActiveIncidents(this.getEffectiveDevices());
  }

  async getConfigSnapshots(): Promise<SwitchConfigSnapshot[]> {
    return buildMockConfigSnapshots(this.getEffectiveDevices());
  }

  async getDriftFindings(): Promise<DriftFinding[]> {
    return MOCK_DRIFT_FINDINGS.map((item) => ({
      ...item,
      proposedFixCli: [...item.proposedFixCli],
    }));
  }

  async getCampusLogs(): Promise<CampusLogEntry[]> {
    const effective = this.getEffectiveDevices();
    const entries: CampusLogEntry[] = [...this.extraDiscoveryLogs];

    for (const ev of [...this.extraEvents, ...MOCK_STATE_CHANGES]) {
      const dev = effective.find((d) => d.id === ev.deviceId);
      entries.push({
        id: `log-${ev.id}`,
        timestamp: ev.timestamp,
        deviceId: ev.deviceId,
        hostname: ev.hostname,
        ip: dev?.ip ?? "—",
        buildingCode: ev.buildingCode,
        building: ev.building,
        floor: ev.floor,
        severity:
          ev.newStatus === "down"
            ? "critical"
            : ev.newStatus === "degraded"
              ? "warning"
              : "info",
        facility: "ICMP",
        source: "icmp_probe",
        message: ev.message,
      });
    }

    for (const d of effective) {
      d.ssh.recentLogs.forEach((l, idx) => {
        entries.push({
          id: `ssh-${d.id}-${idx}`,
          timestamp: l.timestamp,
          deviceId: d.id,
          hostname: d.hostname,
          ip: d.ip,
          buildingCode: d.location.buildingCode,
          building: d.location.building,
          floor: d.location.floor,
          severity: l.severity,
          facility: l.facility,
          source: "ssh_buffer",
          message: l.message,
        });
      });
    }

    return entries.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  async traceDeviceReachability(deviceId: string): Promise<UnreachableTraceResult | null> {
    const effective = this.getEffectiveDevices();
    const target = effective.find((d) => d.id === deviceId);
    if (!target) return null;

    const byId = new Map(effective.map((d) => [d.id, d]));
    const parent = target.uplinkParentId ? byId.get(target.uplinkParentId) : undefined;
    const aiOnline = this.aiGateway.enabled && this.aiGateway.status === "online";
    const matchingInc = this.buildActiveIncidents(effective).find((i) =>
      i.affectedDeviceIds.includes(target.id),
    );

    const steps: TraceCheckStep[] = [];

    if (target.effectiveStatus === "maintenance") {
      steps.push({
        stepNumber: 1,
        title: "ICMP Reachability",
        status: "info",
        summary: `Maintenance active (${target.maintenance?.durationLabel ?? "active"})`,
        detail: `Alerts suppressed (${target.maintenance?.reason ?? "scheduled maintenance"}).`,
      });
    } else if (target.ping.status === "down" || target.effectiveStatus === "unreachable") {
      steps.push({
        stepNumber: 1,
        title: "ICMP Reachability",
        status: "fail",
        summary: `100% loss (${target.stateType === "soft" ? `Soft ${target.retryCount ?? "2/3"}` : "Hard 3/3"})`,
        detail: `Last echo to ${target.ip} timed out at ${target.ping.lastPolledAt}.`,
      });
    } else if (target.ping.status === "degraded") {
      steps.push({
        stepNumber: 1,
        title: "ICMP Reachability",
        status: "warn",
        summary: `${target.ping.latencyMs ?? "—"} ms · ${target.ping.packetLossPct}% loss`,
        detail: `Above baseline (<10 ms, 0% loss). State: ${target.stateType}${target.isFlapping ? ", Flapping" : ""}.`,
      });
    } else {
      steps.push({
        stepNumber: 1,
        title: "ICMP Reachability",
        status: "pass",
        summary: `Reachable · ${target.ping.latencyMs ?? 0} ms (0% loss)`,
        detail: `30s ICMP probe healthy on ${target.ip}.`,
      });
    }

    if (!parent) {
      steps.push({
        stepNumber: 2,
        title: "Upstream Parent",
        status: target.effectiveStatus === "down" ? "fail" : "info",
        summary: `${target.hostname} is a top-level edge node`,
        detail: "No upstream campus switch; connects directly to WAN / ISP transit.",
      });
    } else if (parent.effectiveStatus === "down" || parent.effectiveStatus === "unreachable") {
      steps.push({
        stepNumber: 2,
        title: "Upstream Parent",
        status: "fail",
        summary: `${parent.hostname} is ${parent.effectiveStatus === "unreachable" ? "Unreachable" : "Down"}`,
        detail: `Child alerts for ${target.hostname} suppressed as Unreachable (Parent Down).`,
      });
    } else if (parent.effectiveStatus === "degraded") {
      steps.push({
        stepNumber: 2,
        title: "Upstream Parent",
        status: "warn",
        summary: `${parent.hostname} degraded (${parent.ping.latencyMs ?? "—"} ms)`,
        detail: `Upstream parent shows ${parent.ping.packetLossPct}% packet loss.`,
      });
    } else {
      steps.push({
        stepNumber: 2,
        title: "Upstream Parent",
        status: "pass",
        summary: `${parent.hostname} is Up (${parent.ping.latencyMs ?? "—"} ms)`,
        detail: `Fault isolated to the link or ${target.hostname}.`,
      });
    }

    const parentPortMatch = parent?.ssh.interfaces.find(
      (iface) =>
        iface.description?.toLowerCase().includes(target.hostname.toLowerCase()) ||
        parent.ssh.lldpNeighbors.some(
          (n) =>
            n.localPort === iface.name &&
            n.neighborName.toLowerCase() === target.hostname.toLowerCase(),
        ),
    );
    const localUplink = target.ssh.interfaces[0];
    const highestErrorIface = [...target.ssh.interfaces].sort(
      (a, b) => b.crcErrors + b.inputErrors - (a.crcErrors + a.inputErrors),
    )[0];

    let upstreamPortLabel: string | undefined;
    if (parent && parentPortMatch) {
      upstreamPortLabel = parentPortMatch.name;
      const portBad =
        parentPortMatch.status !== "up" ||
        parentPortMatch.crcErrors > 0 ||
        parentPortMatch.inputErrors > 0;
      steps.push({
        stepNumber: 3,
        title: "LLDP Port & Counters",
        status: parentPortMatch.status !== "up" ? "fail" : portBad ? "warn" : "pass",
        summary: `${parent.hostname} ${parentPortMatch.name}: ${parentPortMatch.status.toUpperCase()} (${parentPortMatch.speed})`,
        detail: `CRC: ${parentPortMatch.crcErrors} · Input err: ${parentPortMatch.inputErrors}.`,
      });
    } else if (highestErrorIface && (highestErrorIface.crcErrors > 0 || highestErrorIface.status !== "up")) {
      upstreamPortLabel = highestErrorIface.name;
      steps.push({
        stepNumber: 3,
        title: "Local Interface Counters",
        status: highestErrorIface.status !== "up" ? "fail" : "warn",
        summary: `${highestErrorIface.name}: ${highestErrorIface.status.toUpperCase()} · ${highestErrorIface.crcErrors} CRC`,
        detail: `Input err: ${highestErrorIface.inputErrors} · CPU: ${target.ssh.cpuPct ?? "—"}%.`,
      });
    } else {
      upstreamPortLabel = localUplink?.name;
      steps.push({
        stepNumber: 3,
        title: "LLDP & SSH State",
        status: target.ssh.reachable ? "pass" : "warn",
        summary: localUplink
          ? `${localUplink.name}: ${localUplink.status.toUpperCase()} (${localUplink.speed})`
          : "Cached snapshot",
        detail: `${target.ssh.lldpNeighbors.length} LLDP neighbors · ${target.ssh.configSummary}.`,
      });
    }

    let verdict: string;
    if (target.effectiveStatus === "unreachable" && target.unreachableParentHostname) {
      verdict = `Restore upstream parent ${target.unreachableParentHostname} first; alerts on ${target.hostname} stay suppressed.`;
    } else if (target.effectiveStatus === "down" && parent && parentPortMatch && parentPortMatch.status !== "up") {
      verdict = `Likely fiber/SFP fault or power loss between ${parent.hostname} ${parentPortMatch.name} and ${target.location.room}.`;
    } else if (target.effectiveStatus === "down" && !parent) {
      verdict = `Top-level node ${target.hostname} unreachable. Verify rack PDU and ISP handoff in ${target.location.room}.`;
    } else if (highestErrorIface && highestErrorIface.crcErrors >= 1000) {
      verdict = `Optical degradation on ${target.hostname} ${highestErrorIface.name} (${highestErrorIface.crcErrors.toLocaleString()} CRC). Inspect LC patch in ${target.location.room}.`;
    } else if (highestErrorIface && highestErrorIface.crcErrors > 0) {
      verdict = `Duplex mismatch or loop-guard event on ${highestErrorIface.name} (${highestErrorIface.crcErrors} CRC, CPU ${target.ssh.cpuPct ?? "—"}%).`;
    } else if (target.effectiveStatus === "maintenance") {
      verdict = `Device is in scheduled maintenance (${target.maintenance?.durationLabel}).`;
    } else {
      verdict = `${target.hostname} and its path to ${parent?.hostname ?? "WAN"} are healthy.`;
    }

    return {
      deviceId: target.id,
      hostname: target.hostname,
      ip: target.ip,
      effectiveStatus: target.effectiveStatus,
      tracedAt: new Date().toISOString(),
      steps,
      verdict,
      upstreamParentHostname: parent?.hostname,
      upstreamPort: upstreamPortLabel,
      aiHypothesis: aiOnline ? matchingInc?.aiHypothesis : undefined,
      aiConfidence: aiOnline ? matchingInc?.confidence : undefined,
    };
  }

  async getCollectorStatus(): Promise<CollectorComponent[]> {
    return this.buildCollectors(this.getEffectiveDevices());
  }

  async getStateChanges(): Promise<StateChangeEvent[]> {
    return [...this.extraEvents, ...MOCK_STATE_CHANGES];
  }

  async setGlobalSnmpEnabled(enabled: boolean): Promise<SwitchDevice[]> {
    this.globalSnmpEnabled = enabled;
    this.devices = this.devices.map((d) => applySnmpState(d, enabled));
    return this.getDevices();
  }

  async setDeviceSnmpEnabled(deviceId: string, enabled: boolean): Promise<SwitchDevice | null> {
    this.devices = this.devices.map((d) => (d.id === deviceId ? applySnmpState(d, enabled) : d));
    this.globalSnmpEnabled = this.devices.every((d) => d.capabilities.snmpEnabled);
    return this.getDeviceById(deviceId);
  }

  async runManualDiagnostic(deviceId: string): Promise<SwitchDevice | null> {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const nowIso = new Date().toISOString();
    const clock = nowIso.slice(0, 19).replace("T", " ");

    this.devices = this.devices.map((d) => {
      if (d.id !== deviceId) return d;
      const next = cloneDevice(d);
      next.ssh.lastRoutinePollAt = nowIso;
      next.ssh.lastTriggerType = "manual_diagnostic";
      next.ssh.recentLogs = [
        {
          timestamp: clock,
          severity: next.ssh.reachable ? ("info" as const) : ("critical" as const),
          facility: "DIAG",
          message: next.ssh.reachable
            ? "On-demand read-only SSH diagnostic completed"
            : `SSH diagnostic timed out on ${next.ip}:22`,
        },
        ...next.ssh.recentLogs,
      ].slice(0, 6);
      return next;
    });
    return this.getDeviceById(deviceId);
  }

  async triggerIcmpPoll(): Promise<OverviewSummary> {
    const nowMs = Date.now();
    this.lastPollIso = new Date(nowMs).toISOString();
    this.devices = this.devices.map((d, idx) => {
      const next = cloneDevice(d);
      next.ping.lastPolledAt = new Date(nowMs - (idx % 5) * 1000).toISOString();
      return next;
    });
    return this.getOverview();
  }

  async getOverview(): Promise<OverviewSummary> {
    const devices = this.getEffectiveDevices();
    const incidents = this.buildActiveIncidents(devices);
    const reachableRtts = devices
      .filter((d) => d.effectiveStatus !== "unreachable" && d.effectiveStatus !== "maintenance")
      .map((d) => d.ping.latencyMs)
      .filter((v): v is number => v !== null);
    const avgRttMs = reachableRtts.length
      ? Number((reachableRtts.reduce((sum, v) => sum + v, 0) / reachableRtts.length).toFixed(1))
      : 0;

    const unreachableCount = devices.filter((d) => d.effectiveStatus === "unreachable").length;
    const maintenanceCount = devices.filter((d) => d.effectiveStatus === "maintenance").length;
    const acknowledgedCount = devices.filter((d) => d.acknowledgement?.acknowledged).length;
    const pendingDiscoveryCount = this.discoveryCandidates.filter((c) => c.status === "pending").length;

    return {
      totalDevices: devices.length,
      upCount: devices.filter((d) => d.effectiveStatus === "up").length,
      degradedCount: devices.filter((d) => d.effectiveStatus === "degraded").length,
      downCount: devices.filter((d) => d.effectiveStatus === "down").length,
      unreachableCount,
      maintenanceCount,
      suppressedAlertsCount: unreachableCount + maintenanceCount,
      acknowledgedCount,
      avgRttMs,
      activeAlertsCount: incidents.filter((i) => !i.acknowledgement?.acknowledged).length,
      pendingDiscoveryCount,
      lastPollIso: this.lastPollIso,
      pollIntervalSeconds: 30,
      sshRoutineIntervalLabel: "10–15m",
      sshInventoryIntervalLabel: "1–6h",
      globalSnmpEnabled: this.globalSnmpEnabled,
      snmpEnabledDeviceCount: devices.filter((d) => d.capabilities.snmpEnabled).length,
      aiGateway: this.getAiGateway(),
      simulationActive: this.simulationState.active,
      buildings: buildBuildingSummaries(devices),
      roleSummaries: buildRoleSummaries(devices),
      latencySeries24h: MOCK_LATENCY_24H.map((pt, idx) =>
        idx === MOCK_LATENCY_24H.length - 1 ? { ...pt, avgRttMs } : { ...pt },
      ),
      recentStateChanges: [...this.extraEvents, ...MOCK_STATE_CHANGES].slice(0, 8),
      topIncident: incidents[0] ?? null,
      collectors: this.buildCollectors(devices),
    };
  }

  async search(query: string): Promise<SearchHit[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];

    const effective = this.getEffectiveDevices();
    const incidents = this.buildActiveIncidents(effective);
    const hits: SearchHit[] = [];

    for (const d of effective) {
      const hay =
        `${d.hostname} ${d.ip} ${d.role} ${d.location.building} ${d.location.buildingCode} ${d.location.floor} ${d.location.room} ${d.model}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({
          kind: "device",
          id: d.id,
          label: d.hostname,
          sublabel: `${d.ip} · ${d.location.building} · Level ${d.location.floor}`,
          status: d.effectiveStatus,
          targetTab: "devices",
        });
      }
    }

    for (const c of this.discoveryCandidates.filter((x) => x.status === "pending")) {
      if (`${c.rawHostname} ${c.ip} ${c.vendor} ${c.model}`.toLowerCase().includes(q)) {
        hits.push({
          kind: "discovery",
          id: c.id,
          label: c.rawHostname,
          sublabel: `Pending approval · ${c.ip} · ${c.parseConfidence} match`,
          targetTab: "discovery",
        });
      }
    }

    for (const inc of incidents) {
      const hay = `${inc.title} ${inc.affectedHostnames.join(" ")} ${inc.deterministicSummary}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({
          kind: "incident",
          id: inc.id,
          label: inc.title,
          sublabel: inc.affectedHostnames.join(", "),
          status: inc.severity,
          targetTab: "ai-diagnostics",
        });
      }
    }

    for (const b of buildBuildingSummaries(effective)) {
      if (`${b.building} ${b.buildingCode}`.toLowerCase().includes(q)) {
        hits.push({
          kind: "building",
          id: b.buildingCode,
          label: b.building,
          sublabel: `${b.deviceCount} devices · ${b.downCount} down · ${b.degradedCount} degraded`,
          status: b.status,
          targetTab: "campus-map",
        });
      }
    }

    return hits.slice(0, 8);
  }

  async getConnectionInfo(): Promise<CollectorConnectionInfo> {
    try {
      const res = await fetch("/api/nodeus/status");
      if (res.ok) {
        return (await res.json()) as CollectorConnectionInfo;
      }
    } catch {
      // Fallback to local defaults when API is unreachable
    }
    return {
      mode: "demo",
      collectorReady: false,
      seedCidrs: ["10.10.0.0/21", "10.20.0.0/16"],
      seedRouters: ["10.10.0.254", "10.10.0.253"],
      sshUser: "nodeus_ro",
      sshPort: 22,
      sshKeyConfigured: false,
      snmpConfigured: false,
      aiGatewayConfigured: false,
    };
  }

  async runNetworkScan(subnets?: string[]): Promise<NetworkScanResult> {
    const startedAt = new Date().toISOString();
    const targetSubnets =
      subnets && subnets.length > 0 ? subnets : ["10.10.0.0/21", "10.20.0.0/16"];

    // Add 2 newly discovered nodes from pool so one-click scan yields reviewable results
    const c1 = await this.simulateNewDiscovery();
    const c2 = await this.simulateNewDiscovery();
    const completedAt = new Date().toISOString();

    return {
      startedAt,
      completedAt,
      mode: "demo",
      subnetsScanned: targetSubnets,
      hostsProbed: 512,
      lldpNeighborsFound: 28,
      sshReadOnlyVerified: 26,
      newCandidatesCount: 2,
      newCandidateIds: [c1.id, c2.id],
      stages: [
        { label: "ICMP Sweep", detail: `Probed ${targetSubnets.join(", ")} (512 addresses)`, durationMs: 320 },
        { label: "LLDP / CDP Crawl", detail: "Walked neighbors starting from core routers", durationMs: 420 },
        { label: "Read-Only SSH Check", detail: "Verified hostname, vendor, model & OS version", durationMs: 460 },
        { label: "Location Parse", detail: "Queued 2 candidates with building & floor placement", durationMs: 180 },
      ],
    };
  }
}

/**
 * Live backend adapter — automatically active when VITE_NODEUS_MODE=live.
 * Delegates discovery scans & collector status directly to server-side
 * /api/nodeus/* routes so SSH credentials stay exclusively on the server.
 */
class LiveApiDataService extends MockDataService {
  override readonly isMockMode = false;

  override async runNetworkScan(subnets?: string[]): Promise<NetworkScanResult> {
    const startedAt = new Date().toISOString();
    const res = await fetch("/api/nodeus/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subnets: subnets ?? [] }),
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error || `Live scan failed (HTTP ${res.status})`);
    }
    const data = (await res.json()) as {
      subnets?: string[];
      discovered?: DiscoveryCandidate[];
      message?: string;
    };
    return {
      startedAt,
      completedAt: new Date().toISOString(),
      mode: "live",
      subnetsScanned: data.subnets ?? subnets ?? [],
      hostsProbed: 0,
      lldpNeighborsFound: data.discovered?.length ?? 0,
      sshReadOnlyVerified: data.discovered?.length ?? 0,
      newCandidatesCount: data.discovered?.length ?? 0,
      newCandidateIds: (data.discovered ?? []).map((d) => d.id),
      stages: [
        { label: "Server Collector", detail: data.message ?? "Live scan queued", durationMs: 0 },
      ],
    };
  }
}

const USE_LIVE_MODE = import.meta.env.VITE_NODEUS_MODE === "live";
export const dataService: DataService = USE_LIVE_MODE
  ? new LiveApiDataService()
  : new MockDataService();
