import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, GitBranch, Search } from "lucide-react";
import { DeviceStateBadges, StatusLabel } from "../components/StatusLabel";
import { UnreachableTracePanel } from "../components/UnreachableTracePanel";
import type { AiGatewayConfig, EffectiveDeviceStatus, SwitchDevice } from "../types/nodeus";

interface TopologyViewProps {
  devices: SwitchDevice[];
  aiGateway: AiGatewayConfig;
  simulationActive: boolean;
  onSelectDevice: (deviceId: string) => void;
}

interface TreeNode {
  device: SwitchDevice;
  children: TreeNode[];
}

function getStatusAccent(status: EffectiveDeviceStatus): {
  dot: string;
  border: string;
  line: string;
} {
  if (status === "up") {
    return {
      dot: "bg-[#10b981]",
      border: "border-slate-200 hover:border-slate-300",
      line: "border-emerald-300",
    };
  }
  if (status === "degraded") {
    return {
      dot: "bg-[#f59e0b]",
      border: "border-amber-300 bg-amber-50/30 hover:border-amber-400",
      line: "border-amber-300",
    };
  }
  if (status === "down") {
    return {
      dot: "bg-[#ef4444]",
      border: "border-red-300 bg-red-50/35 hover:border-red-400",
      line: "border-red-300",
    };
  }
  return {
    dot: "bg-[#64748b]",
    border: "border-slate-300 bg-slate-50/70 hover:border-slate-400",
    line: "border-slate-300",
  };
}

function buildForest(devices: SwitchDevice[]): TreeNode[] {
  const byId = new Map(devices.map((d) => [d.id, d]));
  const childrenMap = new Map<string, SwitchDevice[]>();

  for (const dev of devices) {
    if (dev.uplinkParentId && byId.has(dev.uplinkParentId)) {
      const list = childrenMap.get(dev.uplinkParentId) ?? [];
      list.push(dev);
      childrenMap.set(dev.uplinkParentId, list);
    }
  }

  const buildNode = (device: SwitchDevice, visited = new Set<string>()): TreeNode => {
    visited.add(device.id);
    const kids = (childrenMap.get(device.id) ?? [])
      .filter((k) => !visited.has(k.id))
      .sort((a, b) => a.hostname.localeCompare(b.hostname))
      .map((k) => buildNode(k, new Set(visited)));
    return { device, children: kids };
  };

  const roots = devices
    .filter((d) => !d.uplinkParentId || !byId.has(d.uplinkParentId))
    .sort((a, b) => a.hostname.localeCompare(b.hostname));

  return roots.map((r) => buildNode(r));
}

