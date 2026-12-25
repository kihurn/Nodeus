export type NavTab =
  | "overview"
  | "campus-map"
  | "devices"
  | "topology"
  | "discovery"
  | "add-switch"
  | "changes"
  | "ai-diagnostics"
  | "drift"
  | "config-backups"
  | "logs"
  | "reports";

export type DeviceRole =
  | "router"
  | "firewall"
  | "load_balancer"
  | "core"
  | "distribution"
  | "access"
  | "wlc"
  | "ap";

export type DeviceStatus = "up" | "degraded" | "down";
export type EffectiveDeviceStatus =
  | "up"
  | "degraded"
  | "down"
  | "unreachable"
  | "maintenance"
  | "unknown"
  | "prepared";
export type CampusFloor =
  | "B2" | "B1" | "LG" | "G" | "M"
  | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "11" | "12";
export type BuildingCode = "nb" | "sb" | "nub" | "eb" | "gc";

export type SshTriggerType =
  | "routine"
  | "inventory"
  | "event_ping_fail"
  | "manual_diagnostic";

export type AiGatewayTarget = "mac-studio" | "desktop-pc" | "none";
export type AiGatewayStatus = "online" | "offline" | "disabled";

export interface AiGatewayConfig {
  enabled: boolean;
  target: AiGatewayTarget;
  status: AiGatewayStatus;
  endpointUrl: string;
  /** Model name, live mode only */
  model?: string;
}

export interface AcknowledgementInfo {
  acknowledged: boolean;
  owner: string;
  note: string;
  acknowledgedAt: string;
}

export interface MaintenanceWindow {
  enabled: boolean;
  durationLabel: string;
  reason: string;
  startedAt: string;
}

export interface NotificationRule {
  id: string;
  label: string;
  condition: string;
  action: string;
}

export interface NotificationSettings {
  pushEnabled: boolean;
  rules: NotificationRule[];
}

export interface DeviceCapabilities {
  snmpEnabled: boolean;
  snmpVersion?: "v3";
}

export interface SnmpSensorTelemetry {
  tempC: number;
  fanRpm: number;
  psuStatus: "ok" | "degraded";
}

export interface SnmpOpticsRow {
  port: string;
  rxDbm: number;
  txDbm: number;
}

export interface SnmpTelemetry {
  bandwidthInMbps: number[];
  bandwidthOutMbps: number[];
  sensors: SnmpSensorTelemetry;
  optics: SnmpOpticsRow[];
}

export interface PingSamplePoint {
  ts: string;
  latencyMs: number | null;
  lossPct: number;
  status: DeviceStatus;
}

export interface PingTelemetry {
  status: DeviceStatus;
  intervalSeconds: number;
  latencyMs: number | null;
  packetLossPct: number;
  history24: PingSamplePoint[];
  lastPolledAt: string;
}

export interface SshInterfaceRow {
  name: string;
  status: "up" | "down" | "err-disabled";
  speed: string;
  crcErrors: number;
  inputErrors: number;
  description?: string;
}

export interface LldpNeighbor {
  localPort: string;
  neighborName: string;
  remotePort: string;
  managementIp?: string;
}

export interface VlanSummaryRow {
  vlanId: number;
  name: string;
  portCount: number;
}

export interface SshLogLine {
  timestamp: string;
  severity: "info" | "warning" | "critical";
  facility: string;
  message: string;
}

export interface RawCliOutput {
  command: string;
  collectedAt: string;
  output: string;
}

export interface SshTelemetry {
  cpuPct: number | null;
  memoryPct: number | null;
  uptime: string;
  reachable: boolean;
  lastRoutinePollAt: string;
  lastInventoryPollAt: string;
  lastTriggerType: SshTriggerType;
  interfaces: SshInterfaceRow[];
  lldpNeighbors: LldpNeighbor[];
  vlanSummary: VlanSummaryRow[];
  configSummary: string;
  recentLogs: SshLogLine[];
  rawCliOutputs: RawCliOutput[];
}

