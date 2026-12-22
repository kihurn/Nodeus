import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Edit3,
  Radar,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { NetworkDeviceIcon } from "../components/NetworkDeviceIcon";
import type {
  ApproveDiscoveryOverride,
  CollectorConnectionInfo,
  NetworkScanResult,
} from "../services/dataTypes";
import type {
  BuildingCode,
  CampusFloor,
  DeviceRole,
  DiscoveryCandidate,
  SwitchDevice,
} from "../types/nodeus";
import {
  BUILDING_DIRECTORY,
  buildUniformHostname,
  FLOOR_VALUES,
  ROLE_LABELS,
} from "../utils/hostnameParser";
import { formatRelativeTime } from "../utils/time";

interface DiscoveryViewProps {
  candidates: DiscoveryCandidate[];
  devices: SwitchDevice[];
  connectionInfo: CollectorConnectionInfo | null;
  onApprove: (id: string, override?: ApproveDiscoveryOverride) => Promise<void>;
  onDismiss: (id: string) => Promise<void>;
  onRestore: (id: string) => Promise<void>;
  onRunNetworkScan: (subnets: string[]) => Promise<NetworkScanResult>;
  onNavigateDevices: () => void;
}

const ROLE_OPTIONS: DeviceRole[] = [
  "router",
  "firewall",
  "load_balancer",
  "core",
  "distribution",
  "access",
  "wlc",
  "ap",
];

const SOURCE_LABELS: Record<DiscoveryCandidate["source"], string> = {
  lldp: "LLDP",
  dhcp_lease: "DHCP",
  icmp_sweep: "ICMP Sweep",
};

