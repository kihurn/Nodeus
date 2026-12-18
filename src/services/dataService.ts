import {
  buildMockConfigSnapshots,
  MOCK_DRIFT_FINDINGS,
} from "../data/assuranceData";
import {
  DEFAULT_AI_GATEWAY,
  MOCK_COLLECTORS,
  MOCK_INCIDENTS,
  MOCK_NOTIFICATION_RULES,
  MOCK_SNMP_TELEMETRY,
  MOCK_STATE_CHANGES,
  MOCK_SWITCHES,
} from "../data/mockData";
import type {
  AcknowledgementInfo,
  AiGatewayConfig,
  AiGatewayTarget,
  AiIncident,
  BuildingCode,
  BuildingHealthSummary,
  CampusLogEntry,
  CollectorComponent,
  DeviceStatus,
  DriftFinding,
  FloorHealthSummary,
  NotificationSettings,
  OverviewSummary,
  SearchHit,
  StateChangeEvent,
  SwitchConfigSnapshot,
  SwitchDevice,
  TraceCheckStep,
  UnreachableTraceResult,
} from "../types/nodeus";

export interface SimulationState {
  active: boolean;
  stage: "idle" | "soft" | "hard";
}

export interface DataService {
  readonly isMockMode: boolean;
  isGlobalSnmpEnabled(): boolean;
  getAiGateway(): AiGatewayConfig;
  setAiGatewayTarget(
    target: AiGatewayTarget,
    endpointUrl?: string,
  ): Promise<AiGatewayConfig>;
  getNotificationSettings(): NotificationSettings;
  setPushAlertsEnabled(enabled: boolean): Promise<NotificationSettings>;
  getSimulationState(): SimulationState;
  simulateCoreDrop(): Promise<OverviewSummary>;
  advanceSimulationToHard(): Promise<OverviewSummary>;
  resetSimulation(): Promise<OverviewSummary>;
  acknowledgeDevice(
    deviceId: string,
    owner: string,
    note: string,
  ): Promise<SwitchDevice | null>;
  clearDeviceAcknowledgement(deviceId: string): Promise<SwitchDevice | null>;
  acknowledgeIncident(
    incidentId: string,
    owner: string,
    note: string,
  ): Promise<AiIncident | null>;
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
  traceDeviceReachability(deviceId: string): Promise<UnreachableTraceResult | null>;
  getCollectorStatus(): Promise<CollectorComponent[]>;
  getStateChanges(): Promise<StateChangeEvent[]>;
  search(query: string): Promise<SearchHit[]>;
  setGlobalSnmpEnabled(enabled: boolean): Promise<SwitchDevice[]>;
  setDeviceSnmpEnabled(deviceId: string, enabled: boolean): Promise<SwitchDevice | null>;
  runManualDiagnostic(deviceId: string): Promise<SwitchDevice | null>;
  triggerIcmpPoll(): Promise<OverviewSummary>;
}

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
      .map(([, fDevs]) => {
        const upCount = fDevs.filter((x) => x.effectiveStatus === "up").length;
        const degradedCount = fDevs.filter((x) => x.effectiveStatus === "degraded").length;
        const downCount = fDevs.filter((x) => x.effectiveStatus === "down").length;
        const unreachableCount = fDevs.filter((x) => x.effectiveStatus === "unreachable").length;
        const maintenanceCount = fDevs.filter((x) => x.effectiveStatus === "maintenance").length;
        return {
          floor: fDevs[0].location.floor,
          deviceCount: fDevs.length,
          upCount,
          degradedCount,
          downCount,
          unreachableCount,
          maintenanceCount,
          status: worstStatus(fDevs.map(effectiveToBuildingStatus)),
        };
      });

    const upCount = list.filter((x) => x.effectiveStatus === "up").length;
    const degradedCount = list.filter((x) => x.effectiveStatus === "degraded").length;
    const downCount = list.filter((x) => x.effectiveStatus === "down").length;
    const unreachableCount = list.filter((x) => x.effectiveStatus === "unreachable").length;
    const maintenanceCount = list.filter((x) => x.effectiveStatus === "maintenance").length;

    summaries.push({
      buildingCode: code,
      building: list[0].location.building,
      deviceCount: list.length,
      upCount,
      degradedCount,
      downCount,
      unreachableCount,
      maintenanceCount,
      status: worstStatus(list.map(effectiveToBuildingStatus)),
      floors,
    });
  }

  const rank = { down: 0, degraded: 1, up: 2 };
  return summaries.sort(
    (a, b) => rank[a.status] - rank[b.status] || a.building.localeCompare(b.building),
  );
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
    remediationPlaceholder: { ...inc.remediationPlaceholder },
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
          bandwidthInMbps: new Array(24).fill(220),
          bandwidthOutMbps: new Array(24).fill(160),
          sensors: { tempC: 39, fanRpm: 3600, psuStatus: "ok" },
          optics: [],
        };
  } else {
    next.capabilities = { snmpEnabled: false };
    delete next.snmp;
  }
  return next;
}

