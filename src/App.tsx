import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Compass, FlaskConical, RefreshCw } from "lucide-react";
import { OnboardingWizard } from "./components/onboarding/OnboardingWizard";
import { WorkspaceEmptyState } from "./components/onboarding/WorkspaceEmptyState";
import type { AuthSecurityStatus } from "./components/SecuritySettingsSection";
import { Shell } from "./components/Shell";
import { useSimulatedLiveStream } from "./hooks/useSimulatedLiveStream";
import { apiFetch, authClient, recordClientAuditEvent } from "./lib/auth-client";
import type {
  ApproveDiscoveryOverride,
  CollectorConnectionInfo,
  OnboardingStatusResponse,
  SimulationState,
} from "./services/dataTypes";
import {
  buildEmptyLiveOverview,
  fetchLiveAuditLogs,
  fetchLiveConnectionInfo,
  fetchLiveManagedDevices,
  fetchLiveOnboardingStatus,
  getDefaultNotificationSettings,
  getEmptyAiGatewayConfig,
  getIdleSimulationState,
  mapAuditLogsToCampusLogs,
} from "./services/liveDataAdapter";
import {
  loadDemoDataService,
  setSandboxModeActive,
} from "./services/runtimeDataProvider";
import type {
  AiGatewayTarget,
  AiIncident,
  BuildingCode,
  CampusFloor,
  CampusLogEntry,
  DeviceRole,
  DeviceStatus,
  DiscoveryCandidate,
  DriftFinding,
  NavTab,
  NotificationSettings,
  OverviewSummary,
  SearchHit,
  SwitchConfigSnapshot,
  SwitchDevice,
} from "./types/nodeus";
import { AuthView } from "./views/AuthView";
import { CampusMapView } from "./views/CampusMapView";
import { ConfigBackupsView } from "./views/ConfigBackupsView";
import { DevicesView } from "./views/DevicesView";
import { DiscoveryView } from "./views/DiscoveryView";
import { DriftView } from "./views/DriftView";
import { LogsView } from "./views/LogsView";
import { OverviewView } from "./views/OverviewView";
import { PlaceholderView } from "./views/PlaceholderViews";
import { ReportsSettingsView } from "./views/ReportsSettingsView";
import { TopologyView } from "./views/TopologyView";

type AuthGateState =
  | { mode: "checking" }
  | { mode: "offline-dev" }
  | { mode: "dev-preview"; status: AuthSecurityStatus }
  | { mode: "unavailable-prod" }
  | { mode: "bootstrap" }
  | { mode: "unauthenticated" }
  | { mode: "authenticated"; status: AuthSecurityStatus };

type DemoService = Awaited<ReturnType<typeof loadDemoDataService>>;