function TopologyBranch({
  node,
  depth,
  selectedId,
  matchingIds,
  onSelectNode,
}: {
  node: TreeNode;
  depth: number;
  selectedId: string;
  matchingIds: Set<string>;
  onSelectNode: (id: string) => void;
}) {
  const { device, children } = node;
  const accent = getStatusAccent(device.effectiveStatus);
  const selected = device.id === selectedId;
  const dimmed = matchingIds.size > 0 && !matchingIds.has(device.id);

  return (
    <div className="space-y-2">
      <div className="flex items-stretch gap-2.5">
        {depth > 0 && (
          <div className="flex items-center shrink-0" aria-hidden="true">
            <span className={`w-4 border-t-2 ${accent.line}`} />
          </div>
        )}

        <button
          type="button"
          onClick={() => onSelectNode(device.id)}
          className={`flex-1 text-left rounded-md border px-3.5 py-2.5 transition-all ${
            selected
              ? "border-slate-900 ring-1 ring-slate-900 bg-white shadow-xs"
              : `${accent.border} bg-white`
          } ${dimmed ? "opacity-45" : "opacity-100"}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className={`h-2 w-2 rounded-full shrink-0 ${accent.dot}`} aria-hidden="true" />
              <span className="font-mono text-xs font-semibold text-slate-900">
                {device.hostname}
              </span>
              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600">
                {device.role}
              </span>
              <StatusLabel status={device.effectiveStatus} compact />
              <DeviceStateBadges
                effectiveStatus={device.effectiveStatus}
                stateType={device.stateType}
                retryCount={device.retryCount}
                isFlapping={device.isFlapping}
                acknowledged={device.acknowledgement?.acknowledged}
              />
            </div>

            <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-slate-600">
              <span>{device.ip}</span>
              <span>
                {device.effectiveStatus === "unreachable"
                  ? "suppressed"
                  : device.ping.latencyMs !== null
                    ? `${device.ping.latencyMs} ms`
                    : "timeout"}
              </span>
            </div>
          </div>

          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              {device.location.building} · Level {device.location.floor} · {device.location.room}
            </span>
            {device.unreachableParentHostname ? (
              <span className="font-mono text-[10px] text-slate-600">
                Parent Down: {device.unreachableParentHostname}
              </span>
            ) : (
              <span className="font-mono text-[10px] text-slate-400">
                LLDP links: {device.ssh.lldpNeighbors.length}
              </span>
            )}
          </div>
        </button>
      </div>

      {children.length > 0 && (
        <div
          className={`ml-4 pl-3 border-l-2 space-y-2 ${accent.line}`}
        >
          {children.map((child) => (
            <TopologyBranch
              key={child.device.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              matchingIds={matchingIds}
              onSelectNode={onSelectNode}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function TopologyView({
  devices,
  aiGateway,
  simulationActive,
  onSelectDevice,
}: TopologyViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [traceToken, setTraceToken] = useState(0);

  const defaultSelectedId = useMemo(() => {
    if (simulationActive) {
      return devices.find((d) => d.id === "sw-nub-4-01")?.id ?? "sw-nb-lg-01";
    }
    return (
      devices.find((d) => d.effectiveStatus === "down")?.id ??
      devices.find((d) => d.effectiveStatus === "degraded")?.id ??
      devices[0]?.id ??
      ""
    );
  }, [devices, simulationActive]);

  const [selectedId, setSelectedId] = useState<string>(defaultSelectedId);

  useEffect(() => {
    if (!devices.some((d) => d.id === selectedId)) {
      setSelectedId(defaultSelectedId);
    }
  }, [devices, selectedId, defaultSelectedId]);

  const forest = useMemo(() => buildForest(devices), [devices]);

  const faultedDevices = useMemo(
    () =>
      devices.filter(
        (d) =>
          d.effectiveStatus === "down" ||
          d.effectiveStatus === "degraded" ||
          d.effectiveStatus === "unreachable",
      ),
    [devices],
  );

  const matchingIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(
      devices
        .filter((d) =>
          `${d.hostname} ${d.ip} ${d.location.building} ${d.location.floor} ${d.role}`
            .toLowerCase()
            .includes(q),
        )
        .map((d) => d.id),
    );
  }, [devices, searchQuery]);

  const selectedDevice = devices.find((d) => d.id === selectedId) ?? devices[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Header & Fault Quick-Select */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900">
                Sunway Campus LLDP Topology &amp; Unreachable Diagnosis
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] text-slate-700">
                <GitBranch className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                {forest.length} Core Trees · {devices.length} Switches
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Parent-child reachability graph built from Read-Only SSH LLDP neighbor inventory (<span className="font-mono">display lldp neighbor-information</span>). Select any switch to trace ICMP reachability and upstream link health.
            </p>
          </div>

          <div className="relative min-w-[220px] max-w-xs w-full">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Highlight switch, IP, building..."
              aria-label="Highlight topology node"
              className="w-full rounded-md border border-slate-200 bg-slate-50/75 pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {faultedDevices.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
              Trace Faulted / Suppressed:
            </span>
            {faultedDevices.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setSelectedId(d.id);
                  setTraceToken((t) => t + 1);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                  selectedId === d.id
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    d.effectiveStatus === "down"
                      ? "bg-[#ef4444]"
                      : d.effectiveStatus === "degraded"
                        ? "bg-[#f59e0b]"
                        : "bg-[#64748b]"
                  }`}
                  aria-hidden="true"
                />
                <span>{d.hostname}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Split Layout: Left LLDP Trees, Right Unreachable Trace Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7 space-y-5">
          {forest.map((rootNode) => (
            <section
              key={rootNode.device.id}
              className="rounded-lg border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <span>Core Root:</span>
                  <span className="font-mono">{rootNode.device.hostname}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500">
                  {rootNode.device.location.building} · Level {rootNode.device.location.floor}
                </span>
              </div>

              <TopologyBranch
                node={rootNode}
                depth={0}
                selectedId={selectedDevice?.id ?? ""}
                matchingIds={matchingIds}
                onSelectNode={(id) => {
                  setSelectedId(id);
                  setTraceToken((t) => t + 1);
                }}
              />
            </section>
          ))}
        </div>

        <div className="xl:col-span-5 xl:sticky xl:top-20 space-y-4">
          {selectedDevice && (
            <UnreachableTracePanel
              deviceId={selectedDevice.id}
              aiGateway={aiGateway}
              refreshToken={traceToken}
              onInspectDevice={onSelectDevice}
            />
          )}
        </div>
      </div>
    </div>
  );
}
