import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bot,
  Cable,
  CircleHelp,
  PencilLine,
  FileBarChart2,
  FileDiff,
  GitBranch,
  History,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  Radar,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  ShieldAlert,
  Terminal,
  X,
} from "lucide-react";
import { runRuntimeSearch } from "../services/runtimeDataProvider";
import { ROLE_DISPLAY_LABELS, type NodeusRole } from "../shared/auth-roles";
import type { AiGatewayConfig, NavTab, SearchHit } from "../types/nodeus";
import { NodeusLogo } from "./NodeusLogo";
import { StatusLabel } from "./StatusLabel";

interface ShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeAlertsCount: number;
  pendingDiscoveryCount?: number;
  driftCount?: number;
  isMockMode: boolean;
  polling: boolean;
  pollIntervalSeconds: number;
  sshRoutineIntervalLabel: string;
  globalSnmpEnabled: boolean;
  snmpEnabledDeviceCount: number;
  totalDevices: number;
  aiGateway: AiGatewayConfig;
  onManualPoll: () => Promise<void>;
  onSelectSearchHit: (hit: SearchHit) => void;
  authUser?: { name: string; email: string } | null;
  authRole?: NodeusRole | null;
  mfaRequired?: boolean;
  mfaEnrolled?: boolean;
  hasPasskey?: boolean;
  onSignOut?: () => void;
  onOpenGuide: () => void;
  authOfflineBanner?: boolean;
  siteName?: string;
  isSandbox?: boolean;
  onExitSandbox?: () => void;
  children: ReactNode;
}

interface NavGroup {
  heading: string;
  items: Array<{ id: NavTab; label: string; Icon: typeof LayoutDashboard }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: "Watch",
    items: [
      { id: "overview", label: "Overview", Icon: LayoutDashboard },
      { id: "campus-map", label: "Campus Map", Icon: MapIcon },
      { id: "devices", label: "Devices", Icon: Server },
      { id: "topology", label: "Topology", Icon: GitBranch },
      { id: "ai-diagnostics", label: "Diagnostics", Icon: Bot },
      { id: "logs", label: "Logs", Icon: ScrollText },
    ],
  },
  {
    heading: "Build",
    items: [
      { id: "add-switch", label: "Add a switch", Icon: Cable },
      { id: "changes", label: "Changes", Icon: PencilLine },
      { id: "discovery", label: "Discovery", Icon: Radar },
    ],
  },
  {
    heading: "Records",
    items: [
      { id: "drift", label: "Drift", Icon: FileDiff },
      { id: "config-backups", label: "Config Backups", Icon: History },
      { id: "reports", label: "Settings", Icon: FileBarChart2 },
    ],
  },
];

const TAB_TITLES: Record<NavTab, string> = {
  overview: "Overview",
  "campus-map": "Campus Map",
  devices: "Devices",
  topology: "Topology",
  discovery: "Discovery",
  "add-switch": "Add a switch",
  changes: "Changes",
  "ai-diagnostics": "Diagnostics",
  drift: "Drift",
  "config-backups": "Config Backups",
  logs: "Logs",
  reports: "Settings",
};

function getAiShortLabel(aiGateway: AiGatewayConfig): string {
  if (!aiGateway.enabled || aiGateway.status !== "online" || aiGateway.target === "none") {
    return "AI off";
  }
  if (aiGateway.model) return "AI set up";
  if (aiGateway.target === "mac-studio") {
    return "AI: Mac Studio";
  }
  return "AI: PC";
}

