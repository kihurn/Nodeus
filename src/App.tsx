import { useCallback, useEffect, useState } from "react";
import { Shell } from "./components/Shell";
import { dataService, type SimulationState } from "./services/dataService";
import type {
  AiGatewayTarget,
  AiIncident,
  BuildingCode,
  CampusFloor,
  CampusLogEntry,
  DeviceStatus,
  DriftFinding,
  NavTab,
  NotificationSettings,
  OverviewSummary,
  SearchHit,
  SwitchConfigSnapshot,
  SwitchDevice,
} from "./types/nodeus";
import { CampusMapView } from "./views/CampusMapView";
import { ConfigBackupsView } from "./views/ConfigBackupsView";
import { DevicesView } from "./views/DevicesView";
import { DriftView } from "./views/DriftView";
import { LogsView } from "./views/LogsView";
import { OverviewView } from "./views/OverviewView";
import { PlaceholderView } from "./views/PlaceholderViews";
import { ReportsSettingsView } from "./views/ReportsSettingsView";
import { TopologyView } from "./views/TopologyView";

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [devices, setDevices] = useState<SwitchDevice[]>([]);
  const [incidents, setIncidents] = useState<AiIncident[]>([]);
  const [configSnapshots, setConfigSnapshots] = useState<SwitchConfigSnapshot[]>([]);
  const [driftFindings, setDriftFindings] = useState<DriftFinding[]>([]);
  const [campusLogs, setCampusLogs] = useState<CampusLogEntry[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(() =>
    dataService.getNotificationSettings(),
  );
  const [simulationState, setSimulationState] = useState<SimulationState>(() =>
    dataService.getSimulationState(),
  );
  const [secondsToNextPoll, setSecondsToNextPoll] = useState(30);

  // Navigation context passed from Overview / Global Search
  const [selectedBuildingCode, setSelectedBuildingCode] = useState<BuildingCode | null>(null);
  const [selectedFloor, setSelectedFloor] = useState<CampusFloor | null>(null);
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<DeviceStatus | "all">("all");
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [ov, devs, incs, snaps, drifts, logs] = await Promise.all([
      dataService.getOverview(),
      dataService.getDevices(),
      dataService.getIncidents(),
      dataService.getConfigSnapshots(),
      dataService.getDriftFindings(),
      dataService.getCampusLogs(),
    ]);
    setOverview(ov);
    setDevices(devs);
    setIncidents(incs);
    setConfigSnapshots(snaps);
    setDriftFindings(drifts);
    setCampusLogs(logs);
    setNotificationSettings(dataService.getNotificationSettings());
    setSimulationState(dataService.getSimulationState());
    setSecondsToNextPoll(ov.pollIntervalSeconds);
  }, []);

  const refreshState = useCallback(async () => {
    const [ov, devs, incs, snaps, drifts, logs] = await Promise.all([
      dataService.getOverview(),
      dataService.getDevices(),
      dataService.getIncidents(),
      dataService.getConfigSnapshots(),
      dataService.getDriftFindings(),
      dataService.getCampusLogs(),
    ]);
    setOverview(ov);
    setDevices(devs);
    setIncidents(incs);
    setConfigSnapshots(snaps);
    setDriftFindings(drifts);
    setCampusLogs(logs);
    setSimulationState(dataService.getSimulationState());
  }, []);

  const handleManualPoll = useCallback(async () => {
    const ov = await dataService.triggerIcmpPoll();
    const [devs, incs, logs] = await Promise.all([
      dataService.getDevices(),
      dataService.getIncidents(),
      dataService.getCampusLogs(),
    ]);
    setOverview(ov);
    setDevices(devs);
    setIncidents(incs);
    setCampusLogs(logs);
    setSecondsToNextPoll(ov.pollIntervalSeconds);
  }, []);

  const handleToggleGlobalSnmp = useCallback(
    async (enabled: boolean) => {
      await dataService.setGlobalSnmpEnabled(enabled);
      await refreshState();
    },
    [refreshState],
  );

  const handleToggleDeviceSnmp = useCallback(
    async (deviceId: string, enabled: boolean) => {
      await dataService.setDeviceSnmpEnabled(deviceId, enabled);
      await refreshState();
    },
    [refreshState],
  );

  const handleRunDiagnostic = useCallback(
    async (deviceId: string) => {
      await dataService.runManualDiagnostic(deviceId);
      await refreshState();
    },
    [refreshState],
  );

  const handleSetAiGatewayTarget = useCallback(
    async (target: AiGatewayTarget, endpointUrl?: string) => {
      await dataService.setAiGatewayTarget(target, endpointUrl);
      await refreshState();
    },
    [refreshState],
  );

  const handleSetPushAlertsEnabled = useCallback(async (enabled: boolean) => {
    const updated = await dataService.setPushAlertsEnabled(enabled);
    setNotificationSettings(updated);
  }, []);

  const handleSimulateCoreDrop = useCallback(async () => {
    await dataService.simulateCoreDrop();
    await refreshState();
  }, [refreshState]);

  const handleAdvanceSimulationToHard = useCallback(async () => {
    await dataService.advanceSimulationToHard();
    await refreshState();
  }, [refreshState]);

  const handleResetSimulation = useCallback(async () => {
    await dataService.resetSimulation();
    await refreshState();
  }, [refreshState]);

  const handleAcknowledgeDevice = useCallback(
    async (deviceId: string, owner: string, note: string) => {
      await dataService.acknowledgeDevice(deviceId, owner, note);
      await refreshState();
    },
    [refreshState],
  );

  const handleClearDeviceAck = useCallback(
    async (deviceId: string) => {
      await dataService.clearDeviceAcknowledgement(deviceId);
      await refreshState();
    },
    [refreshState],
  );

  const handleAcknowledgeIncident = useCallback(
    async (incidentId: string, owner: string, note: string) => {
      await dataService.acknowledgeIncident(incidentId, owner, note);
      await refreshState();
    },
    [refreshState],
  );

  const handleClearIncidentAck = useCallback(
    async (incidentId: string) => {
      await dataService.clearIncidentAcknowledgement(incidentId);
      await refreshState();
    },
    [refreshState],
  );

  const handleToggleDeviceMaintenance = useCallback(
    async (
      deviceId: string,
      enabled: boolean,
      durationLabel?: string,
      reason?: string,
    ) => {
      await dataService.setDeviceMaintenance(deviceId, enabled, durationLabel, reason);
      await refreshState();
    },
    [refreshState],
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Automatic Soft 2/3 -> Hard Down escalation during live Core Drop simulation
  useEffect(() => {
    if (!simulationState.active || simulationState.stage !== "soft") return;
    const timer = window.setTimeout(() => {
      void handleAdvanceSimulationToHard();
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [simulationState.active, simulationState.stage, handleAdvanceSimulationToHard]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSecondsToNextPoll((prev) => {
        if (prev <= 1) {
          void handleManualPoll();
          return 30;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [handleManualPoll]);

  const clearContext = () => {
    setSelectedBuildingCode(null);
    setSelectedFloor(null);
    setSelectedStatusFilter("all");
    setSelectedDeviceId(null);
    setSelectedIncidentId(null);
  };

  const handleSelectTab = (tab: NavTab) => {
    setActiveTab(tab);
  };

  const handleFilterDevicesByStatus = (status: DeviceStatus | "all") => {
    clearContext();
    setSelectedStatusFilter(status);
    setActiveTab("devices");
  };

  const handleSelectBuildingFloor = (buildingCode: BuildingCode, floor?: CampusFloor) => {
    clearContext();
    setSelectedBuildingCode(buildingCode);
    setSelectedFloor(floor ?? null);
    setActiveTab("campus-map");
  };

  const handleSelectDevice = (deviceId: string) => {
    clearContext();
    setSelectedDeviceId(deviceId);
    setActiveTab("devices");
  };

  const handleSelectIncident = (incidentId: string) => {
    clearContext();
    setSelectedIncidentId(incidentId);
    setActiveTab("ai-diagnostics");
  };

  const handleConfigureAi = () => {
    setActiveTab("reports");
  };

  const handleSelectSearchHit = (hit: SearchHit) => {
    clearContext();
    if (hit.kind === "device") {
      setSelectedDeviceId(hit.id);
    } else if (hit.kind === "incident") {
      setSelectedIncidentId(hit.id);
    } else if (hit.kind === "building") {
      setSelectedBuildingCode(hit.id as BuildingCode);
    }
    setActiveTab(hit.targetTab);
  };

  if (!overview) {
    return (
      <div className="min-h-screen bg-light-grid text-slate-700 flex items-center justify-center p-6">
        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 text-xs font-mono shadow-xs">
          Loading Nodeus Phase 1 telemetry...
        </div>
      </div>
    );
  }

  return (
    <Shell
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      activeAlertsCount={overview.activeAlertsCount}
      driftCount={driftFindings.length}
      collectors={overview.collectors}
      isMockMode={dataService.isMockMode}
      pollIntervalSeconds={overview.pollIntervalSeconds}
      secondsToNextPoll={secondsToNextPoll}
      sshRoutineIntervalLabel={overview.sshRoutineIntervalLabel}
      globalSnmpEnabled={overview.globalSnmpEnabled}
      snmpEnabledDeviceCount={overview.snmpEnabledDeviceCount}
      totalDevices={overview.totalDevices}
      aiGateway={overview.aiGateway}
      onManualPoll={() => void handleManualPoll()}
      onSelectSearchHit={handleSelectSearchHit}
    >
      {activeTab === "overview" && (
        <OverviewView
          overview={overview}
          onNavigateTab={handleSelectTab}
          onFilterDevicesByStatus={handleFilterDevicesByStatus}
          onSelectBuildingFloor={handleSelectBuildingFloor}
          onSelectDevice={handleSelectDevice}
          onSelectIncident={handleSelectIncident}
          onAcknowledgeIncident={handleAcknowledgeIncident}
          onClearIncidentAck={handleClearIncidentAck}
          onConfigureAi={handleConfigureAi}
        />
      )}

      {activeTab === "campus-map" && <CampusMapView />}

      {activeTab === "devices" && (
        <DevicesView
          devices={devices}
          selectedBuildingCode={selectedBuildingCode}
          selectedFloor={selectedFloor}
          selectedStatusFilter={selectedStatusFilter}
          selectedDeviceId={selectedDeviceId}
          onSelectDeviceId={setSelectedDeviceId}
          onClearContext={clearContext}
          onRunDiagnostic={handleRunDiagnostic}
          onToggleDeviceSnmp={handleToggleDeviceSnmp}
          onAcknowledgeDevice={handleAcknowledgeDevice}
          onClearDeviceAck={handleClearDeviceAck}
          onToggleDeviceMaintenance={handleToggleDeviceMaintenance}
        />
      )}

      {activeTab === "reports" && (
        <ReportsSettingsView
          devices={devices}
          globalSnmpEnabled={overview.globalSnmpEnabled}
          aiGateway={overview.aiGateway}
          notificationSettings={notificationSettings}
          simulationState={simulationState}
          onToggleGlobalSnmp={handleToggleGlobalSnmp}
          onToggleDeviceSnmp={handleToggleDeviceSnmp}
          onSelectDevice={handleSelectDevice}
          onSetAiGatewayTarget={handleSetAiGatewayTarget}
          onSetPushAlertsEnabled={handleSetPushAlertsEnabled}
          onSimulateCoreDrop={handleSimulateCoreDrop}
          onAdvanceSimulationToHard={handleAdvanceSimulationToHard}
          onResetSimulation={handleResetSimulation}
        />
      )}

      {activeTab === "ai-diagnostics" && (
        <PlaceholderView
          incidents={incidents}
          aiGateway={overview.aiGateway}
          selectedIncidentId={selectedIncidentId}
          onBackToOverview={() => setActiveTab("overview")}
          onClearContext={clearContext}
          onConfigureAi={handleConfigureAi}
          onAcknowledgeIncident={handleAcknowledgeIncident}
          onClearIncidentAck={handleClearIncidentAck}
          onSelectDevice={handleSelectDevice}
        />
      )}

      {activeTab === "topology" && (
        <TopologyView
          devices={devices}
          aiGateway={overview.aiGateway}
          simulationActive={simulationState.active}
          onSelectDevice={handleSelectDevice}
        />
      )}

      {activeTab === "drift" && (
        <DriftView
          findings={driftFindings}
          onSelectDevice={handleSelectDevice}
        />
      )}

      {activeTab === "config-backups" && (
        <ConfigBackupsView
          snapshots={configSnapshots}
          onSelectDevice={handleSelectDevice}
        />
      )}

      {activeTab === "logs" && (
        <LogsView
          logs={campusLogs}
          onSelectDevice={handleSelectDevice}
        />
      )}
    </Shell>
  );
}
export default App;
