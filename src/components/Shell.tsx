import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileBarChart2,
  FileDiff,
  GitBranch,
  History,
  LayoutDashboard,
  Map as MapIcon,
  Menu,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  Terminal,
  X,
} from "lucide-react";
import { dataService } from "../services/dataService";
import type {
  AiGatewayConfig,
  CollectorComponent,
  NavTab,
  SearchHit,
} from "../types/nodeus";
import { OfflineIndicator, PWAInstallButton } from "./PWAInstallButton";
import { StatusLabel } from "./StatusLabel";

interface ShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeAlertsCount: number;
  driftCount?: number;
  collectors: CollectorComponent[];
  isMockMode: boolean;
  pollIntervalSeconds: number;
  secondsToNextPoll: number;
  sshRoutineIntervalLabel: string;
  globalSnmpEnabled: boolean;
  snmpEnabledDeviceCount: number;
  totalDevices: number;
  aiGateway: AiGatewayConfig;
  onManualPoll: () => void;
  onSelectSearchHit: (hit: SearchHit) => void;
  children: ReactNode;
}

interface NavGroup {
  heading: string;
  items: Array<{ id: NavTab; label: string; Icon: typeof LayoutDashboard }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: "Main",
    items: [
      { id: "overview", label: "Overview", Icon: LayoutDashboard },
      { id: "campus-map", label: "Campus Map", Icon: MapIcon },
      { id: "devices", label: "Devices", Icon: Server },
      { id: "topology", label: "Topology", Icon: GitBranch },
      { id: "ai-diagnostics", label: "AI Diagnostics", Icon: Bot },
    ],
  },
  {
    heading: "Assurance",
    items: [
      { id: "drift", label: "Drift", Icon: FileDiff },
      { id: "config-backups", label: "Config Backups", Icon: History },
      { id: "logs", label: "Logs", Icon: ScrollText },
      { id: "reports", label: "Reports & Settings", Icon: FileBarChart2 },
    ],
  },
];

const TAB_TITLES: Record<NavTab, string> = {
  overview: "Campus NOC Overview",
  "campus-map": "Campus Map",
  devices: "Devices & Read-Only SSH",
  topology: "Topology & Unreachable Diagnosis",
  "ai-diagnostics": "AI Diagnostics & Incidents",
  drift: "Configuration & Baseline Drift",
  "config-backups": "Config Backups & Control",
  logs: "Campus Event & SSH Logs",
  reports: "Reports & Telemetry Settings",
};

function NodeusMark() {
  return (
    <span className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-300 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] shrink-0">
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="text-slate-900"
      >
        <path
          d="M3.5 12.5V3.5L12.5 12.5V3.5"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="3.5" cy="3.5" r="1.5" fill="#0f172a" />
        <circle cx="3.5" cy="12.5" r="1.5" fill="#10b981" />
        <circle cx="12.5" cy="3.5" r="1.5" fill="#0f172a" />
        <circle cx="12.5" cy="12.5" r="1.5" fill="#0f172a" />
      </svg>
    </span>
  );
}

function getAiLabel(aiGateway: AiGatewayConfig): string {
  if (!aiGateway.enabled || aiGateway.status !== "online" || aiGateway.target === "none") {
    return "AI: Offline (Standalone)";
  }
  if (aiGateway.target === "mac-studio") {
    return "AI: Mac Studio";
  }
  return "AI: PC";
}

