import type {
  AiGatewayConfig,
  BuildingCode,
  CampusFloor,
  CampusLogEntry,
  DeviceRole,
  DiscoveryCandidate,
  DriftFinding,
  NotificationSettings,
  OverviewSummary,
  ScaleClusterMember,
  SearchHit,
  SwitchConfigSnapshot,
  SwitchDevice,
  UnreachableTraceResult,
} from "../types/nodeus";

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

export interface ManagedAuditLogItem {
  id: string;
  timestamp: string;
  action: string;
  actorEmail: string | null;
  target: string | null;
  outcome: string;
}

export interface OnboardingSiteProfile {
  id: string;
  siteName: string;
  mapPack: "none" | "sunway_campus";
  dataMode: "live" | "demo";
  aiDefaultMode: "disabled" | "local" | "remote";
  hostnamePatternMode: "standard" | "custom" | "manual";
  hostnamePatternRegex: string;
  approvalPolicy: "auto_high_confidence" | "manual_all";
  onboardingStep: number;
  declaredCidrs: string[];
  seedIps: string[];
  seedPreflightPassedAt: string | null;
  seedPreflightHost: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface OnboardingStatusResponse {
  dataMode: "live" | "demo";
  mapPack: "none" | "sunway_campus";
  vaultPersistent: boolean;
  liveTransportAttached: boolean;
  profile: OnboardingSiteProfile;
  credentials: {
    sshUser: { configured: boolean; version: string | null; last4: null };
    sshPassword: { configured: boolean; version: string | null; last4: null };
    sshKey: { configured: boolean; version: string | null; last4: null };
    snmpv3User: { configured: boolean; version: string | null; last4: null };
    snmpv3Auth: { configured: boolean; version: string | null; last4: null };
    snmpv3Priv: { configured: boolean; version: string | null; last4: null };
    sshConfigured: boolean;
    snmpv3Configured: boolean;
  };
  managedDeviceCount: number;
  pendingCandidateCount: number;
  hasSeedPreflightPassed: boolean;
  hasAnyScan: boolean;
  needsOnboarding: boolean;
}

export interface EmptyStateAdapter {
  readonly isMockMode: boolean;
  getAiGateway(): AiGatewayConfig;
  getNotificationSettings(): NotificationSettings;
  getSimulationState(): SimulationState;
  getConfigSnapshots(): Promise<SwitchConfigSnapshot[]>;
  getDriftFindings(): Promise<DriftFinding[]>;
  getCampusLogs(): Promise<CampusLogEntry[]>;
  getOverview(): Promise<OverviewSummary>;
  getDevices(): Promise<SwitchDevice[]>;
  getDiscoveryCandidates(): Promise<DiscoveryCandidate[]>;
  search(query: string): Promise<SearchHit[]>;
  traceDeviceReachability(deviceId: string): Promise<UnreachableTraceResult>;
  getScaleClusterMembers(query: ScaleMembersQuery): ScaleMembersResult;
}