export function DiscoveryView({
  candidates,
  devices,
  connectionInfo,
  onApprove,
  onDismiss,
  onRestore,
  onRunNetworkScan,
  onNavigateDevices,
}: DiscoveryViewProps) {
  const [filter, setFilter] = useState<"pending" | "approved" | "dismissed">("pending");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<ApproveDiscoveryOverride>({
    buildingCode: "nb",
    floor: "G",
    room: "NB-GIDF-01",
    role: "access",
  });
  const [subnetInput, setSubnetInput] = useState("10.10.0.0/21, 10.20.0.0/16");
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastScan, setLastScan] = useState<NetworkScanResult | null>(null);
  const [scanStageIdx, setScanStageIdx] = useState(0);

  useEffect(() => {
    if (connectionInfo?.seedCidrs?.length) {
      setSubnetInput(connectionInfo.seedCidrs.join(", "));
    }
  }, [connectionInfo]);

  useEffect(() => {
    if (!scanning) return;
    setScanStageIdx(0);
    const id = window.setInterval(() => {
      setScanStageIdx((prev) => Math.min(3, prev + 1));
    }, 280);
    return () => window.clearInterval(id);
  }, [scanning]);

  const counts = useMemo(
    () => ({
      pending: candidates.filter((c) => c.status === "pending").length,
      exact: candidates.filter((c) => c.status === "pending" && c.parseConfidence === "exact").length,
      needsPlacement: candidates.filter((c) => c.status === "pending" && c.parseConfidence !== "exact").length,
      approved: candidates.filter((c) => c.status === "approved").length,
      dismissed: candidates.filter((c) => c.status === "dismissed").length,
    }),
    [candidates],
  );

  const visible = useMemo(
    () => candidates.filter((c) => c.status === filter),
    [candidates, filter],
  );

  const parentOptions = useMemo(
    () =>
      devices.filter(
        (d) => d.role === "router" || d.role === "firewall" || d.role === "core" || d.role === "distribution" || d.role === "access",
      ),
    [devices],
  );

  const startEdit = (c: DiscoveryCandidate) => {
    const bCode = c.parsedLocation.buildingCode ?? "nb";
    const fl = c.parsedLocation.floor ?? "G";
    setEditingId(c.id);
    setEditDraft({
      buildingCode: bCode,
      floor: fl,
      room: c.parsedLocation.room ?? `${bCode.toUpperCase()}-${fl}IDF-01`,
      role: c.suggestedRole,
      uplinkParentId: c.observedUplinkDeviceId,
    });
  };

  const handleScanClick = async () => {
    setScanning(true);
    setScanError(null);
    const subnets = subnetInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const result = await onRunNetworkScan(subnets);
      setLastScan(result);
      setFilter("pending");
    } catch (err) {
      setScanError(err instanceof Error ? err.message : "Network scan failed.");
    } finally {
      setScanning(false);
    }
  };

  const scanStages = [
    "ICMP Sweep",
    "LLDP / CDP Crawl",
    "Read-Only SSH Check",
    "Location Parse",
  ];

  const isLive = connectionInfo?.mode === "live";

  return (
    <div className="space-y-6">
      {/* One-Click Auto-Discovery Bar */}
      <section className="rounded-lg border border-[#c4c4ca] bg-[#ffffff] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-[#21201e]">Auto-Discovery</h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                  isLive && connectionInfo?.sshKeyConfigured
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-amber-200 bg-amber-50 text-[#b45309]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isLive && connectionInfo?.sshKeyConfigured ? "bg-[#059669]" : "bg-[#d97706]"
                  }`}
                />
                {isLive ? "Live Collector" : "Demo Mode"}
              </span>
            </div>
            <p className="text-xs text-[#54514b]">
              One-click sweep using ICMP, LLDP/CDP neighbors, and read-only SSH ({connectionInfo?.sshUser ?? "nodeus_ro"}:{connectionInfo?.sshPort ?? 22}) — new devices queue below for approval.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              type="text"
              value={subnetInput}
              onChange={(e) => setSubnetInput(e.target.value)}
              aria-label="Target CIDR subnets"
              placeholder="10.10.0.0/21"
              className="w-56 rounded-md border border-[#d7d7db] bg-[#e9e9eb]/70 px-3 py-2 font-mono text-xs text-[#21201e] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleScanClick()}
              className="inline-flex items-center gap-2 rounded-md bg-[#21201e] px-4 py-2 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-70 transition-colors whitespace-nowrap shrink-0"
            >
              <Radar className={`h-4 w-4 ${scanning ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{scanning ? "Scanning..." : "Scan Network"}</span>
            </button>
          </div>
        </div>

        {/* Live Scan Stage Progress */}
        {scanning && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            {scanStages.map((stage, idx) => (
              <div
                key={stage}
                className={`rounded-md border px-3 py-2 text-[11px] font-mono flex items-center gap-2 transition-colors ${
                  idx <= scanStageIdx
                    ? "border-[#21201e]/25 bg-[#e9e9eb] text-[#21201e]"
                    : "border-[#d7d7db] bg-[#f0f0f1] text-[#6e6a62]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    idx <= scanStageIdx ? "bg-[#d97706] nodeus-dot-pulse" : "bg-[#c4c4ca]"
                  }`}
                />
                <span className="truncate">{stage}</span>
              </div>
            ))}
          </div>
        )}

        {scanError && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-800 flex items-center gap-2">
            <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{scanError}</span>
          </div>
        )}

        {lastScan && !scanning && (
          <div className="rounded-md border border-[#d7d7db] bg-[#f0f0f1] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#54514b]">
            <span className="inline-flex items-center gap-1.5 text-[#21201e] font-medium">
              <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
              Last scan found {lastScan.newCandidatesCount} new{" "}
              {lastScan.newCandidatesCount === 1 ? "device" : "devices"}
            </span>
            <span>
              {lastScan.hostsProbed} hosts probed · {lastScan.lldpNeighborsFound} LLDP ·{" "}
              {lastScan.sshReadOnlyVerified} SSH RO verified
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#6e6a62] font-mono pt-1 border-t border-[#d7d7db]/70">
          <span className="inline-flex items-center gap-1.5">
            <Terminal className="h-3 w-3" aria-hidden="true" />
            Read-only account via <code className="text-[#21201e]">NODEUS_SSH_KEY_PATH</code>
          </span>
          <span>·</span>
          <span>
            Switch to live gear via <code className="text-[#21201e]">NODEUS_DATA_MODE=live</code> in{" "}
            <code className="text-[#21201e]">.env</code>
          </span>
        </div>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-[#c4c4ca]/70 bg-amber-50/70 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider font-medium text-[#6e6a62]">
            Pending Review
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#21201e]">
            {counts.pending}
          </p>
        </div>
        <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider font-medium text-[#6e6a62]">
            Exact Matches
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#059669]">
            {counts.exact}
          </p>
        </div>
        <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider font-medium text-[#6e6a62]">
            Needs Placement
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#b45309]">
            {counts.needsPlacement}
          </p>
        </div>
        <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider font-medium text-[#6e6a62]">
            Approved
          </p>
          <button
            type="button"
            onClick={onNavigateDevices}
            className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#21201e] hover:underline"
          >
            {counts.approved}
          </button>
        </div>
      </section>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-[#d7d7db] bg-[#e9e9eb] p-0.5 text-xs">
          {(["pending", "approved", "dismissed"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded px-3 py-1 font-medium capitalize transition-colors whitespace-nowrap ${
                filter === tab
                  ? "bg-[#21201e] text-white font-semibold"
                  : "text-[#54514b] hover:text-[#21201e]"
              }`}
            >
              {tab} ({counts[tab]})
            </button>
          ))}
        </div>
        <p className="font-mono text-[11px] text-[#6e6a62]">
          Pattern: &lt;building&gt;-level_&lt;floor&gt;-&lt;room&gt;[-&lt;type&gt;]
        </p>
      </div>

      {/* Candidate List */}
      <div className="space-y-3">
        {visible.length === 0 ? (
          <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth px-5 py-8 text-center text-xs text-[#6e6a62]">
            No {filter} discovery candidates. Click <strong className="text-[#21201e]">Scan Network</strong> to sweep configured subnets.
          </div>
        ) : (
          visible.map((c) => {
            const isEditing = editingId === c.id;
            const confClass =
              c.parseConfidence === "exact"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : c.parseConfidence === "partial"
                  ? "border-[#c4c4ca] bg-[#e9e9eb] text-[#21201e]"
                  : "border-red-200 bg-red-50 text-red-800";

            const liveHostnamePreview = buildUniformHostname(
              editDraft.buildingCode,
              editDraft.floor,
              editDraft.room,
              editDraft.role,
              1,
            );

            return (
              <div
                key={c.id}
                className="nodeus-rise-in rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth overflow-hidden"
              >
                <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <NetworkDeviceIcon kind={c.suggestedRole} status="up" size={34} />
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-[#21201e]">
                          {c.rawHostname}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${confClass}`}
                        >
                          {c.parseConfidence}
                        </span>
                        <span className="rounded border border-[#d7d7db] bg-[#e9e9eb] px-1.5 py-0.5 font-mono text-[10px] text-[#54514b]">
                          {SOURCE_LABELS[c.source]}
                        </span>
                      </div>

                      <p className="font-mono text-[11px] text-[#54514b]">
                        {c.ip} · {c.vendor} {c.model} · {ROLE_LABELS[c.suggestedRole]} ·{" "}
                        {formatRelativeTime(c.detectedAt)}
                      </p>

                      <p className="text-xs text-[#6e6a62]">
                        {c.parseReason}
                        {c.observedUplinkDeviceId ? (
                          <span className="font-mono text-[#21201e]">
                            {" "}
                            · Uplink: {c.observedUplinkDeviceId}
                            {c.observedUplinkPort ? ` (${c.observedUplinkPort})` : ""}
                          </span>
                        ) : null}
                      </p>
                    </div>
                  </div>

                  {c.status === "pending" && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingId(null) : startEdit(c))}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#c4c4ca] bg-[#ffffff] px-3 py-1.5 text-xs font-medium text-[#21201e] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
                      >
                        <Edit3 className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />
                        <span>{isEditing ? "Cancel Edit" : "Edit Placement"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDismiss(c.id)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1.5 text-xs font-medium text-[#6e6a62] hover:text-red-700 hover:border-red-200 transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Dismiss</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (c.parseConfidence === "manual" && !isEditing) {
                            startEdit(c);
                            return;
                          }
                          void onApprove(c.id, isEditing ? editDraft : undefined);
                          setEditingId(null);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#21201e] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{c.parseConfidence === "manual" && !isEditing ? "Place & Add" : "Approve & Add"}</span>
                      </button>
                    </div>
                  )}

                  {c.status === "dismissed" && (
                    <button
                      type="button"
                      onClick={() => void onRestore(c.id)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#c4c4ca] bg-[#ffffff] px-3 py-1.5 text-xs font-medium text-[#21201e] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Restore</span>
                    </button>
                  )}

                  {c.status === "approved" && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-medium text-emerald-800 whitespace-nowrap">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Added to Inventory
                    </span>
                  )}
                </div>

                {isEditing && c.status === "pending" && (
                  <div className="border-t border-[#d7d7db] bg-[#f0f0f1] px-4 py-3.5 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-[#54514b]">Building</span>
                        <select
                          value={editDraft.buildingCode}
                          onChange={(e) => {
                            const b = e.target.value as BuildingCode;
                            setEditDraft((prev) => ({
                              ...prev,
                              buildingCode: b,
                              room: `${b.toUpperCase()}-${prev.floor}IDF-01`,
                            }));
                          }}
                          className="w-full rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2.5 py-1.5 text-xs text-[#21201e]"
                        >
                          {Object.entries(BUILDING_DIRECTORY).map(([code, name]) => (
                            <option key={code} value={code}>
                              {name} ({code.toUpperCase()})
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-[#54514b]">Floor</span>
                        <select
                          value={editDraft.floor}
                          onChange={(e) =>
                            setEditDraft((prev) => ({
                              ...prev,
                              floor: e.target.value as CampusFloor,
                            }))
                          }
                          className="w-full rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2.5 py-1.5 text-xs text-[#21201e]"
                        >
                          {FLOOR_VALUES.map((fl) => (
                            <option key={fl} value={fl}>
                              Level {fl}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-[#54514b]">Room / Closet</span>
                        <input
                          type="text"
                          value={editDraft.room}
                          onChange={(e) =>
                            setEditDraft((prev) => ({ ...prev, room: e.target.value }))
                          }
                          className="w-full rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2.5 py-1.5 font-mono text-xs text-[#21201e]"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-[#54514b]">Device Role</span>
                        <select
                          value={editDraft.role}
                          onChange={(e) =>
                            setEditDraft((prev) => ({
                              ...prev,
                              role: e.target.value as DeviceRole,
                            }))
                          }
                          className="w-full rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2.5 py-1.5 text-xs text-[#21201e]"
                        >
                          {ROLE_OPTIONS.map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[11px] font-medium text-[#54514b]">Parent Uplink</span>
                        <select
                          value={editDraft.uplinkParentId ?? ""}
                          onChange={(e) =>
                            setEditDraft((prev) => ({
                              ...prev,
                              uplinkParentId: e.target.value || undefined,
                            }))
                          }
                          className="w-full rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2.5 py-1.5 font-mono text-[11px] text-[#21201e]"
                        >
                          <option value="">Auto-assign</option>
                          {parentOptions.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.hostname}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-[11px] text-[#54514b]">
                        Normalized hostname:{" "}
                        <strong className="text-[#21201e] bg-[#e9e9eb] px-1.5 py-0.5 rounded">
                          {liveHostnamePreview}
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void onApprove(c.id, editDraft);
                          setEditingId(null);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#21201e] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] transition-colors"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Save &amp; Approve</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