export function App() {
  const [authGate, setAuthGate] = useState<AuthGateState>({ mode: "checking" });
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [isSandbox, setIsSandbox] = useState(false);
  const [demoServiceRef, setDemoServiceRef] = useState<DemoService | null>(null);
  const [onboardingStatus, setOnboardingStatus] = useState<OnboardingStatusResponse | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [devices, setDevices] = useState<SwitchDevice[]>([]);
  const [incidents, setIncidents] = useState<AiIncident[]>([]);
  const [configSnapshots, setConfigSnapshots] = useState<SwitchConfigSnapshot[]>([]);
  const [driftFindings, setDriftFindings] = useState<DriftFinding[]>([]);
  const [campusLogs, setCampusLogs] = useState<CampusLogEntry[]>([]);
  const [discoveryCandidates, setDiscoveryCandidates] = useState<DiscoveryCandidate[]>([]);
  const [connectionInfo, setConnectionInfo] = useState<CollectorConnectionInfo | null>(null);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(() =>
    getDefaultNotificationSettings(),
  );
  const [simulationState, setSimulationState] = useState<SimulationState>(() =>
    getIdleSimulationState(),
  );
  const [secondsToNextPoll, setSecondsToNextPoll] = useState(30);

  const isDemoActive = isSandbox || onboardingStatus?.dataMode === "demo";

  // Simulated jitter applies ONLY inside explicit Sandbox/demo mode — never on live data
  const simulated = useSimulatedLiveStream(
    isDemoActive ? overview : null,
    isDemoActive ? devices : [],
  );
  const displayOverview = isDemoActive ? simulated.overview : overview;
  const displayDevices = isDemoActive ? simulated.devices : devices;

  // Navigation context passed from Overview / Global Search
  const [selectedBuildingCode, setSelectedBuildingCode] = useState<BuildingCode | null>(null);
  const [selectedFloor, setSelectedFloor] = useState<CampusFloor | null>(null);
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<DeviceStatus | "all">("all");
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<DeviceRole | "all">("all");
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);

  const loadDemoWorkspace = useCallback(async () => {
    setSandboxModeActive(true);
    const demo = await loadDemoDataService();
    setDemoServiceRef(demo);
    const [ov, devs, incs, snaps, drifts, logs, candidates, conn] = await Promise.all([
      demo.getOverview(),
      demo.getDevices(),
      demo.getIncidents(),
      demo.getConfigSnapshots(),
      demo.getDriftFindings(),
      demo.getCampusLogs(),
      demo.getDiscoveryCandidates(),
      demo.getConnectionInfo(),
    ]);
    setOverview(ov);
    setDevices(devs);
    setIncidents(incs);
    setConfigSnapshots(snaps);
    setDriftFindings(drifts);
    setCampusLogs(logs);
    setDiscoveryCandidates(candidates);
    setConnectionInfo(conn);
    setNotificationSettings(demo.getNotificationSettings());
    setSimulationState(demo.getSimulationState());
    setSecondsToNextPoll(ov.pollIntervalSeconds);
  }, []);

  const loadLiveWorkspace = useCallback(async () => {
    setSandboxModeActive(false);
    setDemoServiceRef(null);
    setLiveError(null);

    const canCallBackend =
      authGate.mode === "authenticated" || authGate.mode === "dev-preview";

    if (!canCallBackend) {
      // Offline dev preview without backend: honest empty live state (zero fake switches!)
      setOnboardingStatus(null);
      setDevices([]);
      setIncidents([]);
      setConfigSnapshots([]);
      setDriftFindings([]);
      setCampusLogs([]);
      setDiscoveryCandidates([]);
      setConnectionInfo({
        mode: "live",
        collectorReady: false,
        seedCidrs: [],
        seedRouters: [],
        sshUser: "nodeus_ro",
        sshPort: 22,
        sshKeyConfigured: false,
        snmpConfigured: false,
        aiGatewayConfigured: false,
      });
      setOverview(buildEmptyLiveOverview([], 0, getEmptyAiGatewayConfig()));
      setNotificationSettings(getDefaultNotificationSettings());
      setSimulationState(getIdleSimulationState());
      return;
    }

    try {
      const [status, liveDevices, auditEvents, conn] = await Promise.all([
        fetchLiveOnboardingStatus(apiFetch),
        fetchLiveManagedDevices(apiFetch),
        fetchLiveAuditLogs(apiFetch),
        fetchLiveConnectionInfo(apiFetch).catch(() => null),
      ]);

      setOnboardingStatus(status);

      if (status.dataMode === "demo") {
        // Explicit server-side NODEUS_DATA_MODE=demo
        await loadDemoWorkspace();
        return;
      }

      setDevices(liveDevices);
      setIncidents([]);
      setConfigSnapshots([]);
      setDriftFindings([]);
      setDiscoveryCandidates([]);
      setCampusLogs(mapAuditLogsToCampusLogs(auditEvents));
      setConnectionInfo(
        conn ?? {
          mode: "live",
          collectorReady: false,
          seedCidrs: status.profile.declaredCidrs,
          seedRouters: status.profile.seedIps,
          sshUser: "nodeus_ro",
          sshPort: 22,
          sshKeyConfigured: status.credentials.sshConfigured,
          snmpConfigured: status.credentials.snmpv3Configured,
          aiGatewayConfigured: status.profile.aiDefaultMode !== "disabled",
        },
      );
      setOverview(
        buildEmptyLiveOverview(
          liveDevices,
          status.pendingCandidateCount,
          getEmptyAiGatewayConfig(),
        ),
      );
      setNotificationSettings(getDefaultNotificationSettings());
      setSimulationState(getIdleSimulationState());
      setSecondsToNextPoll(30);
    } catch (err) {
      // Honest failure rule: show error + empty state, NEVER fall back to mock switches!
      const msg =
        err instanceof Error ? err.message : "Could not load live workspace data from backend.";
      setLiveError(msg);
      setDevices([]);
      setIncidents([]);
      setConfigSnapshots([]);
      setDriftFindings([]);
      setCampusLogs([]);
      setDiscoveryCandidates([]);
      setOverview(buildEmptyLiveOverview([], 0, getEmptyAiGatewayConfig()));
    }
  }, [authGate.mode, loadDemoWorkspace]);

  const loadWorkspace = useCallback(async () => {
    if (isSandbox) {
      await loadDemoWorkspace();
    } else {
      await loadLiveWorkspace();
    }
  }, [isSandbox, loadDemoWorkspace, loadLiveWorkspace]);

  const handleEnterSandbox = useCallback(async () => {
    setIsSandbox(true);
    setLiveError(null);
    await loadDemoWorkspace();
  }, [loadDemoWorkspace]);

  const handleExitSandbox = useCallback(async () => {
    setIsSandbox(false);
    setSandboxModeActive(false);
    setActiveTab("discovery");
    await loadLiveWorkspace();
  }, [loadLiveWorkspace]);

  const refreshState = useCallback(async () => {
    if (isDemoActive && demoServiceRef) {
      const [ov, devs, incs, snaps, drifts, logs, candidates] = await Promise.all([
        demoServiceRef.getOverview(),
        demoServiceRef.getDevices(),
        demoServiceRef.getIncidents(),
        demoServiceRef.getConfigSnapshots(),
        demoServiceRef.getDriftFindings(),
        demoServiceRef.getCampusLogs(),
        demoServiceRef.getDiscoveryCandidates(),
      ]);
      setOverview(ov);
      setDevices(devs);
      setIncidents(incs);
      setConfigSnapshots(snaps);
      setDriftFindings(drifts);
      setCampusLogs(logs);
      setDiscoveryCandidates(candidates);
      setSimulationState(demoServiceRef.getSimulationState());
      return;
    }
    await loadLiveWorkspace();
  }, [isDemoActive, demoServiceRef, loadLiveWorkspace]);

  const refreshOnboardingStatus = useCallback(async () => {
    if (isSandbox) return;
    try {
      const next = await fetchLiveOnboardingStatus(apiFetch);
      setOnboardingStatus(next);
    } catch {
      // Non-fatal
    }
  }, [isSandbox]);

  const handleManualPoll = useCallback(async () => {
    if (isDemoActive && demoServiceRef) {
      const ov = await demoServiceRef.triggerIcmpPoll();
      const [devs, incs, logs] = await Promise.all([
        demoServiceRef.getDevices(),
        demoServiceRef.getIncidents(),
        demoServiceRef.getCampusLogs(),
      ]);
      setOverview(ov);
      setDevices(devs);
      setIncidents(incs);
      setCampusLogs(logs);
      setSecondsToNextPoll(ov.pollIntervalSeconds);
      return;
    }
    await loadLiveWorkspace();
  }, [isDemoActive, demoServiceRef, loadLiveWorkspace]);

  const handleToggleGlobalSnmp = useCallback(
    async (enabled: boolean) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.setGlobalSnmpEnabled(enabled);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleToggleDeviceSnmp = useCallback(
    async (deviceId: string, enabled: boolean) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.setDeviceSnmpEnabled(deviceId, enabled);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleRunDiagnostic = useCallback(
    async (deviceId: string) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.runManualDiagnostic(deviceId);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleSetAiGatewayTarget = useCallback(
    async (target: AiGatewayTarget, endpointUrl?: string) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.setAiGatewayTarget(target, endpointUrl);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleSetPushAlertsEnabled = useCallback(
    async (enabled: boolean) => {
      if (isSandbox || !demoServiceRef) return;
      const updated = await demoServiceRef.setPushAlertsEnabled(enabled);
      setNotificationSettings(updated);
    },
    [isSandbox, demoServiceRef],
  );

  const handleSimulateCoreDrop = useCallback(async () => {
    if (!demoServiceRef) return;
    await demoServiceRef.simulateCoreDrop();
    await refreshState();
  }, [demoServiceRef, refreshState]);

  const handleAdvanceSimulationToHard = useCallback(async () => {
    if (!demoServiceRef) return;
    await demoServiceRef.advanceSimulationToHard();
    await refreshState();
  }, [demoServiceRef, refreshState]);

  const handleResetSimulation = useCallback(async () => {
    if (!demoServiceRef) return;
    await demoServiceRef.resetSimulation();
    await refreshState();
  }, [demoServiceRef, refreshState]);

  const handleAcknowledgeDevice = useCallback(
    async (deviceId: string, owner: string, note: string) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.acknowledgeDevice(deviceId, owner, note);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleClearDeviceAck = useCallback(
    async (deviceId: string) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.clearDeviceAcknowledgement(deviceId);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleAcknowledgeIncident = useCallback(
    async (incidentId: string, owner: string, note: string) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.acknowledgeIncident(incidentId, owner, note);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleClearIncidentAck = useCallback(
    async (incidentId: string) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.clearIncidentAcknowledgement(incidentId);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleToggleDeviceMaintenance = useCallback(
    async (
      deviceId: string,
      enabled: boolean,
      durationLabel?: string,
      reason?: string,
    ) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.setDeviceMaintenance(deviceId, enabled, durationLabel, reason);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleApproveDiscovery = useCallback(
    async (id: string, override?: ApproveDiscoveryOverride) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.approveDiscoveryCandidate(id, override);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleDismissDiscovery = useCallback(
    async (id: string) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.dismissDiscoveryCandidate(id);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleRestoreDiscovery = useCallback(
    async (id: string) => {
      if (isSandbox || !demoServiceRef) return;
      await demoServiceRef.restoreDiscoveryCandidate(id);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  const handleRunNetworkScan = useCallback(
    async (subnets: string[]) => {
      if (!demoServiceRef) {
        throw new Error("Live transport not attached.");
      }
      const result = await demoServiceRef.runNetworkScan(subnets);
      await refreshState();
      return result;
    },
    [demoServiceRef, refreshState],
  );

  const checkAuthState = useCallback(async () => {
    try {
      const setupRes = await apiFetch("/api/setup/status");
      if (!setupRes.ok) {
        if (import.meta.env.DEV) {
          setAuthGate({ mode: "offline-dev" });
        } else {
          setAuthGate({ mode: "unavailable-prod" });
        }
        return;
      }

      const setupData = (await setupRes.json()) as { needsBootstrap?: boolean };
      if (setupData.needsBootstrap) {
        setAuthGate({ mode: "bootstrap" });
        return;
      }

      const statusRes = await apiFetch("/api/security/status");
      if (statusRes.status === 401) {
        setAuthGate({ mode: "unauthenticated" });
        return;
      }
      if (!statusRes.ok) {
        if (import.meta.env.DEV) {
          setAuthGate({ mode: "offline-dev" });
        } else {
          setAuthGate({ mode: "unavailable-prod" });
        }
        return;
      }

      const status = (await statusRes.json()) as AuthSecurityStatus;
      setAuthGate({ mode: "authenticated", status });
    } catch {
      if (import.meta.env.DEV) {
        setAuthGate({ mode: "offline-dev" });
      } else {
        setAuthGate({ mode: "unavailable-prod" });
      }
    }
  }, []);

  const handleDevPreviewLogin = useCallback(() => {
    if (!import.meta.env.DEV) return;
    setAuthGate({
      mode: "dev-preview",
      status: {
        user: {
          id: "dev-preview-admin",
          name: "Admin (Dev Preview)",
          email: "admin",
        },
        role: "admin",
        twoFactorEnabled: false,
        passkeyCount: 0,
        mfaRequired: false,
        mfaEnrolled: true,
      },
    });
  }, []);

  const handleSignOut = useCallback(async () => {
    setSandboxModeActive(false);
    setIsSandbox(false);
    if (authGate.mode === "dev-preview") {
      setAuthGate({ mode: "unauthenticated" });
      return;
    }
    await recordClientAuditEvent("sign_out");
    await authClient.signOut();
    setAuthGate({ mode: "unauthenticated" });
  }, [authGate.mode]);

  useEffect(() => {
    void checkAuthState();
  }, [checkAuthState]);

  const canRenderApp =
    authGate.mode === "authenticated" ||
    authGate.mode === "offline-dev" ||
    authGate.mode === "dev-preview";

  useEffect(() => {
    if (!canRenderApp) return;
    void loadWorkspace();
  }, [canRenderApp, loadWorkspace]);

  // Automatic Soft 2/3 -> Hard Down escalation during Core Drop simulation (demo only)
  useEffect(() => {
    if (!isDemoActive || !simulationState.active || simulationState.stage !== "soft") return;
    const timer = window.setTimeout(() => {
      void handleAdvanceSimulationToHard();
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [isDemoActive, simulationState.active, simulationState.stage, handleAdvanceSimulationToHard]);

  useEffect(() => {
    if (!canRenderApp || !isDemoActive) return;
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
  }, [canRenderApp, isDemoActive, handleManualPoll]);

  const clearContext = () => {
    setSelectedBuildingCode(null);
    setSelectedFloor(null);
    setSelectedStatusFilter("all");
    setSelectedRoleFilter("all");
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

  const handleOpenTopologyBuilding = (buildingCode: BuildingCode) => {
    clearContext();
    setSelectedBuildingCode(buildingCode);
    setActiveTab("topology");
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
    } else if (hit.kind === "discovery") {
      setActiveTab("discovery");
      return;
    }
    setActiveTab(hit.targetTab);
  };

  if (authGate.mode === "checking") {
    return (
      <div className="min-h-screen bg-[#fafafa] text-[#0e0e10] flex items-center justify-center p-6">
        <div className="rounded-lg border border-[#e8e8ec] bg-white px-5 py-4 text-xs font-mono flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-[#fcbd1c] nodeus-status-degraded" aria-hidden="true" />
          Checking session...
        </div>
      </div>
    );
  }

  if (authGate.mode === "unavailable-prod") {
    return (
      <div className="min-h-screen bg-[#fafafa] text-[#0e0e10] flex items-center justify-center p-6">
        <div className="max-w-md rounded-lg border border-[#e8e8ec] bg-white p-6 space-y-2 text-center">
          <h1 className="text-base font-semibold text-[#0e0e10]">Authentication Unavailable</h1>
          <p className="text-xs text-[#52525b] leading-relaxed">
            Nodeus cannot verify your session because the authentication service is unreachable.
            Please verify the backend server is running and reload this page.
          </p>
        </div>
      </div>
    );
  }

  if (authGate.mode === "bootstrap" || authGate.mode === "unauthenticated") {
    return (
      <AuthView
        needsBootstrap={authGate.mode === "bootstrap"}
        onAuthenticated={checkAuthState}
        onDevPreviewLogin={import.meta.env.DEV ? handleDevPreviewLogin : undefined}
      />
    );
  }

  if (!displayOverview) {
    return (
      <div className="min-h-screen bg-[#fafafa] text-[#0e0e10] flex items-center justify-center p-6">
        <div className="rounded-lg border border-[#e8e8ec] bg-white px-5 py-4 text-xs font-mono flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-[#fcbd1c] nodeus-status-degraded" aria-hidden="true" />
          Loading workspace...
        </div>
      </div>
    );
  }

  const securityStatus =
    authGate.mode === "authenticated"
      ? authGate.status
      : authGate.mode === "dev-preview"
        ? authGate.status
        : null;
  const isDevPreview = authGate.mode === "dev-preview";
  const isAdmin =
    isDevPreview ||
    authGate.mode === "offline-dev" ||
    securityStatus?.role === "admin";
  const isLiveBlank = !isDemoActive && displayDevices.length === 0;
  const allowSunwayMap =
    isSandbox ||
    onboardingStatus?.dataMode === "demo" ||
    onboardingStatus?.mapPack === "sunway_campus";

  return (
    <Shell
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      activeAlertsCount={displayOverview.activeAlertsCount}
      pendingDiscoveryCount={displayOverview.pendingDiscoveryCount}
      driftCount={driftFindings.length}
      isMockMode={isDemoActive}
      pollIntervalSeconds={displayOverview.pollIntervalSeconds}
      secondsToNextPoll={secondsToNextPoll}
      sshRoutineIntervalLabel={displayOverview.sshRoutineIntervalLabel}
      globalSnmpEnabled={displayOverview.globalSnmpEnabled}
      snmpEnabledDeviceCount={displayOverview.snmpEnabledDeviceCount}
      totalDevices={displayOverview.totalDevices}
      aiGateway={displayOverview.aiGateway}
      onManualPoll={() => void handleManualPoll()}
      onSelectSearchHit={handleSelectSearchHit}
      authUser={securityStatus?.user ?? null}
      authRole={securityStatus?.role ?? null}
      mfaRequired={securityStatus?.mfaRequired ?? false}
      mfaEnrolled={securityStatus?.mfaEnrolled ?? false}
      onSignOut={securityStatus ? () => void handleSignOut() : undefined}
      authOfflineBanner={authGate.mode === "offline-dev"}
      siteName={onboardingStatus?.profile.siteName ?? "Primary Site"}
      isSandbox={isSandbox}
      onExitSandbox={() => void handleExitSandbox()}
    >
      {liveError && !isSandbox && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Live API unavailable:</strong> {liveError} (No mock fallback data shown.)
            </span>
          </span>
          <button
            type="button"
            onClick={() => void loadLiveWorkspace()}
            className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-900 hover:bg-red-100/50"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {activeTab === "overview" &&
        (isLiveBlank ? (
          <div className="space-y-6">
            <section className="rounded-lg border border-[#e8e8ec] bg-white p-8 space-y-5">
              <div className="max-w-xl space-y-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#71717a]">
                  Live Workspace &middot; Blank Start
                </span>
                <h2 className="text-xl font-semibold tracking-tight text-[#0e0e10]">
                  Welcome to {onboardingStatus?.profile.siteName ?? "Nodeus"}
                </h2>
                <p className="text-xs text-[#52525b] leading-relaxed">
                  Zero devices are registered yet. No sample switches or fake alerts are loaded in
                  live mode. Start the guided onboarding wizard to declare your private subnets,
                  verify one seed host over read-only SSH, and review discovered devices.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab("discovery")}
                  className="inline-flex items-center gap-2 rounded-md bg-[#0e0e10] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#27272a] transition-colors whitespace-nowrap"
                >
                  <Compass className="h-4 w-4" aria-hidden="true" />
                  <span>Launch First Scan</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleEnterSandbox()}
                  className="inline-flex items-center gap-2 rounded-md border border-[#e8e8ec] bg-white px-4 py-2.5 text-xs font-medium text-[#0e0e10] hover:bg-[#fafafa] transition-colors whitespace-nowrap"
                >
                  <FlaskConical className="h-4 w-4 text-[#52525b]" aria-hidden="true" />
                  <span>Explore Sample Sandbox</span>
                </button>
              </div>
            </section>
          </div>
        ) : (
          <OverviewView
            overview={displayOverview}
            devices={displayDevices}
            isLiveStream={isDemoActive ? simulated.isSimulated : true}
            onNavigateTab={handleSelectTab}
            onOpenTopologyBuilding={handleOpenTopologyBuilding}
            onFilterDevicesByStatus={handleFilterDevicesByStatus}
            onSelectBuildingFloor={handleSelectBuildingFloor}
            onSelectDevice={handleSelectDevice}
            onSelectIncident={handleSelectIncident}
            onAcknowledgeIncident={handleAcknowledgeIncident}
            onClearIncidentAck={handleClearIncidentAck}
            onConfigureAi={handleConfigureAi}
          />
        ))}

      {activeTab === "campus-map" && (
        <CampusMapView
          allowSunwayMap={allowSunwayMap}
          isSandbox={isSandbox}
          onOpenTopology={() => setActiveTab("topology")}
        />
      )}

      {activeTab === "devices" &&
        (isLiveBlank ? (
          <WorkspaceEmptyState
            kind="devices"
            onPrimaryAction={() => setActiveTab("discovery")}
            onSecondaryAction={() => void handleEnterSandbox()}
          />
        ) : (
          <DevicesView
            devices={displayDevices}
            selectedBuildingCode={selectedBuildingCode}
            selectedFloor={selectedFloor}
            selectedStatusFilter={selectedStatusFilter}
            selectedRoleFilter={selectedRoleFilter}
            selectedDeviceId={selectedDeviceId}
            onSelectDeviceId={setSelectedDeviceId}
            onClearContext={clearContext}
            onRunDiagnostic={handleRunDiagnostic}
            onToggleDeviceSnmp={handleToggleDeviceSnmp}
            onAcknowledgeDevice={handleAcknowledgeDevice}
            onClearDeviceAck={handleClearDeviceAck}
            onToggleDeviceMaintenance={handleToggleDeviceMaintenance}
          />
        ))}

      {activeTab === "discovery" &&
        (isDemoActive ? (
          <DiscoveryView
            candidates={discoveryCandidates}
            devices={devices}
            connectionInfo={connectionInfo}
            onApprove={handleApproveDiscovery}
            onDismiss={handleDismissDiscovery}
            onRestore={handleRestoreDiscovery}
            onRunNetworkScan={handleRunNetworkScan}
            onNavigateDevices={() => {
              clearContext();
              setActiveTab("devices");
            }}
          />
        ) : (
          <OnboardingWizard
            status={onboardingStatus}
            isSandbox={isSandbox}
            isAdmin={isAdmin}
            onEnterSandbox={() => void handleEnterSandbox()}
            onOpenSettings={() => setActiveTab("reports")}
            onRefreshStatus={refreshOnboardingStatus}
            onManagedChanged={loadLiveWorkspace}
          />
        ))}

      {activeTab === "reports" && (
        <ReportsSettingsView
          devices={devices}
          globalSnmpEnabled={displayOverview.globalSnmpEnabled}
          aiGateway={displayOverview.aiGateway}
          notificationSettings={notificationSettings}
          simulationState={simulationState}
          connectionInfo={connectionInfo}
          onToggleGlobalSnmp={handleToggleGlobalSnmp}
          onToggleDeviceSnmp={handleToggleDeviceSnmp}
          onSelectDevice={handleSelectDevice}
          onSetAiGatewayTarget={handleSetAiGatewayTarget}
          onSetPushAlertsEnabled={handleSetPushAlertsEnabled}
          onSimulateCoreDrop={handleSimulateCoreDrop}
          onAdvanceSimulationToHard={handleAdvanceSimulationToHard}
          onResetSimulation={handleResetSimulation}
          onNavigateDiscovery={() => setActiveTab("discovery")}
          securityStatus={isDevPreview ? null : securityStatus}
          isDevPreview={isDevPreview}
          isSandbox={isSandbox}
          onRefreshSecurityStatus={checkAuthState}
        />
      )}

      {activeTab === "ai-diagnostics" && (
        <PlaceholderView
          incidents={incidents}
          aiGateway={displayOverview.aiGateway}
          selectedIncidentId={selectedIncidentId}
          onBackToOverview={() => setActiveTab("overview")}
          onClearContext={clearContext}
          onConfigureAi={handleConfigureAi}
          onAcknowledgeIncident={handleAcknowledgeIncident}
          onClearIncidentAck={handleClearIncidentAck}
          onSelectDevice={handleSelectDevice}
          canRunAi={
            !isSandbox &&
            !isDevPreview &&
            Boolean(
              securityStatus &&
                (securityStatus.role === "admin" || securityStatus.role === "operator"),
            )
          }
          isOfflineOrPreview={isSandbox || isDevPreview || !securityStatus}
        />
      )}

      {activeTab === "topology" &&
        (isLiveBlank ? (
          <WorkspaceEmptyState
            kind="topology"
            onPrimaryAction={() => setActiveTab("discovery")}
            onSecondaryAction={() => void handleEnterSandbox()}
          />
        ) : (
          <TopologyView
            devices={displayDevices}
            aiGateway={displayOverview.aiGateway}
            simulationActive={simulationState.active}
            focusedBuildingCode={selectedBuildingCode}
            onSelectDevice={handleSelectDevice}
          />
        ))}

      {activeTab === "drift" &&
        (isLiveBlank ? (
          <WorkspaceEmptyState
            kind="drift"
            onPrimaryAction={() => setActiveTab("discovery")}
            onSecondaryAction={() => void handleEnterSandbox()}
          />
        ) : (
          <DriftView findings={driftFindings} onSelectDevice={handleSelectDevice} />
        ))}

      {activeTab === "config-backups" &&
        (isLiveBlank ? (
          <WorkspaceEmptyState
            kind="config-backups"
            onPrimaryAction={() => setActiveTab("discovery")}
            onSecondaryAction={() => void handleEnterSandbox()}
          />
        ) : (
          <ConfigBackupsView snapshots={configSnapshots} onSelectDevice={handleSelectDevice} />
        ))}

      {activeTab === "logs" && (
        <LogsView logs={campusLogs} onSelectDevice={handleSelectDevice} />
      )}
    </Shell>
  );
}
export default App;