class MockDataService implements DataService {
  readonly isMockMode = true;
  private globalSnmpEnabled = false;
  private aiGateway: AiGatewayConfig = { ...DEFAULT_AI_GATEWAY };
  private pushAlertsEnabled = false;
  private simulationState: SimulationState = { active: false, stage: "idle" };
  private devices: SwitchDevice[] = MOCK_SWITCHES.map((d) => cloneDevice(d));
  private incidentAcknowledgements = new Map<string, AcknowledgementInfo>();
  private extraEvents: StateChangeEvent[] = [];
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
      const core = byId.get("sw-nb-lg-01");
      const suppressedChildren = effectiveDevices.filter(
        (d) => d.effectiveStatus === "unreachable" && d.unreachableParentHostname === "nb-lg-core-01",
      );
      const isSoft = this.simulationState.stage === "soft";
      const simIncident: AiIncident = {
        id: "inc-sim-core-01",
        title: isSoft
          ? "Primary Core Switch nb-lg-core-01 Soft Down (2/3 Retries)"
          : "Primary Core Switch nb-lg-core-01 Hard Down — Downstream Alerts Suppressed",
        severity: "critical",
        status: "active",
        createdAt: new Date().toISOString(),
        rootCauseDeviceId: "sw-nb-lg-01",
        rootCauseHostname: "nb-lg-core-01",
        affectedDeviceIds: ["sw-nb-lg-01", ...suppressedChildren.map((c) => c.id)],
        affectedHostnames: ["nb-lg-core-01", ...suppressedChildren.map((c) => c.hostname)],
        affectedBuildingCodes: ["nb", "nub", "eb"],
        suppressedChildIds: suppressedChildren.map((c) => c.id),
        suppressedChildHostnames: suppressedChildren.map((c) => c.hostname),
        deterministicSummary: isSoft
          ? `nb-lg-core-01 (10.10.0.1) missed 2/3 ICMP probes (Soft state). Parent-child dependency graph pre-flagged ${suppressedChildren.length} downstream switches as Unreachable (Parent Down) to prevent alert storms.`
          : `nb-lg-core-01 (10.10.0.1) failed 3/3 ICMP probes (Hard Down, 100% loss). Parent-child reachability automatically suppressed ${suppressedChildren.length} duplicate Critical alerts across North, University, and East distribution/access switches.`,
        interfaceErrorsSummary:
          core?.ssh.interfaces
            .map((i) => `${i.name}: ${i.status} (${i.crcErrors} CRC)`)
            .slice(0, 2)
            .join(" · ") || "nb-lg-core-01 management ICMP/SSH unreachable",
        aiHypothesis:
          "Primary core chassis power or supervisor failover in NB-LGMDF-01; upstream peer sb-g-core-01 remains healthy via South Building path.",
        confidence: 96,
        suggestedChecks: [
          {
            command: "display interface 10GE1/0/1",
            purpose: "Verify cross-campus core peer link state from sb-g-core-01",
            targetHostname: "sb-g-core-01",
          },
          {
            command: "display ospf peer brief",
            purpose: "Confirm OSPF Area 0 adjacency loss toward nb-lg-core-01",
            targetHostname: "sb-g-core-01",
          },
        ],
        remediationPlaceholder: {
          command: "display alarm active ; display power",
          undoCommand: "n/a (physical console / UPS inspection)",
          description: "Verify NB-LGMDF-01 rack PDU & core supervisor LED status before failback",
          phase3Locked: true,
        },
      };
      rawIncidents.unshift(simIncident);
    }

    const filtered: AiIncident[] = [];
    for (const inc of rawIncidents) {
      const rootDev = byId.get(inc.rootCauseDeviceId);
      if (rootDev) {
        // Suppress if root device is in scheduled maintenance or unreachable behind a down parent
        if (rootDev.effectiveStatus === "maintenance") {
          continue;
        }
        if (rootDev.effectiveStatus === "unreachable") {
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
      phase: "gateway",
      state:
        gateway.enabled && gateway.status === "online"
          ? "active"
          : gateway.target === "none"
            ? "disabled"
            : "mock",
      detail:
        gateway.enabled && gateway.status === "online"
          ? `Optional AI hypotheses active via ${gateway.endpointUrl}`
          : "Standalone core rule telemetry active (AI offline is a healthy normal state)",
    };

    const maintCount = effectiveDevices.filter((d) => d.effectiveStatus === "maintenance").length;
    const supCount = effectiveDevices.filter((d) => d.effectiveStatus === "unreachable").length;

    return MOCK_COLLECTORS.map((col) => {
      if (col.id === "col-gateway") return gatewayCollector;
      if (col.id === "col-phase1") {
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
      if (d.id !== "sw-nb-lg-01") return d;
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
        deviceId: "sw-nb-lg-01",
        hostname: "nb-lg-core-01",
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
        message: `Simulated Core Drop (Soft 2/3) · ${suppressedCount} downstream devices marked Unreachable (Parent Down)`,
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
      if (d.id !== "sw-nb-lg-01") return d;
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
        deviceId: "sw-nb-lg-01",
        hostname: "nb-lg-core-01",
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
        message: `Escalated to Hard Down (3/3) · Root Core alert active, ${suppressedCount} child alerts suppressed`,
      },
      ...this.extraEvents,
    ];

    return this.getOverview();
  }

  async resetSimulation(): Promise<OverviewSummary> {
    this.simulationState = { active: false, stage: "idle" };
    this.extraEvents = [];
    const baselineCore = MOCK_SWITCHES.find((d) => d.id === "sw-nb-lg-01");
    if (baselineCore) {
      this.devices = this.devices.map((d) => {
        if (d.id !== "sw-nb-lg-01") return d;
        const restored = cloneDevice(baselineCore);
        if (this.globalSnmpEnabled) {
          return applySnmpState(restored, true);
        }
        return restored;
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
    const nowIso = new Date().toISOString();
    const ack: AcknowledgementInfo = {
      acknowledged: true,
      owner: owner.trim() || "NOC Engineer",
      note: note.trim() || "Investigating alert",
      acknowledgedAt: nowIso,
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
    const nowIso = new Date().toISOString();
    const ack: AcknowledgementInfo = {
      acknowledged: true,
      owner: owner.trim() || "NOC Engineer",
      note: note.trim() || "Acknowledged by operator",
      acknowledgedAt: nowIso,
    };
    this.incidentAcknowledgements.set(incidentId, ack);

    const incidents = await this.getIncidents();
    const target = incidents.find((i) => i.id === incidentId) ?? null;
    if (target) {
      await this.acknowledgeDevice(target.rootCauseDeviceId, ack.owner, ack.note);
    }
    const refreshed = await this.getIncidents();
    return refreshed.find((i) => i.id === incidentId) ?? null;
  }

  async clearIncidentAcknowledgement(incidentId: string): Promise<AiIncident | null> {
    const existing = (await this.getIncidents()).find((i) => i.id === incidentId);
    this.incidentAcknowledgements.delete(incidentId);
    if (existing) {
      await this.clearDeviceAcknowledgement(existing.rootCauseDeviceId);
    }
    const refreshed = await this.getIncidents();
    return refreshed.find((i) => i.id === incidentId) ?? null;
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

  async getDevices(): Promise<SwitchDevice[]> {
    return this.getEffectiveDevices();
  }

  async getDeviceById(id: string): Promise<SwitchDevice | null> {
    const found = this.getEffectiveDevices().find((d) => d.id === id);
    return found ? cloneDevice(found) : null;
  }

  async getIncidents(): Promise<AiIncident[]> {
    const effective = this.getEffectiveDevices();
    return this.buildActiveIncidents(effective);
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
    const entries: CampusLogEntry[] = [];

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
    const activeIncidents = this.buildActiveIncidents(effective);
    const matchingInc = activeIncidents.find((i) => i.affectedDeviceIds.includes(target.id));

    const steps: TraceCheckStep[] = [];

    // Step 1: ICMP reachability check
    if (target.effectiveStatus === "maintenance") {
      steps.push({
        stepNumber: 1,
        title: "ICMP Reachability Check",
        status: "info",
        summary: `Maintenance window active (${target.maintenance?.durationLabel ?? "active"})`,
        detail: `Alerts suppressed (${target.maintenance?.reason ?? "scheduled maintenance"}). Underlying probe: ${
          target.ping.latencyMs !== null ? `${target.ping.latencyMs} ms` : "timeout"
        }.`,
      });
    } else if (target.ping.status === "down" || target.effectiveStatus === "unreachable") {
      steps.push({
        stepNumber: 1,
        title: "ICMP Reachability Check",
        status: "fail",
        summary: `100% packet loss (${target.stateType === "soft" ? `Soft ${target.retryCount ?? "2/3"}` : "Hard Down 3/3"})`,
        detail: `Last ICMP echo to ${target.ip} timed out at ${target.ping.lastPolledAt}.`,
      });
    } else if (target.ping.status === "degraded") {
      steps.push({
        stepNumber: 1,
        title: "ICMP Reachability Check",
        status: "warn",
        summary: `RTT ${target.ping.latencyMs ?? "—"} ms · ${target.ping.packetLossPct}% loss`,
        detail: `Exceeds healthy campus baseline (<10 ms, 0% loss). State: ${target.stateType}${
          target.retryCount ? ` (${target.retryCount})` : ""
        }${target.isFlapping ? ", Flapping" : ""}.`,
      });
    } else {
      steps.push({
        stepNumber: 1,
        title: "ICMP Reachability Check",
        status: "pass",
        summary: `Reachable · ${target.ping.latencyMs ?? 0} ms RTT (0% loss)`,
        detail: `Continuous 30s ICMP probe healthy on ${target.ip}.`,
      });
    }

    // Step 2: Upstream parent switch check
    if (!parent) {
      steps.push({
        stepNumber: 2,
        title: "Upstream Parent Switch Check",
        status: target.effectiveStatus === "down" ? "fail" : "info",
        summary: `${target.hostname} is a campus Core root node`,
        detail:
          target.effectiveStatus === "down"
            ? "No upstream campus parent switch; outage originates at this Core device or its management path."
            : "Core chassis reports directly via campus backbone.",
      });
    } else if (parent.effectiveStatus === "down" || parent.effectiveStatus === "unreachable") {
      steps.push({
        stepNumber: 2,
        title: "Upstream Parent Switch Check",
        status: "fail",
        summary: `Parent ${parent.hostname} (${parent.ip}) is ${
          parent.effectiveStatus === "unreachable" ? "Unreachable" : "Down"
        }`,
        detail: `Upstream dependency failed before reaching ${target.hostname}. Child alert suppressed as Unreachable (Parent Down).`,
      });
    } else if (parent.effectiveStatus === "degraded") {
      steps.push({
        stepNumber: 2,
        title: "Upstream Parent Switch Check",
        status: "warn",
        summary: `Parent ${parent.hostname} is Degraded (${parent.ping.latencyMs ?? "—"} ms)`,
        detail: `Upstream parent responds to ICMP with packet loss (${parent.ping.packetLossPct}%).`,
      });
    } else {
      steps.push({
        stepNumber: 2,
        title: "Upstream Parent Switch Check",
        status: "pass",
        summary: `Parent ${parent.hostname} (${parent.ip}) is Up (${parent.ping.latencyMs ?? "—"} ms)`,
        detail: `Upstream distribution/core switch is healthy, isolating fault to the link or ${target.hostname}.`,
      });
    }

    // Step 3: Last known upstream LLDP port & SSH link state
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
        title: "Upstream LLDP Port & SSH Link State",
        status: parentPortMatch.status !== "up" ? "fail" : portBad ? "warn" : "pass",
        summary: `${parent.hostname} ${parentPortMatch.name}: ${parentPortMatch.status.toUpperCase()} (${parentPortMatch.speed})`,
        detail: `CRC errors: ${parentPortMatch.crcErrors} · Input errors: ${parentPortMatch.inputErrors} · Desc: ${
          parentPortMatch.description ?? "—"
        }.`,
      });
    } else if (highestErrorIface && (highestErrorIface.crcErrors > 0 || highestErrorIface.status !== "up")) {
      upstreamPortLabel = highestErrorIface.name;
      steps.push({
        stepNumber: 3,
        title: "Local Uplink & SSH Interface Counters",
        status: highestErrorIface.status !== "up" ? "fail" : "warn",
        summary: `${target.hostname} ${highestErrorIface.name}: ${highestErrorIface.status.toUpperCase()} · ${highestErrorIface.crcErrors} CRC`,
        detail: `Input errors: ${highestErrorIface.inputErrors}, CPU: ${
          target.ssh.cpuPct !== null ? `${target.ssh.cpuPct}%` : "—"
        }.`,
      });
    } else {
      upstreamPortLabel = localUplink?.name;
      steps.push({
        stepNumber: 3,
        title: "Last Known LLDP & SSH Interface State",
        status: target.ssh.reachable ? "pass" : "warn",
        summary: localUplink
          ? `${target.hostname} ${localUplink.name}: ${localUplink.status.toUpperCase()} (${localUplink.speed})`
          : "Cached SSH inventory snapshot",
        detail: `LLDP neighbors recorded: ${target.ssh.lldpNeighbors.length}. ${target.ssh.configSummary}.`,
      });
    }

    // Deterministic verdict
    let verdict: string;
    if (target.effectiveStatus === "unreachable" && target.unreachableParentHostname) {
      verdict = `Root outage is upstream parent ${target.unreachableParentHostname} being Down. Restore ${target.unreachableParentHostname} first; ${target.hostname} alerts remain suppressed.`;
    } else if (target.effectiveStatus === "down" && parent && parentPortMatch && parentPortMatch.status !== "up") {
      verdict = `Likely upstream fiber/SFP fault or local closet power loss on ${parent.hostname} port ${parentPortMatch.name} → ${target.hostname} (${target.location.room}).`;
    } else if (target.effectiveStatus === "down" && !parent) {
      verdict = `Root Core chassis ${target.hostname} (${target.location.room}) unreachable on management ICMP/SSH. Verify PDU/power and check peer core OSPF adjacency.`;
    } else if (highestErrorIface && highestErrorIface.crcErrors >= 1000) {
      verdict = `Optical/patch degradation on ${target.hostname} port ${highestErrorIface.name} (${highestErrorIface.crcErrors.toLocaleString()} CRC errors). Inspect/clean SFP+ LC connector in ${target.location.room}.`;
    } else if (highestErrorIface && highestErrorIface.crcErrors > 0) {
      verdict = `Speed/duplex mismatch or loop-guard event on ${target.hostname} port ${highestErrorIface.name} (${highestErrorIface.crcErrors} CRC errors, CPU ${target.ssh.cpuPct ?? "—"}%).`;
    } else if (target.effectiveStatus === "maintenance") {
      verdict = `Device is inside scheduled maintenance (${target.maintenance?.durationLabel} — ${target.maintenance?.reason}).`;
    } else {
      verdict = `${target.hostname} and its upstream path to ${parent?.hostname ?? "campus backbone"} are healthy.`;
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
    this.devices = this.devices.map((d) => {
      if (d.id !== deviceId) return d;
      return applySnmpState(d, enabled);
    });
    this.globalSnmpEnabled = this.devices.every((d) => d.capabilities.snmpEnabled);
    return this.getDeviceById(deviceId);
  }

  async runManualDiagnostic(deviceId: string): Promise<SwitchDevice | null> {
    await new Promise((resolve) => setTimeout(resolve, 450));
    const nowIso = new Date().toISOString();
    const clock = new Date(nowIso).toISOString().slice(0, 19).replace("T", " ");

    this.devices = this.devices.map((d) => {
      if (d.id !== deviceId) return d;
      const next = cloneDevice(d);
      next.ssh.lastRoutinePollAt = nowIso;
      next.ssh.lastTriggerType = "manual_diagnostic";
      if (next.ssh.reachable) {
        next.ssh.recentLogs = [
          {
            timestamp: clock,
            severity: "info" as const,
            facility: "DIAG",
            message:
              "On-demand read-only SSH diagnostic session completed cleanly (manual_diagnostic)",
          },
          ...next.ssh.recentLogs,
        ].slice(0, 6);
        next.ssh.rawCliOutputs = next.ssh.rawCliOutputs.map((cmd, idx) =>
          idx === 0 ? { ...cmd, collectedAt: nowIso } : cmd,
        );
      } else {
        next.ssh.recentLogs = [
          {
            timestamp: clock,
            severity: "critical" as const,
            facility: "DIAG",
            message: `Manual SSH diagnostic timed out on ${next.ip}:22 (host unreachable)`,
          },
          ...next.ssh.recentLogs,
        ].slice(0, 6);
      }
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
      lastPollIso: this.lastPollIso,
      pollIntervalSeconds: 30,
      sshRoutineIntervalLabel: "10–15m (staggered)",
      sshInventoryIntervalLabel: "1–6h",
      globalSnmpEnabled: this.globalSnmpEnabled,
      snmpEnabledDeviceCount: devices.filter((d) => d.capabilities.snmpEnabled).length,
      aiGateway: this.getAiGateway(),
      simulationActive: this.simulationState.active,
      buildings: buildBuildingSummaries(devices),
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
        `${d.hostname} ${d.ip} ${d.location.building} ${d.location.buildingCode} ${d.location.floor} ${d.location.room} ${d.model}`.toLowerCase();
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

    for (const inc of incidents) {
      const hay =
        `${inc.title} ${inc.affectedHostnames.join(" ")} ${inc.deterministicSummary} ${inc.aiHypothesis ?? ""}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({
          kind: "incident",
          id: inc.id,
          label: inc.title,
          sublabel: inc.confidence
            ? `${inc.confidence}% confidence · ${inc.affectedHostnames.join(", ")}`
            : `Deterministic ICMP/SSH · ${inc.affectedHostnames.join(", ")}`,
          status: inc.severity,
          targetTab: "ai-diagnostics",
        });
      }
    }

    const buildings = buildBuildingSummaries(effective);
    for (const b of buildings) {
      if (`${b.building} ${b.buildingCode}`.toLowerCase().includes(q)) {
        hits.push({
          kind: "building",
          id: b.buildingCode,
          label: b.building,
          sublabel: `${b.deviceCount} switches · ${b.downCount} down · ${b.degradedCount} degraded`,
          status: b.status,
          targetTab: "campus-map",
        });
      }
    }

    return hits.slice(0, 8);
  }
}

export const dataService: DataService = new MockDataService();
