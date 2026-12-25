import { lazy, startTransition, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { WorkspaceEmptyState } from "./components/onboarding/WorkspaceEmptyState";
import type { AuthSecurityStatus } from "./components/SecuritySettingsSection";
import { GuidedTour } from "./components/GuidedTour";
import { Shell } from "./components/Shell";
import { useSimulatedLiveStream } from "./hooks/useSimulatedLiveStream";
import { apiFetch, authClient } from "./lib/auth-client";
import { leaveGuard } from "./lib/console-link";
import { AppContext } from "./components/AppContext";
import { tourSteps } from "./lib/tour";
import type {
  CollectorConnectionInfo,
  OnboardingStatusResponse,
  SimulationState,
} from "./services/dataTypes";
import {
  buildLiveIncidents,
  buildLiveOverview,
  fetchLiveDevices,
  fetchLiveLogs,
  fetchLiveOnboardingStatus,
  getDefaultNotificationSettings,
  getIdleSimulationState,
  toStateChanges,
  toSwitchDevice,
  type SwitchGroup,
} from "./services/liveDataAdapter";
import type { GroupActions } from "./components/SwitchGroups";
import {
  loadDemoDataService,
  setLiveDevices,
  setSandboxModeActive,
} from "./services/runtimeDataProvider";
import type {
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
import { DriftView } from "./views/DriftView";
import { LiveConfigsView } from "./views/LiveConfigsView";
import { LiveRecordsView } from "./views/LiveRecordsView";
import { LogsView } from "./views/LogsView";
import { OverviewView } from "./views/OverviewView";
import { PlaceholderView } from "./views/PlaceholderViews";

// Not part of the first download
const SCREENS = {
  OnboardingWizard: () => import("./components/onboarding/OnboardingWizard"),
  DiscoveryView: () => import("./views/DiscoveryView"),
  ReportsSettingsView: () => import("./views/ReportsSettingsView"),
  AddSwitchView: () => import("./views/AddSwitchView"),
  AddressesView: () => import("./views/AddressesView"),
  ChangesView: () => import("./views/ChangesView"),
  TopologyView: () => import("./views/TopologyView"),
};
const OnboardingWizard = lazy(() => SCREENS.OnboardingWizard().then((m) => ({ default: m.OnboardingWizard })));
const DiscoveryView = lazy(() => SCREENS.DiscoveryView().then((m) => ({ default: m.DiscoveryView })));
const ReportsSettingsView = lazy(() => SCREENS.ReportsSettingsView().then((m) => ({ default: m.ReportsSettingsView })));
const AddSwitchView = lazy(() => SCREENS.AddSwitchView().then((m) => ({ default: m.AddSwitchView })));
const AddressesView = lazy(() => SCREENS.AddressesView().then((m) => ({ default: m.AddressesView })));
const ChangesView = lazy(() => SCREENS.ChangesView().then((m) => ({ default: m.ChangesView })));
const TopologyView = lazy(() => SCREENS.TopologyView().then((m) => ({ default: m.TopologyView })));

type AuthGateState =
  | { mode: "checking" }
  | { mode: "offline-dev" }
  | { mode: "dev-preview"; status: AuthSecurityStatus }
  | { mode: "unavailable-prod" }
  | { mode: "bootstrap" }
  | { mode: "unauthenticated" }
  | { mode: "authenticated"; status: AuthSecurityStatus };

type DemoService = Awaited<ReturnType<typeof loadDemoDataService>>;

/** Asks before leaving while a switch is being set up. */
function mayLeave(): boolean {
  if (leaveGuard.message && !window.confirm(leaveGuard.message)) return false;
  leaveGuard.message = "";
  return true;
}

export function App() {
  const [authGate, setAuthGate] = useState<AuthGateState>({ mode: "checking" });
  const [activeTab, setTab] = useState<NavTab>("overview");
  // The old page stays until the new one is ready, instead of flashing "Loading..."
  const setActiveTab = useCallback((tab: NavTab) => {
    if (tab !== "add-switch" && !mayLeave()) return;
    startTransition(() => setTab(tab));
  }, []);
  const [tourOpen, setTourOpen] = useState(false);
  const [isSandbox, setIsSandbox] = useState(false);
  const [demoServiceRef, setDemoServiceRef] = useState<DemoService | null>(null);
  const [onboardingStatus, setOnboardingStatus] = useState<OnboardingStatusResponse | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [devices, setDevices] = useState<SwitchDevice[]>([]);
  const [switchGroups, setSwitchGroups] = useState<SwitchGroup[]>([]);
  const [incidents, setIncidents] = useState<AiIncident[]>([]);
  const [configSnapshots, setConfigSnapshots] = useState<SwitchConfigSnapshot[]>([]);
  const [driftFindings, setDriftFindings] = useState<DriftFinding[]>([]);
  const [campusLogs, setCampusLogs] = useState<CampusLogEntry[]>([]);
  /** Chosen on the IP Addresses page */
  const [newSwitchIp, setNewSwitchIp] = useState("");
  const [discoveryCandidates, setDiscoveryCandidates] = useState<DiscoveryCandidate[]>([]);
  const [connectionInfo, setConnectionInfo] = useState<CollectorConnectionInfo | null>(null);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(() =>
    getDefaultNotificationSettings(),
  );
  const [simulationState, setSimulationState] = useState<SimulationState>(() =>
    getIdleSimulationState(),
  );
  const pollSeconds = overview?.pollIntervalSeconds ?? 30;
  /** True once real data is on screen, so a failed refresh keeps it instead of showing an empty network. */
  const hasLiveData = useRef(false);

  const isDemoActive = isSandbox || onboardingStatus?.dataMode === "demo";

  const polling = isDemoActive || Boolean(onboardingStatus?.liveTransportAttached);

  // Simulated jitter applies ONLY inside explicit Sandbox/demo mode — never on live data
  const simulated = useSimulatedLiveStream(
    isDemoActive ? overview : null,
    isDemoActive ? devices : [],
  );
  const displayOverview = isDemoActive ? simulated.overview : overview;
  const displayDevices = isDemoActive ? simulated.devices : devices;

  // Navigation context passed from Overview / Global Search
  const [topologyGroup, setTopologyGroup] = useState<string | null>(null);
  const [selectedBuildingCode, setSelectedBuildingCode] = useState<BuildingCode | null>(null);
  const [selectedFloor, setSelectedFloor] = useState<CampusFloor | null>(null);
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<DeviceStatus | "all">("all");
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<DeviceRole | "all">("all");
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);

  const loadDemoWorkspace = useCallback(async () => {
    hasLiveData.current = false;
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
  }, []);

  const loadLiveWorkspace = useCallback(async () => {
    setSandboxModeActive(false);
    setDemoServiceRef(null);
    const showEmpty = () => {
      setDevices([]);
      setIncidents([]);
      setConfigSnapshots([]);
      setDriftFindings([]);
      setCampusLogs([]);
      setDiscoveryCandidates([]);
      setOverview(buildLiveOverview([]));
    };

    if (authGate.mode !== "authenticated" && authGate.mode !== "dev-preview") {
      // UI preview without a backend: empty live state, no sample switches
      setOnboardingStatus(null);
      setConnectionInfo(null);
      showEmpty();
      return;
    }

    try {
      const [status, live, logs] = await Promise.all([
        fetchLiveOnboardingStatus(apiFetch),
        fetchLiveDevices(apiFetch),
        fetchLiveLogs(apiFetch),
      ]);

      setOnboardingStatus(status);

      if (status.dataMode === "demo") {
        await loadDemoWorkspace();
        return;
      }

      const liveDevices = live.devices.map(toSwitchDevice);
      const since = new Map(live.devices.map((d) => [d.id, d.health?.since ?? ""]));
      const liveIncidents = buildLiveIncidents(liveDevices, since);
      setDevices(liveDevices);
      setLiveDevices(liveDevices);
      setSwitchGroups(live.groups);
      setIncidents(liveIncidents);
      setConfigSnapshots([]);
      setDriftFindings([]);
      setDiscoveryCandidates([]);
      setCampusLogs(logs);
      setConnectionInfo({
        mode: "live",
        collectorReady: status.liveTransportAttached,
        seedCidrs: status.profile.declaredCidrs,
        seedRouters: status.profile.seedIps,
        sshKeyConfigured: status.credentials.sshConfigured,
        snmpConfigured: status.credentials.snmpv3Configured,
      });
      setOverview(
        buildLiveOverview(
          liveDevices,
          status.pendingCandidateCount,
          live.latency,
          liveIncidents,
          toStateChanges(logs, liveDevices),
          live.collector?.pingSeconds,
          live.collector?.sshSeconds,
          status.ai.mode === "disabled" ? "" : status.ai.model,
        ),
      );
      setLiveError(live.collector?.error ?? null);
      setNotificationSettings(getDefaultNotificationSettings());
      setSimulationState(getIdleSimulationState());
      hasLiveData.current = true;
    } catch (err) {
      // Honest failure rule: show error + empty state, NEVER fall back to mock switches!
      const msg =
        err instanceof Error ? err.message : "Could not load live workspace data from backend.";
      if (msg.includes("HTTP 401")) {
        // The session ended: back to the sign-in page
        hasLiveData.current = false;
        setAuthGate({ mode: "unauthenticated" });
        return;
      }
      setLiveError(msg);
      if (!hasLiveData.current) showEmpty();
    }
  }, [authGate.mode, loadDemoWorkspace]);

  const loadWorkspace = useCallback(async () => {
    if (isSandbox) {
      await loadDemoWorkspace();
    } else {
      await loadLiveWorkspace();
    }
  }, [isSandbox, loadDemoWorkspace, loadLiveWorkspace]);

  // Switching isSandbox reloads the workspace through the effect below
  const handleEnterSandbox = useCallback(() => {
    setLiveError(null);
    setIsSandbox(true);
  }, []);

  const handleExitSandbox = useCallback(() => {
    setActiveTab("discovery");
    setIsSandbox(false);
  }, []);

  const refreshState = isDemoActive ? loadDemoWorkspace : loadLiveWorkspace;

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
    if (isDemoActive) await demoServiceRef?.triggerIcmpPoll();
    await refreshState();
  }, [isDemoActive, demoServiceRef, refreshState]);

  // Sample-data actions: only in server demo mode, never in the read-only sandbox or live
  const demoAction = useCallback(
    async (run: (demo: DemoService) => Promise<unknown>) => {
      if (isSandbox || !demoServiceRef) return;
      await run(demoServiceRef);
      await refreshState();
    },
    [isSandbox, demoServiceRef, refreshState],
  );

  // The outage simulation also works inside the sandbox
  const simulate = useCallback(
    async (run: (demo: DemoService) => Promise<unknown>) => {
      if (!demoServiceRef) return;
      await run(demoServiceRef);
      await refreshState();
    },
    [demoServiceRef, refreshState],
  );
  const handleAdvanceSimulationToHard = useCallback(
    () => simulate((demo) => demo.advanceSimulationToHard()),
    [simulate],
  );
  /** A change on the server, then fresh data. Failures throw. */
  const liveChange = async (path: string, method: string, body?: object) => {
    const res = await apiFetch(`/api/managed/${path}`, { method, body: body && JSON.stringify(body) });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      throw new Error(err.message ?? err.error ?? `Request failed (HTTP ${res.status}).`);
    }
    await loadLiveWorkspace();
  };
  /** Device actions: the server when live, the sample service in demo mode. Failures throw. */
  const deviceAction = async (
    id: string,
    action: "acknowledge" | "maintenance" | "check" | "retire",
    body: Record<string, unknown>,
    sample: (demo: DemoService) => Promise<unknown>,
  ) => {
    if (isSandbox) throw new Error("The sample data is read-only.");
    if (isDemoActive) return demoAction(sample);
    await liveChange(`devices/${encodeURIComponent(id)}/${action}`, "POST", body);
  };
  const groupActions: GroupActions = {
    create: (name, deviceIds) => liveChange("groups", "POST", { name, deviceIds }),
    move: (moves) => liveChange("groups/move", "POST", { moves }),
    rename: (id, name) => liveChange(`groups/${encodeURIComponent(id)}`, "PATCH", { name }),
    remove: (id) => liveChange(`groups/${encodeURIComponent(id)}`, "DELETE"),
  };
  const handleRunDiagnostic = (id: string) =>
    deviceAction(id, "check", {}, (demo) => demo.runManualDiagnostic(id));
  const handleToggleDeviceSnmp = (id: string, enabled: boolean) =>
    demoAction((demo) => demo.setDeviceSnmpEnabled(id, enabled));
  const handleAcknowledgeIncident = (id: string, owner: string, note: string) =>
    deviceAction(id.replace(/^live-/, ""), "acknowledge", { owner, note }, (demo) =>
      demo.acknowledgeIncident(id, owner, note),
    );
  const handleClearIncidentAck = (id: string) =>
    deviceAction(id.replace(/^live-/, ""), "acknowledge", { clear: true }, (demo) =>
      demo.clearIncidentAcknowledgement(id),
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
      const statusRes = await apiFetch("/api/security/status");
      if (statusRes.ok) {
        const status = (await statusRes.json()) as AuthSecurityStatus;
        setAuthGate({ mode: "authenticated", status });
        return;
      }
      if (statusRes.status !== 401) throw new Error(`HTTP ${statusRes.status}`);

      const setupRes = await apiFetch("/api/setup/status");
      if (!setupRes.ok) throw new Error(`HTTP ${setupRes.status}`);
      const { needsBootstrap } = (await setupRes.json()) as { needsBootstrap?: boolean };
      setAuthGate({ mode: needsBootstrap ? "bootstrap" : "unauthenticated" });
    } catch {
      setAuthGate({ mode: import.meta.env.DEV ? "offline-dev" : "unavailable-prod" });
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
    if (!mayLeave()) return;
    setSandboxModeActive(false);
    setIsSandbox(false);
    if (authGate.mode === "dev-preview") {
      setAuthGate({ mode: "unauthenticated" });
      return;
    }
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
    if (!canRenderApp || !polling) return;
    const timer = window.setInterval(() => void handleManualPoll(), pollSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [canRenderApp, polling, pollSeconds, handleManualPoll]);

  // Fetch the other screens once the first one is up, so opening them does not flash "Loading..."
  useEffect(() => {
    if (!canRenderApp) return;
    const timer = window.setTimeout(() => {
      for (const load of Object.values(SCREENS)) load().catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [canRenderApp]);

  const clearContext = () => {
    setSelectedBuildingCode(null);
    setTopologyGroup(null);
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
    setActiveTab("devices");
  };

  const handleOpenTopology = (group?: string) => {
    clearContext();
    setTopologyGroup(group ?? null);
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
      <div className="min-h-svh bg-subtle text-ink flex items-center justify-center p-6">
        <div className="rounded-lg border border-inset bg-surface px-5 py-4 text-xs font-mono flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-gold nodeus-status-degraded" aria-hidden="true" />
          Checking session...
        </div>
      </div>
    );
  }

  if (authGate.mode === "unavailable-prod") {
    return (
      <div className="min-h-svh bg-subtle text-ink flex items-center justify-center p-6">
        <div className="max-w-md rounded-lg border border-inset bg-surface p-6 space-y-2 text-center">
          <h1 className="text-base font-semibold text-ink">Authentication Unavailable</h1>
          <p className="text-xs text-ink-soft leading-relaxed">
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
        onAuthenticated={async () => {
          await checkAuthState();
          // Opens after every sign-in for now, not on a page reload. For new users only, check a
          // "seen" flag per user here.
          setActiveTab("overview");
          setTourOpen(true);
        }}
        onDevPreviewLogin={import.meta.env.DEV ? handleDevPreviewLogin : undefined}
      />
    );
  }

  if (!displayOverview) {
    return (
      <div className="min-h-svh bg-subtle text-ink flex items-center justify-center p-6">
        <div className="rounded-lg border border-inset bg-surface px-5 py-4 text-xs font-mono flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-gold nodeus-status-degraded" aria-hidden="true" />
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
    <AppContext.Provider
      value={{
        userName: securityStatus?.user.name || securityStatus?.user.email || "",
        canOperate: isDemoActive || securityStatus?.role !== "viewer",
        isLive: !isDemoActive,
        logs: campusLogs,
        aiGateway: displayOverview.aiGateway,
        sshInterval: displayOverview.sshRoutineIntervalLabel,
      }}
    >
    <Shell
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      activeAlertsCount={displayOverview.activeAlertsCount}
      pendingDiscoveryCount={displayOverview.pendingDiscoveryCount}
      driftCount={driftFindings.length}
      isMockMode={isDemoActive}
      polling={polling}
      pollIntervalSeconds={displayOverview.pollIntervalSeconds}
      sshRoutineIntervalLabel={displayOverview.sshRoutineIntervalLabel}
      globalSnmpEnabled={displayOverview.globalSnmpEnabled}
      snmpEnabledDeviceCount={displayOverview.snmpEnabledDeviceCount}
      totalDevices={displayOverview.totalDevices}
      aiGateway={displayOverview.aiGateway}
      onManualPoll={handleManualPoll}
      onSelectSearchHit={handleSelectSearchHit}
      authUser={securityStatus?.user ?? null}
      authRole={securityStatus?.role ?? null}
      mfaRequired={securityStatus?.mfaRequired ?? false}
      mfaEnrolled={securityStatus?.mfaEnrolled ?? false}
      hasPasskey={Boolean(securityStatus?.passkeyCount)}
      onSignOut={securityStatus ? () => void handleSignOut() : undefined}
      onOpenGuide={() => setTourOpen(true)}
      authOfflineBanner={authGate.mode === "offline-dev"}
      siteName={onboardingStatus?.profile.siteName ?? "Primary Site"}
      isSandbox={isSandbox}
      onExitSandbox={handleExitSandbox}
    >
      {liveError && !isSandbox && (
        <div
          role="alert"
          className="nodeus-pop-in mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Live data problem:</strong> {liveError}{hasLiveData.current && " Showing the last known status."}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void loadLiveWorkspace()}
            className="inline-flex items-center gap-1 rounded border border-red-300 bg-surface px-2.5 py-1 text-[11px] font-medium text-red-900 hover:bg-red-100/50"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {activeTab === "overview" &&
        (isLiveBlank ? (
          <WorkspaceEmptyState
            kind="overview"
            onPrimaryAction={() => setActiveTab("discovery")}
            onSecondaryAction={handleEnterSandbox}
          />
        ) : (
          <OverviewView
            overview={displayOverview}
            devices={displayDevices}
            isLiveStream={isDemoActive ? simulated.isSimulated : true}
            onNavigateTab={handleSelectTab}
            onOpenTopology={handleOpenTopology}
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
          devices={displayDevices}
          live={!isDemoActive}
          onSelectDevice={handleSelectDevice}
          onOpenTopology={() => handleOpenTopology()}
        />
      )}

      {activeTab === "devices" &&
        (isLiveBlank ? (
          <WorkspaceEmptyState
            kind="devices"
            onPrimaryAction={() => setActiveTab("discovery")}
            onSecondaryAction={handleEnterSandbox}
          />
        ) : (
          <DevicesView
            devices={displayDevices}
            groups={isDemoActive ? undefined : switchGroups}
            groupActions={groupActions}
            selectedBuildingCode={selectedBuildingCode}
            selectedFloor={selectedFloor}
            selectedStatusFilter={selectedStatusFilter}
            selectedRoleFilter={selectedRoleFilter}
            selectedDeviceId={selectedDeviceId}
            onSelectDeviceId={setSelectedDeviceId}
            onClearContext={clearContext}
            onRunDiagnostic={handleRunDiagnostic}
            onPlaceDevice={
              isDemoActive
                ? undefined
                : (id, role, uplink) => liveChange(`devices/${encodeURIComponent(id)}/place`, "POST", { role, uplink })
            }
            onRetireDevice={
              isDemoActive
                ? undefined
                : async (id) => {
                    await deviceAction(id, "retire", {}, async () => {});
                    setSelectedDeviceId(null);
                  }
            }
            onToggleDeviceSnmp={handleToggleDeviceSnmp}
            onAcknowledgeDevice={(id, owner, note) => deviceAction(id, "acknowledge", { owner, note }, (demo) => demo.acknowledgeDevice(id, owner, note))}
            onClearDeviceAck={(id) => deviceAction(id, "acknowledge", { clear: true }, (demo) => demo.clearDeviceAcknowledgement(id))}
            onToggleDeviceMaintenance={(id, on, hours = 2, reason) =>
              deviceAction(id, "maintenance", { hours: on ? hours : 0, reason }, (demo) =>
                demo.setDeviceMaintenance(id, on, `${hours}h remaining`, reason),
              )
            }
          />
        ))}

      {activeTab === "discovery" &&
        (isDemoActive ? (
          <DiscoveryView
            candidates={discoveryCandidates}
            devices={devices}
            connectionInfo={connectionInfo}
            onApprove={(id, override) => demoAction((demo) => demo.approveDiscoveryCandidate(id, override))}
            onDismiss={(id) => demoAction((demo) => demo.dismissDiscoveryCandidate(id))}
            onRestore={(id) => demoAction((demo) => demo.restoreDiscoveryCandidate(id))}
            onRunNetworkScan={handleRunNetworkScan}
            onNavigateDevices={() => {
              clearContext();
              setActiveTab("devices");
            }}
          />
        ) : securityStatus?.role === "viewer" && !isSandbox ? (
          <p className="rounded-lg border border-hairline bg-surface p-6 text-xs text-ink-soft">
            Only engineers can scan for switches.
          </p>
        ) : (
          <OnboardingWizard
            status={onboardingStatus}
            isSandbox={isSandbox}
            isAdmin={isAdmin}
            needsMfa={Boolean(securityStatus?.mfaRequired && !securityStatus.mfaEnrolled)}
            onEnterSandbox={handleEnterSandbox}
            onOpenSettings={() => setActiveTab("reports")}
            onRefreshStatus={refreshOnboardingStatus}
            onManagedChanged={loadLiveWorkspace}
          />
        ))}

      {activeTab === "add-switch" &&
        (isDemoActive || !securityStatus || securityStatus.role === "viewer" ? (
          <p className="rounded-lg border border-hairline bg-surface p-6 text-xs text-ink-soft">
            {isDemoActive
              ? "Console setup works on real switches only. Leave the sample data to use it."
              : "Only engineers can set up switches."}
          </p>
        ) : (
          <AddSwitchView
            buildings={[...new Set(devices.map((d) => d.location.building))]}
            mgmtIp={newSwitchIp}
            onFinished={() => {
              setNewSwitchIp("");
              void loadLiveWorkspace();
            }}
            onOpenDevices={() => setActiveTab("devices")}
          />
        ))}

      {activeTab === "addresses" &&
        (isDemoActive ? (
          <p className="rounded-lg border border-hairline bg-surface p-6 text-xs text-ink-soft">
            Leave the sample data to see the addresses of your network.
          </p>
        ) : (
          <AddressesView
            onOpenDevice={handleSelectDevice}
            onUseForSwitch={(ip) => {
              setNewSwitchIp(ip);
              setActiveTab("add-switch");
            }}
          />
        ))}

      {activeTab === "changes" &&
        (isDemoActive || !securityStatus || securityStatus.role === "viewer" ? (
          <p className="rounded-lg border border-hairline bg-surface p-6 text-xs text-ink-soft">
            {isDemoActive ? "Leave the sample data to make real changes." : "Only engineers can change switches."}
          </p>
        ) : (
          <ChangesView devices={devices} />
        ))}

      {activeTab === "reports" && (
        <ReportsSettingsView
          devices={devices}
          globalSnmpEnabled={displayOverview.globalSnmpEnabled}
          aiGateway={displayOverview.aiGateway}
          notificationSettings={notificationSettings}
          simulationState={simulationState}
          connectionInfo={connectionInfo}
          onToggleGlobalSnmp={(on) => demoAction((demo) => demo.setGlobalSnmpEnabled(on))}
          onToggleDeviceSnmp={handleToggleDeviceSnmp}
          onSelectDevice={handleSelectDevice}
          onSetAiGatewayTarget={(target, url) => demoAction((demo) => demo.setAiGatewayTarget(target, url))}
          onSetPushAlertsEnabled={(on) => demoAction((demo) => demo.setPushAlertsEnabled(on))}
          onSimulateCoreDrop={() => simulate((demo) => demo.simulateCoreDrop())}
          onAdvanceSimulationToHard={handleAdvanceSimulationToHard}
          onResetSimulation={() => simulate((demo) => demo.resetSimulation())}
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
            onSecondaryAction={handleEnterSandbox}
          />
        ) : (
          <TopologyView
            devices={displayDevices}
            aiGateway={displayOverview.aiGateway}
            simulationActive={simulationState.active}
            focusedGroup={topologyGroup}
            groups={isDemoActive ? undefined : switchGroups}
            groupActions={groupActions}
            onSelectDevice={handleSelectDevice}
          />
        ))}

      {activeTab === "drift" &&
        (isLiveBlank ? (
          <WorkspaceEmptyState
            kind="drift"
            onPrimaryAction={() => setActiveTab("discovery")}
            onSecondaryAction={handleEnterSandbox}
          />
        ) : (
          isDemoActive ? (
            <DriftView findings={driftFindings} onSelectDevice={handleSelectDevice} />
          ) : (
            <LiveRecordsView onSelectDevice={handleSelectDevice} />
          )
        ))}

      {activeTab === "config-backups" &&
        (isLiveBlank ? (
          <WorkspaceEmptyState
            kind="config-backups"
            onPrimaryAction={() => setActiveTab("discovery")}
            onSecondaryAction={handleEnterSandbox}
          />
        ) : (
          isDemoActive ? (
            <ConfigBackupsView snapshots={configSnapshots} onSelectDevice={handleSelectDevice} />
          ) : (
            <LiveConfigsView devices={devices} />
          )
        ))}

      {activeTab === "logs" && (
        <LogsView logs={campusLogs} onSelectDevice={handleSelectDevice} />
      )}
    </Shell>
    {/* Outside Shell: Shell remounts its children on every page change */}
    {tourOpen && (
      <GuidedTour
        steps={tourSteps(
          securityStatus?.role ?? null,
          Boolean(securityStatus?.mfaRequired && !securityStatus.mfaEnrolled),
        )}
        onOpenTab={setActiveTab}
        onClose={() => {
          setTourOpen(false);
          setActiveTab("overview");
        }}
      />
    )}
    </AppContext.Provider>
  );
}
