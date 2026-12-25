import { useEffect, useMemo, useRef, useState, type MouseEvent, type WheelEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  Search,
} from "lucide-react";
import {
  NetworkDeviceIcon,
  type TopologyGlyphKind,
} from "../components/NetworkDeviceIcon";
import { StatusLabel } from "../components/StatusLabel";
import { UnreachableTracePanel } from "../components/UnreachableTracePanel";
import { getRuntimeScaleClusterMembers } from "../services/runtimeDataProvider";
import type {
  AiGatewayConfig,
  BuildingCode,
  DeviceRole,
  EffectiveDeviceStatus,
  SwitchDevice,
} from "../types/nodeus";
import { BUILDING_DIRECTORY, floorShort, ROLE_LABELS } from "../utils/hostnameParser";

interface TopologyViewProps {
  devices: SwitchDevice[];
  aiGateway: AiGatewayConfig;
  simulationActive: boolean;
  focusedBuildingCode?: BuildingCode | null;
  onSelectDevice: (deviceId: string) => void;
  isSample: boolean;
}

type TopologyMode = "core" | "all" | "fault" | "scale";
type LayerKey = "router" | "firewall" | "load_balancer" | "switches" | "wlc" | "ap";

interface CanvasNode {
  id: string;
  x: number;
  y: number;
  width: number;
  kind: TopologyGlyphKind;
  title: string;
  subtitle: string;
  status: EffectiveDeviceStatus;
  deviceId?: string;
  cluster?: {
    buildingCode: BuildingCode;
    role?: DeviceRole;
    label: string;
    total: number;
    degraded: number;
    down: number;
  };
  expandableBuilding?: BuildingCode;
  expanded?: boolean;
  hiddenCount?: number;
}

interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  status: EffectiveDeviceStatus;
  dashed?: boolean;
}

const LAYER_FILTERS: Array<{ key: LayerKey; label: string }> = [
  { key: "router", label: "Routers" },
  { key: "firewall", label: "Firewalls" },
  { key: "load_balancer", label: "Load Balancers" },
  { key: "switches", label: "Switches" },
  { key: "wlc", label: "WLCs" },
  { key: "ap", label: "APs" },
];

const SCALE_BUILDING_STATS: Record<
  BuildingCode,
  { switches: number; aps: number; swDown: number; swDeg: number; apDeg: number }
> = {
  nb: { switches: 52, aps: 320, swDown: 0, swDeg: 0, apDeg: 0 },
  sb: { switches: 44, aps: 286, swDown: 0, swDeg: 1, apDeg: 2 },
  nub: { switches: 34, aps: 224, swDown: 1, swDeg: 0, apDeg: 0 },
  eb: { switches: 22, aps: 146, swDown: 0, swDeg: 1, apDeg: 0 },
  gc: { switches: 12, aps: 80, swDown: 0, swDeg: 0, apDeg: 0 },
};

function matchesLayer(role: DeviceRole, enabledLayers: Set<LayerKey>): boolean {
  if (role === "core" || role === "distribution" || role === "access") {
    return enabledLayers.has("switches");
  }
  return enabledLayers.has(role);
}

function worstEffective(statuses: EffectiveDeviceStatus[]): EffectiveDeviceStatus {
  if (statuses.includes("down")) return "down";
  if (statuses.includes("degraded")) return "degraded";
  if (statuses.includes("unreachable")) return "unreachable";
  if (statuses.includes("unknown")) return "unknown";
  return statuses.length > 0 && statuses.every((x) => x === "prepared") ? "prepared" : "up";
}

