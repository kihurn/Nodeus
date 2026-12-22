import { useMemo } from "react";
import type {
  BuildingCode,
  BuildingHealthSummary,
  DeviceStatus,
  SwitchDevice,
} from "../types/nodeus";

interface TopologyMiniPreviewProps {
  devices: SwitchDevice[];
  buildings: BuildingHealthSummary[];
  onOpenTopology: () => void;
  onSelectBuilding: (buildingCode: BuildingCode) => void;
}

const SHORT_BUILDING_LABEL: Record<BuildingCode, string> = {
  nb: "North",
  sb: "South",
  nub: "University",
  eb: "East",
  gc: "Graduate Ctr",
};

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const midY = (y1 + y2) / 2;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${midY.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

function statusStroke(status: DeviceStatus): string {
  if (status === "down") return "#dc2626";
  if (status === "degraded") return "#d97706";
  return "#059669";
}

function edgeColor(status: DeviceStatus): string {
  if (status === "down") return "#fca5a5";
  if (status === "degraded") return "#fcd34d";
  return "#c4c4ca";
}

export function TopologyMiniPreview({
  devices,
  buildings,
  onOpenTopology,
  onSelectBuilding,
}: TopologyMiniPreviewProps) {
  const width = 760;
  const height = 278;
  const centerX = width / 2;

  const { wanY, coreNodes, buildingNodes } = useMemo(() => {
    const cores = devices.filter((d) => d.role === "core");
    const activeCores = cores.length > 0 ? cores.slice(0, 2) : devices.slice(0, 2);

    const coreY = 104;
    const coreSpacing = activeCores.length === 1 ? 0 : 210;
    const coreItems = activeCores.map((dev, idx) => {
      const offset = activeCores.length === 1 ? 0 : (idx === 0 ? -0.5 : 0.5) * coreSpacing;
      return {
        id: dev.id,
        hostname: dev.hostname,
        ip: dev.ip,
        buildingCode: dev.location.buildingCode,
        status: (dev.effectiveStatus === "down"
          ? "down"
          : dev.effectiveStatus === "degraded"
            ? "degraded"
            : "up") as DeviceStatus,
        x: centerX + offset,
        y: coreY,
      };
    });

    const bCount = Math.max(1, buildings.length);
    const padX = 78;
    const usableW = width - padX * 2;
    const step = bCount === 1 ? 0 : usableW / (bCount - 1);
    const bY = 208;

    const bItems = buildings.map((b, idx) => {
      const devCount = devices.filter((d) => d.location.buildingCode === b.buildingCode).length;
      const total = devCount > 0 ? devCount : b.floors.reduce((s, f) => s + f.deviceCount, 0);
      const x = bCount === 1 ? centerX : padX + idx * step;
      // Pick closest core for clean bezier routing
      let parent = coreItems[0];
      if (coreItems.length > 1) {
        const match = coreItems.find((c) => c.buildingCode === b.buildingCode);
        if (match) {
          parent = match;
        } else {
          parent = idx < bCount / 2 ? coreItems[0] : coreItems[1];
        }
      }
      return {
        code: b.buildingCode,
        label: SHORT_BUILDING_LABEL[b.buildingCode] ?? b.building,
        fullName: b.building,
        count: total,
        status: b.status,
        x,
        y: bY,
        parentX: parent?.x ?? centerX,
        parentY: (parent?.y ?? coreY) + 21,
      };
    });

    return {
      wanY: 32,
      coreNodes: coreItems,
      buildingNodes: bItems,
    };
  }, [devices, buildings]);

  const wanStatus: DeviceStatus = coreNodes.some((c) => c.status === "down")
    ? "degraded"
    : "up";

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpenTopology}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpenTopology();
        }
      }}
      aria-label="Campus Topology preview — click to open full topology"
      className="group relative w-full overflow-hidden rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label="Hierarchical campus network topology diagram"
      >
        {/* Subtle horizontal tier guides */}
        <line x1={28} y1={wanY} x2={width - 28} y2={wanY} stroke="#e9e9eb" strokeWidth={1} />
        <line x1={28} y1={104} x2={width - 28} y2={104} stroke="#e9e9eb" strokeWidth={1} />
        <line x1={28} y1={208} x2={width - 28} y2={208} stroke="#e9e9eb" strokeWidth={1} />

        {/* Edges: ISP/WAN -> Core */}
        {coreNodes.map((core) => {
          const d = bezierPath(centerX, wanY + 18, core.x, core.y - 21);
          return (
            <g key={`wan-${core.id}`}>
              <path
                d={d}
                fill="none"
                stroke={edgeColor(core.status)}
                strokeWidth={core.status === "down" ? 1.8 : 1.4}
              />
              <path
                d={d}
                fill="none"
                stroke={statusStroke(core.status)}
                strokeOpacity={core.status === "up" ? 0.42 : 0.78}
                strokeWidth={core.status === "down" ? 1.8 : 1.45}
                className={
                  core.status === "down"
                    ? "nodeus-link-fault"
                    : core.status === "degraded"
                      ? "nodeus-flow-dash-slow"
                      : "nodeus-flow-dash"
                }
              />
            </g>
          );
        })}

        {/* Inter-core peer link */}
        {coreNodes.length === 2 && (
          <line
            x1={coreNodes[0].x + 76}
            y1={coreNodes[0].y}
            x2={coreNodes[1].x - 76}
            y2={coreNodes[1].y}
            stroke="#c4c4ca"
            strokeWidth={1.35}
            className="nodeus-flow-dash-slow"
          />
        )}

        {/* Edges: Core -> Buildings */}
        {buildingNodes.map((b) => {
          const d = bezierPath(b.parentX, b.parentY, b.x, b.y - 26);
          return (
            <g key={`b-edge-${b.code}`}>
              <path
                d={d}
                fill="none"
                stroke={edgeColor(b.status)}
                strokeWidth={b.status === "down" ? 1.8 : b.status === "degraded" ? 1.6 : 1.35}
              />
              <path
                d={d}
                fill="none"
                stroke={statusStroke(b.status)}
                strokeOpacity={b.status === "up" ? 0.36 : 0.8}
                strokeWidth={b.status === "down" ? 1.8 : 1.4}
                className={
                  b.status === "down"
                    ? "nodeus-link-fault"
                    : b.status === "degraded"
                      ? "nodeus-flow-dash-slow"
                      : "nodeus-flow-dash"
                }
              />
            </g>
          );
        })}

        {/* Tier 0: ISP / WAN node */}
        <g transform={`translate(${centerX - 64}, ${wanY - 18})`}>
          <rect
            width={128}
            height={36}
            rx={18}
            fill="#ffffff"
            stroke="#c4c4ca"
            strokeWidth={1.3}
          />
          <circle
            cx={20}
            cy={18}
            r={3.5}
            fill={statusStroke(wanStatus)}
            className={wanStatus === "degraded" ? "nodeus-svg-warn-breath" : "nodeus-svg-ping-up"}
          />
          <circle cx={20} cy={18} r={3.5} fill={statusStroke(wanStatus)} />
          <text
            x={32}
            y={22}
            fill="#21201e"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
          >
            ISP / WAN
          </text>
        </g>

        {/* Tier 1: Core Switches */}
        {coreNodes.map((core) => {
          const isDown = core.status === "down";
          const isDeg = core.status === "degraded";
          return (
            <g
              key={core.id}
              transform={`translate(${core.x - 86}, ${core.y - 21})`}
            >
              <rect
                width={172}
                height={42}
                rx={10}
                fill="#ffffff"
                stroke={isDown ? "#dc2626" : isDeg ? "#d97706" : "#c4c4ca"}
                strokeWidth={isDown || isDeg ? 1.6 : 1.25}
              />
              <circle
                cx={16}
                cy={21}
                r={3.5}
                fill={statusStroke(core.status)}
                className={
                  isDown
                    ? "nodeus-svg-ping-down"
                    : isDeg
                      ? "nodeus-svg-warn-breath"
                      : "nodeus-svg-ping-up"
                }
              />
              <circle
                cx={16}
                cy={21}
                r={3.5}
                fill={statusStroke(core.status)}
              />
              <text
                x={27}
                y={18}
                fill="#21201e"
                fontSize="10.5"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                {core.hostname}
              </text>
              <text
                x={27}
                y={32}
                fill="#6e6a62"
                fontSize="9.5"
                fontFamily="JetBrains Mono, monospace"
              >
                {core.ip} · Core
              </text>
            </g>
          );
        })}

        {/* Tier 2: Building Nodes (clickable to focus Topology) */}
        {buildingNodes.map((b) => {
          const isDown = b.status === "down";
          const isDeg = b.status === "degraded";
          const cardW = 140;
          const cardH = 54;
          return (
            <g
              key={b.code}
              transform={`translate(${b.x - cardW / 2}, ${b.y - cardH / 2})`}
              className="cursor-pointer transition-opacity hover:opacity-85"
              onClick={(e) => {
                e.stopPropagation();
                onSelectBuilding(b.code);
              }}
              role="button"
              tabIndex={0}
              aria-label={`${b.fullName}: ${b.count} devices, status ${b.status}`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectBuilding(b.code);
                }
              }}
            >
              <rect
                width={cardW}
                height={cardH}
                rx={10}
                fill={isDown ? "#fef2f2" : isDeg ? "#fffbeb" : "#ffffff"}
                stroke={isDown ? "#dc2626" : isDeg ? "#d97706" : "#c4c4ca"}
                strokeWidth={isDown ? 1.6 : 1.25}
              />

              {/* Status indicator with distinct animation */}
              {isDown ? (
                <g transform="translate(14, 17)">
                  <circle cx={0} cy={0} r={3.5} fill="#dc2626" className="nodeus-svg-ping-down" />
                  <path
                    d="M0 -6 L5.5 4.5 L-5.5 4.5 Z"
                    fill="#fef2f2"
                    stroke="#dc2626"
                    strokeWidth={1.4}
                    strokeLinejoin="round"
                  />
                  <line x1={0} y1={-2.5} x2={0} y2={1} stroke="#dc2626" strokeWidth={1.3} />
                  <circle cx={0} cy={3} r={0.7} fill="#dc2626" />
                </g>
              ) : isDeg ? (
                <g>
                  <circle cx={14} cy={18} r={6.5} fill="rgba(217, 119, 6, 0.22)" className="nodeus-svg-warn-breath" />
                  <circle cx={14} cy={18} r={3} fill="#d97706" />
                </g>
              ) : (
                <g>
                  <circle cx={14} cy={18} r={3} fill="#059669" className="nodeus-svg-ping-up" />
                  <circle cx={14} cy={18} r={3} fill="#059669" />
                </g>
              )}

              <text
                x={25}
                y={22}
                fill="#21201e"
                fontSize="11.5"
                fontWeight="600"
                fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
              >
                {b.label}
              </text>
              <text
                x={12}
                y={40}
                fill={isDown ? "#b91c1c" : isDeg ? "#b45309" : "#6e6a62"}
                fontSize="9.5"
                fontFamily="JetBrains Mono, monospace"
              >
                {b.count} {b.count === 1 ? "node" : "nodes"} ·{" "}
                {isDown ? "down" : isDeg ? "degraded" : "up"}
              </text>
            </g>
          );
        })}

        {/* Quiet tier labels on bottom */}
        <text
          x={centerX}
          y={height - 10}
          textAnchor="middle"
          fill="#b0aca5"
          fontSize="10"
          fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
          className="transition-opacity duration-150 opacity-0 group-hover:opacity-100"
        >
          Click to inspect topology
        </text>
      </svg>
    </div>
  );
}