export interface CampusLocation {
  building: string;
  buildingCode: BuildingCode;
  floor: CampusFloor;
  room: string;
  mapNodeId: string;
}

export interface SwitchDevice {
  id: string;
  hostname: string;
  ip: string;
  role: DeviceRole;
  vendor: string;
  model: string;
  osVersion: string;
  uplinkParentId?: string;
  stateType: "soft" | "hard";
  retryCount?: string;
  isFlapping: boolean;
  effectiveStatus: EffectiveDeviceStatus;
  unreachableParentHostname?: string;
  acknowledgement?: AcknowledgementInfo;
  maintenance?: MaintenanceWindow;
  location: CampusLocation;
  capabilities: DeviceCapabilities;
  ping: PingTelemetry;
  ssh: SshTelemetry;
  snmp?: SnmpTelemetry;
  managedClients?: number;
}

export type Device = SwitchDevice;

export interface FleetRoleSummary {
  role: DeviceRole;
  label: string;
  count: number;
  upCount: number;
  degradedCount: number;
  downCount: number;
  scaleCount: number;
}

export interface SuggestedSshCheck {
  command: string;
  purpose: string;
  targetHostname: string;
}

export interface RemediationPreview {
  command: string;
  undoCommand: string;
  description: string;
  readOnlyLocked: true;
}

export interface AiIncident {
  id: string;
  title: string;
  severity: "critical" | "warning";
  status: "active" | "investigating" | "acknowledged";
  createdAt: string;
  rootCauseDeviceId: string;
  rootCauseHostname: string;
  affectedDeviceIds: string[];
  affectedHostnames: string[];
  affectedBuildingCodes: BuildingCode[];
  suppressedChildIds: string[];
  suppressedChildHostnames: string[];
  deterministicSummary: string;
  interfaceErrorsSummary: string;
  acknowledgement?: AcknowledgementInfo;
  aiHypothesis?: string;
  confidence?: number;
  suggestedChecks?: SuggestedSshCheck[];
  remediationPreview: RemediationPreview;
}

export interface StateChangeEvent {
  id: string;
  timestamp: string;
  deviceId: string;
  hostname: string;
  buildingCode: BuildingCode;
  building: string;
  floor: CampusFloor;
  previousStatus?: DeviceStatus;
  /** Sample data only: live events carry a severity, not a state */
  newStatus?: EffectiveDeviceStatus;
  severity?: "info" | "warning" | "critical";
  stateType: "soft" | "hard";
  retryCount?: string;
  isFlapping?: boolean;
  latencyMs: number | null;
  packetLossPct?: number;
  message: string;
}

export interface CollectorComponent {
  id: string;
  name: string;
  hardwareOrMode: string;
  kind: "gateway" | "polling" | "syslog" | "change_control";
  state: "active" | "mock" | "disabled" | "locked";
  intervalLabel?: string;
  detail: string;
}

export interface FloorHealthSummary {
  floor: CampusFloor;
  deviceCount: number;
  upCount: number;
  degradedCount: number;
  downCount: number;
  unreachableCount: number;
  maintenanceCount: number;
  status: DeviceStatus | "unknown";
}

export interface BuildingHealthSummary {
  buildingCode: BuildingCode;
  building: string;
  deviceCount: number;
  upCount: number;
  degradedCount: number;
  downCount: number;
  unreachableCount: number;
  maintenanceCount: number;
  status: DeviceStatus | "unknown";
  floors: FloorHealthSummary[];
}

export interface CampusLatencyPoint {
  ts: string;
  label: string;
  avgRttMs: number;
  p95RttMs: number;
  lossPct: number;
}