export function TopologyView({
  devices,
  aiGateway,
  simulationActive,
  focusedBuildingCode,
  onSelectDevice,
  isSample,
}: TopologyViewProps) {
  const [mode, setMode] = useState<TopologyMode>("core");
  const [enabledLayers, setEnabledLayers] = useState<Set<LayerKey>>(
    () => new Set(["router", "firewall", "load_balancer", "switches", "wlc", "ap"]),
  );
  const [expandedBuildings, setExpandedBuildings] = useState<Set<BuildingCode>>(
    () =>
      new Set(
        devices.filter((d) => !["up", "maintenance"].includes(d.effectiveStatus)).map((d) => d.location.buildingCode),
      ),
  );
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () =>
      devices.find((d) => d.effectiveStatus === "down")?.id ??
      devices.find((d) => d.effectiveStatus === "degraded")?.id ??
      devices[0]?.id ??
      "",
  );
  const [selectedCluster, setSelectedCluster] = useState<{
    buildingCode: BuildingCode;
    role?: DeviceRole;
    label: string;
  } | null>(null);
  const [clusterQuery, setClusterQuery] = useState("");
  const [clusterPage, setClusterPage] = useState(1);

  // Pan & Zoom state
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(
    null,
  );

  // Only when a building is opened: a poll must not reset the view the user chose
  useEffect(() => {
    if (!focusedBuildingCode) return;
    setMode("all");
    setExpandedBuildings((prev) => {
      const next = new Set(prev);
      next.add(focusedBuildingCode);
      return next;
    });
    const match =
      devices.find(
        (d) =>
          d.location.buildingCode === focusedBuildingCode &&
          (d.effectiveStatus === "down" || d.effectiveStatus === "degraded"),
      ) ?? devices.find((d) => d.location.buildingCode === focusedBuildingCode);
    if (match) {
      setSelectedCluster(null);
      setSelectedDeviceId(match.id);
    }
  }, [focusedBuildingCode]);

  const faultDevices = useMemo(
    () =>
      devices.filter(
        (d) =>
          d.effectiveStatus === "down" ||
          d.effectiveStatus === "degraded" ||
          d.effectiveStatus === "unreachable",
      ),
    [devices],
  );

  const toggleLayer = (key: LayerKey) => {
    setEnabledLayers((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const toggleBuilding = (code: BuildingCode) => {
    setExpandedBuildings((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const expandFaults = () => {
    const faultBldgs = new Set<BuildingCode>();
    faultDevices.forEach((d) => faultBldgs.add(d.location.buildingCode));
    setExpandedBuildings(faultBldgs);
    if (faultDevices[0]) {
      setSelectedCluster(null);
      setSelectedDeviceId(faultDevices[0].id);
    }
  };

  const collapseAll = () => {
    setExpandedBuildings(new Set());
  };

  const { nodes, edges, canvasWidth, canvasHeight } = useMemo(() => {
    const builtNodes: CanvasNode[] = [];
    const builtEdges: CanvasEdge[] = [];
    const byId = new Map(devices.map((d) => [d.id, d]));

    const W = 1340;
    const centerX = W / 2;
    // Fixed order for the known buildings, then any others found on devices
    const buildingName = new Map(devices.map((d) => [d.location.buildingCode, d.location.building]));
    const known = Object.keys(BUILDING_DIRECTORY) as BuildingCode[];
    const allCodes = [
      ...known.filter((c) => buildingName.has(c)),
      ...[...buildingName.keys()].filter((c) => !known.includes(c)).sort(),
    ];
    const spread = (idx: number, count: number) =>
      centerX + (idx - (count - 1) / 2) * Math.min(480, 1100 / Math.max(1, count));

    const visibleBuildingCodes: BuildingCode[] =
      mode === "fault"
        ? allCodes.filter((code) =>
            devices.some(
              (d) =>
                d.location.buildingCode === code &&
                (d.effectiveStatus === "down" ||
                  d.effectiveStatus === "degraded" ||
                  d.effectiveStatus === "unreachable"),
            ),
          )
        : allCodes;

    // Tier 0: WAN / ISP Cloud
    builtNodes.push({
      id: "wan-isp",
      x: centerX,
      y: 54,
      width: 170,
      kind: "wan",
      title: "ISP / WAN Transit",
      subtitle: "Internet side",
      // Nothing checks the WAN side on a real network
      status: isSample ? "up" : "unknown",
    });

    // Tier 1: Routers
    const routers = devices.filter((d) => d.role === "router" && matchesLayer("router", enabledLayers));
    routers.forEach((r, idx) => {
      const rx = spread(idx, routers.length);
      builtNodes.push({
        id: r.id,
        x: rx,
        y: 144,
        width: 196,
        kind: "router",
        title: r.hostname,
        subtitle: `${r.ip} · ${r.ping.latencyMs ?? "—"}ms`,
        status: r.effectiveStatus,
        deviceId: r.id,
      });
      builtEdges.push({
        id: `wan-${r.id}`,
        from: "wan-isp",
        to: r.id,
        status: r.effectiveStatus,
      });
    });

    // Tier 2: Firewalls + Load Balancers
    const firewalls = devices.filter((d) => d.role === "firewall" && matchesLayer("firewall", enabledLayers));
    firewalls.forEach((fw, idx) => {
      const fx = spread(idx, firewalls.length);
      builtNodes.push({
        id: fw.id,
        x: fx,
        y: 238,
        width: 196,
        kind: "firewall",
        title: fw.hostname,
        subtitle: `${fw.vendor} ${fw.model}`,
        status: fw.effectiveStatus,
        deviceId: fw.id,
      });
      const parentId = fw.uplinkParentId && builtNodes.some((n) => n.id === fw.uplinkParentId)
        ? fw.uplinkParentId
        : "wan-isp";
      builtEdges.push({
        id: `${parentId}-${fw.id}`,
        from: parentId,
        to: fw.id,
        status: fw.effectiveStatus,
      });
    });

    const lbs = devices.filter((d) => d.role === "load_balancer" && matchesLayer("load_balancer", enabledLayers));
    lbs.forEach((lb, idx) => {
      builtNodes.push({
        id: lb.id,
        x: 170 + idx * 210,
        y: 238,
        width: 184,
        kind: "load_balancer",
        title: lb.hostname,
        subtitle: lb.model,
        status: lb.effectiveStatus,
        deviceId: lb.id,
      });
      if (lb.uplinkParentId && builtNodes.some((n) => n.id === lb.uplinkParentId)) {
        builtEdges.push({
          id: `${lb.uplinkParentId}-${lb.id}`,
          from: lb.uplinkParentId,
          to: lb.id,
          status: lb.effectiveStatus,
          dashed: true,
        });
      }
    });

    // Tier 3: Core Switches + WLC
    const cores = devices.filter((d) => d.role === "core" && matchesLayer("core", enabledLayers));
    cores.forEach((c, idx) => {
      const cx = spread(idx, cores.length);
      builtNodes.push({
        id: c.id,
        x: cx,
        y: 334,
        width: 204,
        kind: "core",
        title: c.hostname,
        subtitle: `${c.ip} · ${c.ping.latencyMs !== null ? `${c.ping.latencyMs}ms` : "timeout"}`,
        status: c.effectiveStatus,
        deviceId: c.id,
      });
      const parentId = c.uplinkParentId && builtNodes.some((n) => n.id === c.uplinkParentId)
        ? c.uplinkParentId
        : firewalls[0]?.id ?? routers[0]?.id ?? "wan-isp";
      builtEdges.push({
        id: `${parentId}-${c.id}`,
        from: parentId,
        to: c.id,
        status: c.effectiveStatus,
      });
    });

    if (cores.length === 2) {
      builtEdges.push({
        id: "core-peer-link",
        from: cores[0].id,
        to: cores[1].id,
        status: worstEffective([cores[0].effectiveStatus, cores[1].effectiveStatus]),
        dashed: true,
      });
    }

    const wlcs = devices.filter((d) => d.role === "wlc" && matchesLayer("wlc", enabledLayers));
    wlcs.forEach((wlc, idx) => {
      builtNodes.push({
        id: wlc.id,
        x: W - 165 - idx * 200,
        y: 334,
        width: 196,
        kind: "wlc",
        title: wlc.hostname,
        subtitle: wlc.model,
        status: wlc.effectiveStatus,
        deviceId: wlc.id,
      });
      if (wlc.uplinkParentId && builtNodes.some((n) => n.id === wlc.uplinkParentId)) {
        builtEdges.push({
          id: `${wlc.uplinkParentId}-${wlc.id}`,
          from: wlc.uplinkParentId,
          to: wlc.id,
          status: wlc.effectiveStatus,
          dashed: true,
        });
      }
    });

    // Tier 4: Building Columns (Collapsed Cluster OR Expanded Children)
    const bldgCodes = visibleBuildingCodes;
    const spacing = Math.min(254, (W - 88) / Math.max(1, bldgCodes.length));
    const startX = centerX - ((bldgCodes.length - 1) * spacing) / 2;
    let maxY = 460;

    bldgCodes.forEach((code, bIdx) => {
      const bx = startX + bIdx * spacing;
      const bDevs = devices.filter(
        (d) =>
          d.location.buildingCode === code &&
          d.role !== "router" &&
          d.role !== "firewall" &&
          d.role !== "load_balancer" &&
          d.role !== "core" &&
          d.role !== "wlc" &&
          matchesLayer(d.role, enabledLayers),
      );

      const scaleStat = SCALE_BUILDING_STATS[code] ?? { switches: 0, aps: 0, swDown: 0, swDeg: 0, apDeg: 0 };
      const bStatus: EffectiveDeviceStatus =
        mode === "scale"
          ? scaleStat.swDown > 0
            ? "down"
            : scaleStat.swDeg > 0 || scaleStat.apDeg > 0
              ? "degraded"
              : "up"
          : worstEffective(bDevs.map((d) => d.effectiveStatus));

      const isExpanded =
        mode === "all" || (mode === "fault" && bStatus !== "up") || expandedBuildings.has(code);

      const clusterId = `bldg-${code}`;
      const coreParent =
        cores.find((c) => bDevs.some((d) => d.uplinkParentId === c.id))?.id ??
        cores[0]?.id ??
        "wan-isp";

      const totalLabel =
        mode === "scale"
          ? `${scaleStat.switches} SW · ${scaleStat.aps} AP`
          : `${bDevs.length} devices`;

      builtNodes.push({
        id: clusterId,
        x: bx,
        y: 448,
        width: 224,
        kind: "cluster",
        title: buildingName.get(code) ?? code,
        subtitle: totalLabel,
        status: bStatus,
        expandableBuilding: code,
        expanded: isExpanded,
        hiddenCount: isExpanded ? 0 : bDevs.length,
        cluster:
          mode === "scale"
            ? {
                buildingCode: code,
                label: buildingName.get(code) ?? code,
                total: scaleStat.switches + scaleStat.aps,
                degraded: scaleStat.swDeg + scaleStat.apDeg,
                down: scaleStat.swDown,
              }
            : undefined,
      });

      if (builtNodes.some((n) => n.id === coreParent)) {
        builtEdges.push({
          id: `${coreParent}-${clusterId}`,
          from: coreParent,
          to: clusterId,
          status: bStatus,
        });
      }

      if (isExpanded) {
        if (mode === "scale") {
          // Aggregated Switch Stack + AP Group Summary nodes so 1,200+ stay crisp!
          const swId = `scale-sw-${code}`;
          const apId = `scale-ap-${code}`;
          builtNodes.push({
            id: swId,
            x: bx,
            y: 552,
            width: 192,
            kind: "access",
            title: `${code.toUpperCase()} Switch Stack`,
            subtitle: `${scaleStat.switches} nodes${scaleStat.swDown > 0 ? ` · ${scaleStat.swDown} down` : scaleStat.swDeg > 0 ? ` · ${scaleStat.swDeg} deg` : " · healthy"}`,
            status: scaleStat.swDown > 0 ? "down" : scaleStat.swDeg > 0 ? "degraded" : "up",
            cluster: {
              buildingCode: code,
              role: "access",
              label: `${buildingName.get(code) ?? code} Switches`,
              total: scaleStat.switches,
              degraded: scaleStat.swDeg,
              down: scaleStat.swDown,
            },
          });
          builtEdges.push({
            id: `${clusterId}-${swId}`,
            from: clusterId,
            to: swId,
            status: scaleStat.swDown > 0 ? "down" : scaleStat.swDeg > 0 ? "degraded" : "up",
          });
          maxY = Math.max(maxY, 610);

          if (enabledLayers.has("ap")) {
            builtNodes.push({
              id: apId,
              x: bx,
              y: 644,
              width: 192,
              kind: "ap",
              title: `${code.toUpperCase()} Wireless APs`,
              subtitle: `${scaleStat.aps} APs${scaleStat.apDeg > 0 ? ` · ${scaleStat.apDeg} deg` : " · healthy"}`,
              status: scaleStat.apDeg > 0 ? "degraded" : "up",
              cluster: {
                buildingCode: code,
                role: "ap",
                label: `${buildingName.get(code) ?? code} APs`,
                total: scaleStat.aps,
                degraded: scaleStat.apDeg,
                down: 0,
              },
            });
            builtEdges.push({
              id: `${swId}-${apId}`,
              from: swId,
              to: apId,
              status: scaleStat.apDeg > 0 ? "degraded" : "up",
              dashed: true,
            });
            maxY = Math.max(maxY, 704);
          }
        } else {
          // Real individual switches & APs inside this building
          const listToShow =
            mode === "fault"
              ? bDevs.filter((d) => d.effectiveStatus !== "up" && d.effectiveStatus !== "maintenance")
              : bDevs;
          let prevId = clusterId;
          listToShow.forEach((d, idx) => {
            const ny = 550 + idx * 84;
            builtNodes.push({
              id: d.id,
              x: bx,
              y: ny,
              width: 214,
              kind: d.role,
              title: d.hostname,
              subtitle:
                d.role === "ap"
                  ? `Access point · ${d.ping.latencyMs ?? "—"}ms`
                  : `${ROLE_LABELS[d.role]} · ${d.ping.latencyMs !== null ? `${d.ping.latencyMs}ms` : "timeout"}`,
              status: d.effectiveStatus,
              deviceId: d.id,
            });
            const parentInCol =
              d.uplinkParentId && listToShow.some((x) => x.id === d.uplinkParentId)
                ? d.uplinkParentId
                : prevId === clusterId || idx === 0
                  ? clusterId
                  : byId.get(d.uplinkParentId ?? "")?.location.buildingCode === code
                    ? clusterId
                    : clusterId;
            builtEdges.push({
              id: `${parentInCol}-${d.id}`,
              from: parentInCol,
              to: d.id,
              status: d.effectiveStatus,
              dashed: d.role === "ap",
            });
            prevId = d.id;
            maxY = Math.max(maxY, ny + 62);
          });
        }
      }
    });

    return { nodes: builtNodes, edges: builtEdges, canvasWidth: W, canvasHeight: Math.max(540, maxY + 32) };
  }, [devices, mode, enabledLayers, expandedBuildings]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const clusterMembers = useMemo(() => {
    if (!selectedCluster) return null;
    return getRuntimeScaleClusterMembers({
      buildingCode: selectedCluster.buildingCode,
      role: selectedCluster.role,
      query: clusterQuery,
      page: clusterPage,
      pageSize: 10,
    });
  }, [selectedCluster, clusterQuery, clusterPage]);

  const handleMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, originX: pan.x, originY: pan.y };
  };

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setPan({
      x: dragRef.current.originX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.originY + (e.clientY - dragRef.current.startY),
    });
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom((z) => Math.max(0.55, Math.min(1.6, Number((z + (e.deltaY > 0 ? -0.1 : 0.1)).toFixed(2)))));
  };

  const resetView = () => {
    setPan({ x: 0, y: 0 });
    setZoom(1);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Mode Toggle */}
          <div className="inline-flex flex-wrap rounded-md border border-[#d7d7db] bg-[#e9e9eb] p-0.5 text-xs">
            {(
              [
                ["core", "Campus Core"],
                ["all", "All Active"],
                ["fault", "Fault Path"],
                ["scale", "Simulate 1,200+"],
              ] as Array<[TopologyMode, string]>
            ).filter(([id]) => id !== "scale" || isSample).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMode(id);
                  if (id === "scale") {
                    setSelectedCluster({
                      buildingCode: "sb",
                      role: "ap",
                      label: "South Building APs",
                    });
                  } else {
                    setSelectedCluster(null);
                  }
                }}
                className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  mode === id
                    ? "bg-[#21201e] text-white font-semibold"
                    : "text-[#54514b] hover:text-[#21201e]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Expand / Collapse + Zoom */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={expandFaults}
              className="inline-flex items-center gap-1 rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2.5 py-1 text-[11px] font-medium text-[#21201e] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
            >
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
              <span>Expand Faults</span>
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="inline-flex items-center gap-1 rounded-md border border-[#d7d7db] bg-[#ffffff] px-2.5 py-1 text-[11px] font-medium text-[#54514b] hover:text-[#21201e] hover:bg-[#e9e9eb] transition-colors whitespace-nowrap"
            >
              <Minimize2 className="h-3 w-3" aria-hidden="true" />
              <span>Collapse</span>
            </button>
            <div className="ml-1 inline-flex items-center rounded-md border border-[#d7d7db] bg-[#ffffff] divide-x divide-[#d7d7db]">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
                aria-label="Zoom out"
                className="p-1.5 text-[#54514b] hover:bg-[#e9e9eb]"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="px-2 font-mono text-[10px] tabular-nums text-[#21201e]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                aria-label="Zoom in"
                className="p-1.5 text-[#54514b] hover:bg-[#e9e9eb]"
              >
                <Plus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={resetView}
                aria-label="Reset pan and zoom"
                className="p-1.5 text-[#54514b] hover:bg-[#e9e9eb]"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Layer filter chips + fault jump pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#d7d7db]/70">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6e6a62] mr-1">
              <Layers className="h-3 w-3" aria-hidden="true" />
              Layers:
            </span>
            {LAYER_FILTERS.map((lf) => {
              const active = enabledLayers.has(lf.key);
              return (
                <button
                  key={lf.key}
                  type="button"
                  onClick={() => toggleLayer(lf.key)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "border-[#21201e] bg-[#21201e] text-[#ffffff]"
                      : "border-[#d7d7db] bg-[#f0f0f1] text-[#6e6a62] hover:text-[#21201e]"
                  }`}
                >
                  {lf.label}
                </button>
              );
            })}
          </div>

          {faultDevices.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {faultDevices.slice(0, 3).map((fd) => (
                <button
                  key={fd.id}
                  type="button"
                  onClick={() => {
                    setExpandedBuildings((prev) => new Set(prev).add(fd.location.buildingCode));
                    setSelectedCluster(null);
                    setSelectedDeviceId(fd.id);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium transition-colors whitespace-nowrap ${
                    fd.effectiveStatus === "down"
                      ? "border-red-200 bg-red-50 text-red-800 hover:bg-red-100"
                      : "border-amber-200 bg-amber-50 text-[#b45309] hover:bg-amber-100"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      fd.effectiveStatus === "down" ? "bg-[#dc2626]" : "bg-[#d97706]"
                    }`}
                  />
                  {fd.hostname}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Split: Drafting Canvas + Side Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onWheel={handleWheel}
          className="xl:col-span-8 relative rounded-lg border border-[#c4c4ca] bg-[#f0f0f1] overflow-hidden h-[640px] cursor-grab active:cursor-grabbing select-none"
        >
          {simulationActive && (
            <div className="absolute top-3 left-3 z-20 rounded-md border border-red-300 bg-red-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-red-800 shadow-xs">
              Core Drop Simulation Active
            </div>
          )}

          <div
            className="absolute inset-0 flex items-start justify-center pt-4"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: "top center",
              transition: dragRef.current ? "none" : "transform 160ms ease-out",
            }}
          >
            <div
              className="relative shrink-0"
              style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px` }}
            >
              {/* SVG Edges */}
              <svg
                width={canvasWidth}
                height={canvasHeight}
                className="pointer-events-none absolute inset-0"
                aria-hidden="true"
              >
                {edges.map((edge) => {
                  const a = nodeMap.get(edge.from);
                  const b = nodeMap.get(edge.to);
                  if (!a || !b) return null;
                  const sameRow = Math.abs(a.y - b.y) < 16;
                  const stroke =
                    edge.status === "down"
                      ? "#dc2626"
                      : edge.status === "degraded"
                        ? "#d97706"
                        : edge.status === "unreachable"
                          ? "#a8a29e"
                          : "#21201e";
                  const d = sameRow
                    ? `M ${a.x} ${a.y} L ${b.x} ${b.y}`
                    : `M ${a.x} ${a.y + 24} C ${a.x} ${(a.y + b.y) / 2}, ${b.x} ${(a.y + b.y) / 2}, ${b.x} ${b.y - 24}`;
                  const midX = (a.x + b.x) / 2;
                  const midY = (a.y + b.y) / 2;
                  return (
                    <g key={edge.id}>
                      <path
                        d={d}
                        fill="none"
                        stroke={stroke}
                        strokeOpacity={edge.status === "up" ? 0.25 : 0.72}
                        strokeWidth={edge.status === "down" ? 2.2 : 1.5}
                      />
                      <path
                        d={d}
                        fill="none"
                        stroke={edge.status === "up" ? "#059669" : stroke}
                        strokeOpacity={edge.status === "down" ? 0.92 : edge.dashed ? 0.65 : 0.48}
                        strokeWidth={edge.status === "degraded" ? 2 : 1.45}
                        className={
                          edge.status === "unreachable"
                            ? ""
                            : edge.status === "down"
                              ? "nodeus-link-fault" : "nodeus-dash"
                        }
                      />
                      {edge.status === "down" && (
                        <g transform={`translate(${midX}, ${midY})`}>
                          <circle r="8" fill="#fef2f2" stroke="#dc2626" strokeWidth="1.5" />
                          <path d="M-3 -3 L3 3 M3 -3 L-3 3" stroke="#dc2626" strokeWidth="1.5" strokeLinecap="round" />
                        </g>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Hardware Node Cards */}
              {nodes.map((node) => {
                const isSelected = node.deviceId
                  ? selectedDeviceId === node.deviceId && !selectedCluster
                  : node.cluster
                    ? selectedCluster?.buildingCode === node.cluster.buildingCode &&
                      selectedCluster?.role === node.cluster.role
                    : false;

                const borderCls = isSelected
                  ? "border-[#21201e] ring-2 ring-[#fcbd1c]/50 bg-[#ffffff] shadow-md"
                  : node.status === "down"
                    ? "border-red-300 bg-red-50/90 hover:border-red-400"
                    : node.status === "degraded"
                      ? "border-[#c4c4ca] bg-amber-50/85 hover:border-[#d97706]"
                      : node.status === "unreachable"
                        ? "border-[#c4c4ca] bg-[#e9e9eb]/90 opacity-80"
                        : "border-[#c4c4ca] bg-[#ffffff] hover:border-[#21201e]/50";

                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => {
                      if (node.expandableBuilding) {
                        toggleBuilding(node.expandableBuilding);
                        if (node.cluster) {
                          setSelectedCluster({
                            buildingCode: node.cluster.buildingCode,
                            role: node.cluster.role,
                            label: node.cluster.label,
                          });
                          setClusterPage(1);
                        }
                        return;
                      }
                      if (node.cluster) {
                        setSelectedCluster({
                          buildingCode: node.cluster.buildingCode,
                          role: node.cluster.role,
                          label: node.cluster.label,
                        });
                        setClusterPage(1);
                        return;
                      }
                      if (node.deviceId) {
                        setSelectedCluster(null);
                        setSelectedDeviceId(node.deviceId);
                      }
                    }}
                    style={{
                      left: `${node.x}px`,
                      top: `${node.y}px`,
                      width: `${node.width}px`,
                      transform: "translate(-50%, -50%)",
                    }}
                    title={node.title}
                    className={`absolute rounded-lg border px-2.5 py-2 text-left transition-colors flex items-center gap-2.5 shadow-2xs ${borderCls}`}
                  >
                    <NetworkDeviceIcon
                      kind={node.kind}
                      status={node.status}
                      size={28}
                      selected={isSelected}
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`font-mono text-[11px] font-semibold text-[#21201e] leading-tight ${
                          node.kind === "cluster"
                            ? "font-sans text-[11.5px] whitespace-normal break-words"
                            : "truncate"
                        }`}
                      >
                        {node.title}
                      </p>
                      <p className="font-mono text-[10px] text-[#54514b] truncate mt-0.5 leading-tight">
                        {node.subtitle}
                      </p>
                    </div>
                    {node.expandableBuilding && (
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold shrink-0 ${
                          node.expanded
                            ? "bg-[#21201e] text-[#ffffff]"
                            : "bg-[#21201e] text-white"
                        }`}
                      >
                        {node.expanded ? "−" : `+${node.hiddenCount || ""}`}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Corner Minimap Hint */}
          <div className="pointer-events-none absolute bottom-3 right-3 rounded-md border border-[#c4c4ca] bg-[#ffffff]/90 backdrop-blur-xs px-2.5 py-1.5 font-mono text-[10px] text-[#54514b] flex items-center gap-3">
            <span>{nodes.length} rendered</span>
            <span className="text-[#c4c4ca]">·</span>
            <span>Drag to pan · Ctrl+Scroll zoom</span>
          </div>
        </div>

        {/* Sticky Right Panel: Cluster Browser OR Reachability Trace */}
        <div className="xl:col-span-4 lg:sticky lg:top-4 self-start">
          {selectedCluster && clusterMembers ? (
            <div className="rounded-lg border border-[#d7d7db] bg-[#ffffff] nodeus-card-depth overflow-hidden shadow-xs">
              <div className="border-b border-[#d7d7db] px-4 py-3 bg-[#e9e9eb]/60 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#21201e] truncate">
                    {selectedCluster.label}
                  </h3>
                  <p className="font-mono text-[11px] text-[#54514b]">
                    {clusterMembers.total} total · {clusterMembers.upCount} up ·{" "}
                    {clusterMembers.degradedCount} deg · {clusterMembers.downCount} down
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCluster(null)}
                  className="rounded-md border border-[#c4c4ca] bg-[#ffffff] px-2 py-1 text-[11px] font-medium text-[#21201e] hover:bg-[#e9e9eb]"
                >
                  Trace
                </button>
              </div>

              <div className="p-3.5 space-y-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#6e6a62]" />
                  <input
                    type="search"
                    value={clusterQuery}
                    onChange={(e) => {
                      setClusterQuery(e.target.value);
                      setClusterPage(1);
                    }}
                    placeholder="Filter hostname, IP, room..."
                    className="w-full rounded-md border border-[#d7d7db] bg-[#f0f0f1] pl-8 pr-3 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/35"
                  />
                </div>

                <div className="divide-y divide-[#d7d7db]/70 border border-[#d7d7db] rounded-md overflow-hidden max-h-[380px] overflow-y-auto">
                  {clusterMembers.items.map((m) => (
                    <div
                      key={m.hostname}
                      className="px-3 py-2 flex items-center justify-between gap-2 bg-[#ffffff] hover:bg-[#e9e9eb]/45 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] font-semibold text-[#21201e] truncate">
                          {m.hostname}
                        </p>
                        <p className="font-mono text-[10px] text-[#6e6a62] truncate">
                          {m.ip} · {floorShort(m.floor)} · {m.room}
                          {m.clients !== undefined ? ` · ${m.clients} clients` : ""}
                        </p>
                      </div>
                      <StatusLabel status={m.status} compact />
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono text-[#54514b]">
                  <span>
                    Page {clusterMembers.page} of{" "}
                    {Math.max(1, Math.ceil(clusterMembers.total / clusterMembers.pageSize))}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={clusterPage <= 1}
                      onClick={() => setClusterPage((p) => Math.max(1, p - 1))}
                      className="rounded border border-[#d7d7db] p-1 hover:bg-[#e9e9eb] disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={
                        clusterPage >=
                        Math.ceil(clusterMembers.total / clusterMembers.pageSize)
                      }
                      onClick={() => setClusterPage((p) => p + 1)}
                      className="rounded border border-[#d7d7db] p-1 hover:bg-[#e9e9eb] disabled:opacity-40"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : selectedDeviceId ? (
            <UnreachableTracePanel
              deviceId={selectedDeviceId}
              aiGateway={aiGateway}
              onInspectDevice={onSelectDevice}
              compact
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