export function Shell({
  activeTab,
  onSelectTab,
  activeAlertsCount,
  pendingDiscoveryCount = 0,
  driftCount = 0,
  isMockMode,
  polling,
  pollIntervalSeconds,
  sshRoutineIntervalLabel,
  globalSnmpEnabled,
  snmpEnabledDeviceCount,
  totalDevices,
  aiGateway,
  onManualPoll,
  onSelectSearchHit,
  authUser = null,
  authRole = null,
  mfaRequired = false,
  mfaEnrolled = false,
  hasPasskey = false,
  onSignOut,
  onOpenGuide,
  authOfflineBanner = false,
  siteName = "Primary Site",
  isSandbox = false,
  onExitSandbox,
  children,
}: ShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await onManualPoll();
    setRefreshing(false);
  };
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    if (!query.trim()) {
      setHits([]);
      return;
    }
    void runRuntimeSearch(query).then((res) => {
      if (!cancelled) setHits(res);
    });
    return () => {
      cancelled = true;
    };
  }, [query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.key === "/" || (e.key === "k" && (e.metaKey || e.ctrlKey))) &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "SELECT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        setSearchFocused(false);
        searchInputRef.current?.blur();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, []);

  const handleSelectNav = (tab: NavTab) => {
    onSelectTab(tab);
    setMobileNavOpen(false);
  };

  const aiLabel = getAiShortLabel(aiGateway);
  const aiOnline = aiGateway.enabled && aiGateway.status === "online" && aiGateway.target !== "none";

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#21201e] border-r border-[#383530] px-3 py-4 overflow-y-auto text-[#f5f4f0]">
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-2 px-1.5">
          <button
            type="button"
            onClick={() => handleSelectNav("overview")}
            className="text-left rounded-md py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#21201e]"
          >
            <NodeusLogo tone="dark" />
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden rounded-md p-1.5 text-[#b0aca5] hover:bg-[#2b2926] hover:text-[#f5f4f0] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav aria-label="Primary navigation" className="space-y-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-0.5">
              <p className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6e6a62]">
                {group.heading}
              </p>
              {group.items.map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    data-tour={`nav-${id}`}
                    type="button"
                    onClick={() => handleSelectNav(id)}
                    aria-current={active ? "page" : undefined}
                    className={`relative w-full flex items-center justify-between gap-2 rounded-md pl-3 pr-2 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70 ${
                      active
                        ? "bg-[#34322e] text-[#f5f4f0] font-medium"
                        : "text-[#b0aca5] hover:bg-[#2b2926] hover:text-[#f5f4f0]"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[#fcbd1c] nodeus-bar-grow"
                      />
                    )}
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${active ? "text-[#f5f4f0]" : "text-[#6e6a62]"}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{label}</span>
                    </span>
                    {id === "discovery" && pendingDiscoveryCount > 0 && (
                      <span className="font-mono text-[10px] font-medium tabular-nums text-[#fde68a] bg-amber-500/15 border border-amber-500/25 rounded-full px-1.5 py-0.5 shrink-0 leading-none">
                        {pendingDiscoveryCount}
                      </span>
                    )}
                    {id === "ai-diagnostics" && activeAlertsCount > 0 && (
                      <span className="font-mono text-[10px] font-medium tabular-nums nodeus-beat nodeus-beat-fast [--beat:1.5] text-red-300 bg-red-500/15 border border-red-500/25 rounded-full px-1.5 py-0.5 shrink-0 leading-none">
                        {activeAlertsCount}
                      </span>
                    )}
                    {id === "drift" && driftCount > 0 && (
                      <span className="font-mono text-[10px] font-medium tabular-nums text-amber-300 bg-amber-500/15 border border-amber-500/25 rounded-full px-1.5 py-0.5 shrink-0 leading-none">
                        {driftCount}
                      </span>
                    )}
                    {id === "reports" && (globalSnmpEnabled || snmpEnabledDeviceCount > 0) && (
                      <span
                        title={`SNMPv3 enabled on ${snmpEnabledDeviceCount} of ${totalDevices} devices`}
                        className="inline-flex items-center gap-1 font-mono text-[10px] tabular-nums text-emerald-300 bg-emerald-500/15 border border-emerald-500/25 rounded-full px-1.5 py-0.5 shrink-0 leading-none"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 nodeus-beat" aria-hidden="true" />
                        v3
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      <div className="border-t border-[#383530] pt-3 space-y-2.5 px-1.5">
        {authUser && authRole && (
          <div className="rounded-md border border-[#383530] bg-[#171614] px-2.5 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-[#f5f4f0] truncate">
                  {authUser.name}
                </p>
                <p className="font-mono text-[10px] text-[#8a867e] truncate">
                  {authUser.email}
                </p>
              </div>
              <span className="shrink-0 rounded border border-[#383530] bg-[#2b2926] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-wide text-[#fcbd1c]">
                {ROLE_DISPLAY_LABELS[authRole]}
              </span>
            </div>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded border border-[#383530] bg-[#21201e] px-2 py-1 text-[11px] font-medium text-[#d4d1c9] hover:bg-[#2b2926] hover:text-white transition-colors"
              >
                <LogOut className="h-3 w-3" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#b0aca5]">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  aiOnline ? "bg-[#0284c7] nodeus-beat" : "bg-[#059669]"
                }`}
                aria-hidden="true"
              />
              {aiLabel}
            </span>
            <span className="font-mono text-[10px] text-[#6e6a62]">
              {isMockMode ? "Demo" : "Live"}
            </span>
          </div>
          <p className="font-mono text-[10px] text-[#6e6a62] whitespace-nowrap">
            / Search · Esc Close
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f0f0f1] text-[#21201e] flex">
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#21201e]/40 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-64 max-w-[85vw] h-full z-10 nodeus-drawer-in">
            {sidebarContent}
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 border-b border-[#d7d7db] bg-[#ffffff]/95 backdrop-blur-sm px-3 sm:px-5 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden rounded-md border border-[#d7d7db] bg-white p-1.5 text-[#54514b] hover:bg-[#e9e9eb] hover:text-[#21201e] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handleSelectNav("overview")}
              className="lg:hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70 shrink-0"
              aria-label="Nodeus Home"
            >
              <NodeusLogo compact tone="light" />
            </button>
            <div className="hidden lg:flex items-center gap-2 text-[13px] min-w-0">
              <span className="text-[#6e6a62] hidden xl:inline whitespace-nowrap">
                {isSandbox ? "Sample Campus" : siteName}
              </span>
              <span className="text-[#c4c4ca] hidden xl:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#21201e] whitespace-nowrap tracking-tight">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div
            ref={searchBoxRef}
            data-tour="search"
            className="relative flex-1 min-w-[110px] sm:min-w-[200px] max-w-md mx-auto"
          >
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#6e6a62]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSearchFocused(true);
                }}
                placeholder="Search hostname, IP, building..."
                aria-label="Global search"
                className="w-full rounded-full border border-[#d7d7db] bg-[#f5f5f6] pl-8.5 pr-3 sm:pr-9 py-1.5 text-xs text-[#21201e] placeholder:text-[#6e6a62] focus:border-[#c4c4ca] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70 transition-colors"
              />
              <span className="pointer-events-none absolute right-2.5 hidden sm:inline font-mono text-[10px] text-[#6e6a62] border border-[#d7d7db] bg-white rounded px-1.5 py-0.5 leading-none">
                /
              </span>
            </div>

            {searchFocused && query.trim().length > 0 && (
              <div className="nodeus-pop-in absolute left-0 right-0 mt-1.5 rounded-lg border border-[#d7d7db] bg-white shadow-lg overflow-hidden z-40">
                {hits.length === 0 ? (
                  <p className="px-3 py-3 text-xs text-[#6e6a62]">
                    No matches for &ldquo;{query}&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#d7d7db] max-h-80 overflow-y-auto">
                    {hits.map((hit) => (
                      <li key={`${hit.kind}-${hit.id}`}>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSearchHit(hit);
                            setSearchFocused(false);
                            setQuery("");
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-[#f0f0f1] transition-colors flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="font-mono text-xs font-medium text-[#21201e] truncate">
                              {hit.label}
                            </p>
                            <p className="text-[11px] text-[#6e6a62] truncate mt-0.5">
                              {hit.sublabel}
                            </p>
                          </div>
                          {hit.kind === "discovery" ? (
                            <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 font-mono text-[10px] font-medium text-[#b45309] shrink-0">
                              New
                            </span>
                          ) : hit.status ? (
                            <StatusLabel status={hit.status} compact />
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:inline-flex items-stretch rounded-full border border-[#d7d7db] bg-white overflow-hidden divide-x divide-[#d7d7db]">
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={refreshing}
                title={polling ? "Refresh now" : "No collector is attached. Click to reload."}
                className="relative inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#21201e] hover:bg-[#f0f0f1] transition-colors whitespace-nowrap shrink-0"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${polling ? "bg-[#059669] nodeus-beat" : "bg-[#6e6a62]"}`}
                  aria-hidden="true"
                />
                <span className="font-mono text-[11px] tabular-nums">
                  {polling ? `ICMP ${pollIntervalSeconds}s` : "Polling off"}
                </span>
                <RefreshCw className={`h-3 w-3 text-[#6e6a62] ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
                {polling && (
                  <span
                    aria-hidden="true"
                    className="nodeus-poll-sweep pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] bg-[#059669]/50"
                    style={{ animationDuration: `${pollIntervalSeconds}s` }}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => onSelectTab("reports")}
                title="Read-only SSH routine poll interval"
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#54514b] hover:bg-[#f0f0f1] hover:text-[#21201e] transition-colors whitespace-nowrap shrink-0"
              >
                <Terminal className="h-3 w-3 text-[#6e6a62] shrink-0" aria-hidden="true" />
                <span className="font-mono text-[11px] tabular-nums">
                  {polling ? `SSH ${sshRoutineIntervalLabel}` : "SSH off"}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => onSelectTab("reports")}
              title="Optional AI Gateway status"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                aiOnline
                  ? "border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100/70"
                  : "border-[#d7d7db] bg-[#f5f5f6] text-[#54514b] hover:bg-[#e9e9eb]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  aiOnline ? "bg-[#0284c7] nodeus-beat" : "bg-[#6e6a62]"
                }`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">{aiLabel}</span>
            </button>

            <button
              type="button"
              data-tour="guide"
              onClick={onOpenGuide}
              title="Show the guide"
              aria-label="Show the guide"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d7d7db] bg-white px-2 py-1.5 text-[11px] font-medium text-[#54514b] hover:bg-[#f0f0f1] hover:text-[#21201e] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
            >
              <CircleHelp className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">Guide</span>
            </button>
          </div>
        </header>

        {isSandbox && (
          <div
            role="status"
            data-testid="sample-sandbox-ribbon"
            className="border-b border-[#fcbd1c]/60 bg-[#fffbeb] px-4 lg:px-7 py-2 text-xs text-[#78350f] flex flex-wrap items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <span className="h-2 w-2 rounded-full bg-[#d97706] shrink-0" aria-hidden="true" />
              <span className="font-mono text-[11px] font-semibold tracking-wide">
                SAMPLE SANDBOX
              </span>
              <span>
                &mdash; Read-only preview &middot; Not connected to your network
              </span>
            </span>
            {onExitSandbox && (
              <button
                type="button"
                onClick={onExitSandbox}
                className="rounded border border-[#d97706]/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0e0e10] hover:bg-amber-100/70 transition-colors whitespace-nowrap"
              >
                Exit to Live Setup
              </button>
            )}
          </div>
        )}

        {authOfflineBanner && (
          <div
            role="status"
            className="border-b border-amber-200 bg-amber-50 px-4 lg:px-7 py-2 text-xs text-[#92400e] flex items-center gap-2"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Backend auth server offline &mdash; start <span className="font-mono">server.ts</span>{" "}
              to enforce live auth.
            </span>
          </div>
        )}

        {authUser && mfaRequired && !mfaEnrolled && (
          <div
            role="alert"
            className="border-b border-amber-200 bg-amber-50/90 px-4 lg:px-7 py-2 text-xs text-[#92400e] flex flex-wrap items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {hasPasskey
                  ? "To make changes, sign out and sign in with your passkey."
                  : "MFA required for operator actions: enroll an authenticator app or passkey in Settings."}
              </span>
            </span>
            <button
              type="button"
              onClick={() => handleSelectNav("reports")}
              className="rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#21201e] hover:bg-amber-100/60 transition-colors whitespace-nowrap"
            >
              Set up in Settings
            </button>
          </div>
        )}

        <main className="flex-1 px-4 py-5 lg:px-7 lg:py-6 max-w-[1440px] w-full mx-auto">
          {/* Outside the keyed div: a new boundary would always show its fallback first */}
          <Suspense fallback={<p className="text-xs text-[#6e6a62]">Loading...</p>}>
            <div key={activeTab} className="nodeus-page">
              {children}
            </div>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