export interface OverviewSummary {
  totalDevices: number;
  upCount: number;
  degradedCount: number;
  downCount: number;
  unreachableCount: number;
  maintenanceCount: number;
  suppressedAlertsCount: number;
  acknowledgedCount: number;
  /** null until a switch has answered a ping */
  avgRttMs: number | null;
  activeAlertsCount: number;
  pendingDiscoveryCount: number;
  lastPollIso: string;
  pollIntervalSeconds: number;
  sshRoutineIntervalLabel: string;
  sshInventoryIntervalLabel: string;
  globalSnmpEnabled: boolean;
  snmpEnabledDeviceCount: number;
  aiGateway: AiGatewayConfig;
  simulationActive: boolean;
  buildings: BuildingHealthSummary[];
  roleSummaries: FleetRoleSummary[];
  latencySeries24h: CampusLatencyPoint[];
  recentStateChanges: StateChangeEvent[];
  topIncident: AiIncident | null;
  collectors: CollectorComponent[];
}

export interface SearchHit {
  kind: "device" | "incident" | "building" | "discovery";
  id: string;
  label: string;
  sublabel: string;
  status?: EffectiveDeviceStatus | "critical" | "warning";
  targetTab: NavTab;
}

export interface ConfigDiffLine {
  kind: "context" | "removed" | "added";
  lineNumberPrev?: number;
  lineNumberCurr?: number;
  text: string;
}

export interface SwitchConfigSnapshot {
  deviceId: string;
  hostname: string;
  ip: string;
  building: string;
  floor: CampusFloor;
  vendor: string;
  osVersion: string;
  collectedAt: string;
  lastChangedAt: string;
  changedLinesCount: number;
  sha256Short: string;
  baselineTag: string;
  previousSnapshot: string[];
  currentSnapshot: string[];
  diffLines: ConfigDiffLine[];
  proposedChange?: {
    summary: string;
    cliPreview: string[];
    rollbackPreview: string[];
  };
}

export type DriftCategory =
  | "os_version"
  | "lldp_undocumented"
  | "vlan_mismatch"
  | "duplex_policy"
  | "stp_root";

export interface DriftFinding {
  id: string;
  deviceId: string;
  hostname: string;
  ip: string;
  building: string;
  floor: CampusFloor;
  category: DriftCategory;
  severity: "critical" | "warning" | "info";
  title: string;
  expectedBaseline: string;
  observedSsh: string;
  detectedAt: string;
  sourceCommand: string;
  proposedFixCli: string[];
}

export interface CampusLogEntry {
  id: string;
  timestamp: string;
  deviceId: string;
  hostname: string;
  ip: string;
  buildingCode: BuildingCode;
  building: string;
  floor: CampusFloor;
  severity: "info" | "warning" | "critical";
  facility: string;
  source: "ssh_buffer" | "icmp_probe" | "ssh_inventory" | "discovery";
  message: string;
}

export interface TraceCheckStep {
  stepNumber: number;
  title: string;
  status: "pass" | "warn" | "fail" | "info";
  summary: string;
  detail: string;
}

export interface UnreachableTraceResult {
  deviceId: string;
  hostname: string;
  ip: string;
  effectiveStatus: EffectiveDeviceStatus;
  tracedAt: string;
  steps: TraceCheckStep[];
  verdict: string;
  upstreamParentHostname?: string;
  upstreamPort?: string;
  aiHypothesis?: string;
  aiConfidence?: number;
}

export type DiscoverySource = "lldp" | "icmp_sweep" | "dhcp_lease";
export type ParseConfidence = "exact" | "partial" | "manual";

export interface DiscoveryCandidate {
  id: string;
  detectedAt: string;
  source: DiscoverySource;
  rawHostname: string;
  ip: string;
  mac: string;
  vendor: string;
  model: string;
  osVersion: string;
  observedUplinkDeviceId?: string;
  observedUplinkPort?: string;
  suggestedRole: DeviceRole;
  parsedLocation: Partial<CampusLocation>;
  parseConfidence: ParseConfidence;
  parseReason: string;
  status: "pending" | "approved" | "dismissed";
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface ScaleClusterMember {
  hostname: string;
  ip: string;
  role: DeviceRole;
  buildingCode: BuildingCode;
  floor: CampusFloor;
  room: string;
  status: DeviceStatus;
  latencyMs: number | null;
  clients?: number;
}