export function Shell({
  activeTab,
  onSelectTab,
  activeAlertsCount,
  driftCount = 0,
  collectors,
  isMockMode,
  pollIntervalSeconds,
  secondsToNextPoll,
  sshRoutineIntervalLabel,
  globalSnmpEnabled,
  snmpEnabledDeviceCount,
  totalDevices,
  aiGateway,
  onManualPoll,
  onSelectSearchHit,
  children,
}: ShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collectorOpen, setCollectorOpen] = useState(false);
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
    void dataService.search(query).then((res) => {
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
        document.activeElement?.tagName !== "SELECT"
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

  const aiLabel = getAiLabel(aiGateway);
  const aiOnline = aiGateway.enabled && aiGateway.status === "online" && aiGateway.target !== "none";

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#f8fafc]/95 border-r border-slate-200 px-3 py-4 overflow-y-auto">
      <div className="space-y-5">
        <div className="flex items-center justify-between px-2">
          <button
            type="button"
            onClick={() => handleSelectNav("overview")}
            className="flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-slate-900 rounded"
          >
            <NodeusMark />
            <span className="text-[15px] font-semibold tracking-tight text-slate-900 whitespace-nowrap">
              Nodeus
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden rounded-md p-1.5 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav aria-label="Primary navigation" className="space-y-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.heading} className="space-y-1">
              <p className="px-2.5 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                {group.heading}
              </p>
              {group.items.map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectNav(id)}
                    aria-current={active ? "page" : undefined}
                    className={`w-full flex items-center justify-between gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? "bg-white text-slate-900 border border-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                        : "text-slate-600 border border-transparent hover:bg-slate-200/50 hover:text-slate-900"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${active ? "text-slate-900" : "text-slate-400"}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{label}</span>
                    </span>
                    {id === "ai-diagnostics" && activeAlertsCount > 0 && (
                      <span className="font-mono text-[11px] tabular-nums text-slate-700 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">
                        {activeAlertsCount}
                      </span>
                    )}
                    {id === "drift" && driftCount > 0 && (
                      <span className="font-mono text-[11px] tabular-nums text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                        {driftCount}
                      </span>
                    )}
                    {id === "reports" && (globalSnmpEnabled || snmpEnabledDeviceCount > 0) && (
                      <span className="font-mono text-[10px] tabular-nums text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                        v3 {snmpEnabledDeviceCount}/{totalDevices}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      {/* Compact / Collapsible Collector Pipeline Card */}
      <div className="border-t border-slate-200 pt-3 px-0.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => handleSelectNav("reports")}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors truncate ${
              aiOnline
                ? "border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100/70"
                : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
            }`}
          >
            <Cpu className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{aiLabel}</span>
          </button>
        </div>

        <div className="rounded-md border border-slate-200 bg-white">
          <button
            type="button"
            onClick={() => setCollectorOpen((prev) => !prev)}
            aria-expanded={collectorOpen}
            className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors rounded-md"
          >
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-800 truncate">Collector pipeline</p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-500 truncate">
                {aiOnline ? "Phase 1 · AI Gateway Online" : "Phase 1 · Standalone Active"}
              </p>
            </div>
            {collectorOpen ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            )}
          </button>

          {collectorOpen && (
            <div className="border-t border-slate-200/80 divide-y divide-slate-100">
              {collectors.map((col) => {
                const dotClass =
                  col.state === "active"
                    ? "bg-[#10b981]"
                    : col.state === "mock"
                      ? "bg-sky-500"
                      : "bg-[#64748b]";
                return (
                  <div key={col.id} className="px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-800 truncate">
                      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
                      <span className="truncate">{col.name}</span>
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500 truncate pl-3">
                      {col.hardwareOrMode}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-light-grid text-slate-900 flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 border-b border-slate-200 bg-white/90 backdrop-blur-sm px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden rounded-md border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden xl:inline whitespace-nowrap">Sunway Campus</span>
              <span className="text-slate-300 hidden xl:inline" aria-hidden="true">/</span>
              <h1 className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          {/* Global search */}
          <div ref={searchBoxRef} className="relative flex-1 max-w-sm">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400"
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
                placeholder="Search hostname, IP, building, or incident..."
                aria-label="Global search"
                className="w-full rounded-md border border-slate-200 bg-slate-50/75 pl-8 pr-10 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
              />
              <span className="pointer-events-none absolute right-2.5 hidden sm:inline font-mono text-[10px] text-slate-400 border border-slate-200 bg-white rounded px-1 py-0.5">
                /
              </span>
            </div>

            {searchFocused && query.trim().length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-md border border-slate-200 bg-white shadow-lg overflow-hidden z-40">
                {hits.length === 0 ? (
                  <p className="px-3 py-3 text-xs text-slate-500">
                    No switches, buildings, or incidents match &ldquo;{query}&rdquo;.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {hits.map((hit) => (
                      <li key={`${hit.kind}-${hit.id}`}>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSearchHit(hit);
                            setSearchFocused(false);
                            setQuery("");
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="font-mono text-xs font-medium text-slate-900 truncate">
                              {hit.label}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              {hit.sublabel}
                            </p>
                          </div>
                          {hit.status && <StatusLabel status={hit.status} compact />}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Right polling tier controls, AI Gateway indicator, PWA install & mock indicator */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onManualPoll}
              title="Trigger immediate ICMP reachability poll cycle"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              <Activity className="h-3.5 w-3.5 text-[#10b981] shrink-0" aria-hidden="true" />
              <span className="font-mono tabular-nums">ICMP: {pollIntervalSeconds}s</span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-500">{secondsToNextPoll}s</span>
              <RefreshCw className="h-3 w-3 text-slate-400" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onSelectTab("reports")}
              title="Read-only SSH routine poll tier (batched show/display CLI). Click to inspect polling tier settings."
              className="hidden md:inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              <Terminal className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <span className="font-mono tabular-nums">SSH: {sshRoutineIntervalLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => onSelectTab("reports")}
              title="Optional AI Assistant target status (click to configure)"
              className={`hidden xl:inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                aiOnline
                  ? "border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100/70"
                  : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
              }`}
            >
              <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{aiLabel}</span>
            </button>

            <PWAInstallButton compact />

            {isMockMode && (
              <span className="hidden 2xl:inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0">
                Mock Data Mode
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 lg:px-8 lg:py-7 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
}
