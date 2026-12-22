import { useState, type MouseEvent } from "react";
import type {
  CampusLatencyPoint,
  CampusLogEntry,
  DeviceRole,
  DeviceStatus,
  FleetRoleSummary,
  PingSamplePoint,
  SshInterfaceRow,
} from "../types/nodeus";
import { formatClock } from "../utils/time";

interface MiniRttSparklineProps {
  points: PingSamplePoint[];
  status: DeviceStatus;
}

export function MiniRttSparkline({ points, status }: MiniRttSparklineProps) {
  const width = 88;
  const height = 22;
  const pad = 2;

  const valid = points.map((p) => p.latencyMs).filter((v): v is number => v !== null);
  const maxVal = Math.max(10, ...valid);
  const minVal = Math.min(0, ...valid);
  const range = Math.max(1, maxVal - minVal);
  const stepX = (width - pad * 2) / Math.max(1, points.length - 1);

  const segments: string[] = [];
  let currentPath = "";
  points.forEach((pt, idx) => {
    const x = pad + idx * stepX;
    if (pt.latencyMs === null) {
      if (currentPath) {
        segments.push(currentPath);
        currentPath = "";
      }
      return;
    }
    const norm = (pt.latencyMs - minVal) / range;
    const y = height - pad - norm * (height - pad * 2);
    currentPath += currentPath
      ? ` L ${x.toFixed(1)} ${y.toFixed(1)}`
      : `M ${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  if (currentPath) segments.push(currentPath);

  const stroke =
    status === "down" ? "#dc2626" : status === "degraded" ? "#d97706" : "#059669";

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      {points.map((pt, idx) =>
        pt.latencyMs === null ? (
          <rect
            key={pt.ts}
            x={pad + idx * stepX - 1}
            y={4}
            width={2}
            height={height - 8}
            rx={0.5}
            fill="rgba(220, 38, 38, 0.35)"
          />
        ) : null,
      )}
      {segments.map((d, idx) => (
        <path
          key={idx}
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="nodeus-live-line"
        />
      ))}
    </svg>
  );
}

interface CampusLatencyAreaChartProps {
  points: CampusLatencyPoint[];
  compact?: boolean;
}

export function CampusLatencyAreaChart({
  points,
  compact = false,
}: CampusLatencyAreaChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = compact ? 340 : 620;
  const height = compact ? 228 : 168;
  const padLeft = compact ? 34 : 42;
  const padRight = compact ? 10 : 16;
  const padTop = compact ? 16 : 18;
  const padBottom = compact ? 26 : 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(15, ...points.map((p) => p.p95RttMs));
  const yMax = Math.ceil((maxVal * 1.15) / 10) * 10;
  const stepX = plotW / Math.max(1, points.length - 1);

  const avgPath = points
    .map((pt, idx) => {
      const x = padLeft + idx * stepX;
      const y = padTop + plotH - (pt.avgRttMs / yMax) * plotH;
      return `${idx === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  const p95Path = points
    .map((pt, idx) => {
      const x = padLeft + idx * stepX;
      const y = padTop + plotH - (pt.p95RttMs / yMax) * plotH;
      return `${idx === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  const avgArea = `${avgPath} L ${(padLeft + plotW).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${padLeft} ${(padTop + plotH).toFixed(1)} Z`;

  const handleMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    if (!points.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * width;
    const clampedX = Math.max(padLeft, Math.min(width - padRight, svgX));
    const idx = Math.round((clampedX - padLeft) / stepX);
    setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)));
  };

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const hoveredX = hoverIdx !== null ? padLeft + hoverIdx * stepX : 0;

  const midIdx = Math.floor((points.length - 1) / 2);

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={`w-full select-none cursor-crosshair ${compact ? "h-[228px]" : "h-[168px]"}`}
        role="img"
        aria-label="24-hour campus latency and packet loss trend"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="nodeusGoldFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fcbd1c" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#fcbd1c" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((t) => {
          const y = padTop + plotH - t * plotH;
          const val = Math.round(yMax * t);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#e5e5e7"
                strokeWidth={1}
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                fill="#6e6a62"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {val}ms
              </text>
            </g>
          );
        })}

        {/* Loss tick dots along baseline */}
        {points.map((pt, idx) =>
          pt.lossPct > 0 ? (
            <circle
              key={pt.ts}
              cx={padLeft + idx * stepX}
              cy={padTop + plotH - 3}
              r={compact ? 2.1 : 2.5}
              fill="#dc2626"
              opacity={0.7}
            />
          ) : null,
        )}

        <path d={avgArea} fill="url(#nodeusGoldFill)" className="nodeus-live-line" />
        <path
          d={p95Path}
          fill="none"
          stroke="#21201e"
          strokeWidth={compact ? 1.2 : 1.35}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="nodeus-live-line"
        />
        <path
          d={avgPath}
          fill="none"
          stroke="#fcbd1c"
          strokeWidth={compact ? 2 : 2.15}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="nodeus-live-line"
        />

        {/* Pulsing live trailing beacon at latest sample */}
        {points.length > 0 && (() => {
          const lastIdx = points.length - 1;
          const lastPt = points[lastIdx];
          const lx = padLeft + lastIdx * stepX;
          const lyAvg = padTop + plotH - (lastPt.avgRttMs / yMax) * plotH;
          const lyP95 = padTop + plotH - (lastPt.p95RttMs / yMax) * plotH;
          return (
            <g pointerEvents="none">
              <circle
                cx={lx}
                cy={lyAvg}
                r={4.2}
                fill="#fcbd1c"
                fillOpacity={0.55}
                className="nodeus-live-beacon"
              />
              <circle
                cx={lx}
                cy={lyAvg}
                r={3.2}
                fill="#fcbd1c"
                stroke="#21201e"
                strokeWidth={1.2}
              />
              <circle
                cx={lx}
                cy={lyP95}
                r={2.5}
                fill="#ffffff"
                stroke="#21201e"
                strokeWidth={1.3}
              />
            </g>
          );
        })()}

        {compact ? (
          <>
            <text
              x={padLeft}
              y={height - 6}
              textAnchor="start"
              fill="#6e6a62"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {points[0]?.label ?? "01:00"}
            </text>
            <text
              x={padLeft + midIdx * stepX}
              y={height - 6}
              textAnchor="middle"
              fill="#6e6a62"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {points[midIdx]?.label ?? "13:00"}
            </text>
            <text
              x={width - padRight}
              y={height - 6}
              textAnchor="end"
              fill="#6e6a62"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              now
            </text>
          </>
        ) : (
          points.map((pt, idx) =>
            idx % 6 === 0 || idx === points.length - 1 ? (
              <text
                key={pt.ts}
                x={padLeft + idx * stepX}
                y={height - 6}
                textAnchor={idx === 0 ? "start" : idx === points.length - 1 ? "end" : "middle"}
                fill="#6e6a62"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {idx === points.length - 1 ? "now" : pt.label}
              </text>
            ) : null,
          )
        )}

        {hovered && hoverIdx !== null && (
          <g pointerEvents="none">
            <line
              x1={hoveredX}
              y1={padTop}
              x2={hoveredX}
              y2={padTop + plotH}
              stroke="#c4c4ca"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
            <circle
              cx={hoveredX}
              cy={padTop + plotH - (hovered.avgRttMs / yMax) * plotH}
              r={3.8}
              fill="#fcbd1c"
              stroke="#21201e"
              strokeWidth={1.3}
            />
            <circle
              cx={hoveredX}
              cy={padTop + plotH - (hovered.p95RttMs / yMax) * plotH}
              r={3}
              fill="#ffffff"
              stroke="#21201e"
              strokeWidth={1.4}
            />
          </g>
        )}
      </svg>

      {hovered && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-md border border-[#d7d7db] bg-white px-2 py-1 shadow-sm font-mono text-[10px] text-[#21201e] tabular-nums whitespace-nowrap"
          style={{
            left: `${Math.min(72, Math.max(24, (hoveredX / width) * 100))}%`,
            transform: "translateX(-50%)",
          }}
        >
          <div className="text-[#6e6a62]">{hovered.label}</div>
          <div className="mt-0.5 flex items-center gap-2">
            <span className="font-semibold text-[#b45309]">Avg {hovered.avgRttMs}</span>
            <span className="text-[#21201e]">P95 {hovered.p95RttMs}</span>
            {hovered.lossPct > 0 && (
              <span className="text-[#dc2626] font-medium">{hovered.lossPct}%</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface FleetBreakdownBarProps {
  roles: FleetRoleSummary[];
  showScale: boolean;
  onSelectRole?: (role: DeviceRole) => void;
}

export function FleetBreakdownBar({ roles, showScale, onSelectRole }: FleetBreakdownBarProps) {
  const total = roles.reduce((sum, r) => sum + (showScale ? r.scaleCount : r.count), 0);

  return (
    <div className="space-y-2">
      {roles.map((r, idx) => {
        const val = showScale ? r.scaleCount : r.count;
        const pct = total > 0 ? Math.max(val > 0 ? 4 : 0, (val / total) * 100) : 0;
        const hasFault = r.downCount > 0 || r.degradedCount > 0;
        const barColor =
          r.downCount > 0
            ? "bg-[#dc2626]"
            : r.degradedCount > 0
              ? "bg-[#d97706]"
              : "bg-[#21201e]";

        return (
          <button
            key={r.role}
            type="button"
            onClick={() => onSelectRole?.(r.role)}
            className="group w-full text-left flex items-center gap-3 py-0.5 hover:bg-[#e9e9eb] rounded px-1 -mx-1 transition-colors"
          >
            <span className="w-28 shrink-0 text-[11px] font-medium text-[#54514b] group-hover:text-[#21201e] truncate">
              {r.label}
            </span>
            <span className="flex-1 h-2 rounded-full bg-[#e9e9eb] overflow-hidden">
              <span
                className={`block h-full rounded-full nodeus-bar-slide ${barColor}`}
                style={{
                  width: `${pct}%`,
                  animationDelay: `${idx * 35}ms`,
                }}
              />
            </span>
            <span className="w-20 shrink-0 flex items-center justify-end gap-1.5 font-mono text-[11px] tabular-nums">
              <span className="font-semibold text-[#21201e]">{val.toLocaleString()}</span>
              {hasFault && !showScale && (
                <span
                  className={`h-1.5 w-1.5 rounded-full ${r.downCount > 0 ? "bg-[#dc2626]" : "bg-[#d97706]"}`}
                  title={`${r.downCount} down, ${r.degradedCount} degraded`}
                />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface EventVolumeBarsProps {
  logs: CampusLogEntry[];
}

export function EventVolumeBars({ logs }: EventVolumeBarsProps) {
  const buckets = Array.from({ length: 12 }, (_, idx) => {
    const start = idx * 10;
    return {
      label: `-${120 - start}m`,
      info: 0,
      warning: 0,
      critical: 0,
    };
  });

  const nowMs = Date.now();
  logs.forEach((entry) => {
    const parsed = Date.parse(entry.timestamp.replace(" ", "T"));
    const ageMin = Number.isNaN(parsed) ? 5 : Math.max(0, (nowMs - parsed) / 60000);
    const bucketIdx = Math.min(11, Math.max(0, 11 - Math.floor(ageMin / 10)));
    buckets[bucketIdx][entry.severity] += 1;
  });

  const maxTotal = Math.max(3, ...buckets.map((b) => b.info + b.warning + b.critical));

  return (
    <div className="flex items-end gap-1.5 h-14 pt-1" aria-label="Event volume by severity">
      {buckets.map((b, idx) => {
        const total = b.info + b.warning + b.critical;
        const hPct = total === 0 ? 6 : Math.max(14, (total / maxTotal) * 100);
        const color =
          b.critical > 0
            ? "bg-[#dc2626]"
            : b.warning > 0
              ? "bg-[#d97706]"
              : total > 0
                ? "bg-[#21201e]/70"
                : "bg-[#d7d7db]";
        return (
          <div
            key={b.label}
            title={`${b.label}: ${total} events (${b.critical} crit, ${b.warning} warn)`}
            className="flex-1 flex flex-col justify-end h-full"
          >
            <div
              className={`w-full rounded-t-sm nodeus-bar-grow ${color}`}
              style={{ height: `${hPct}%`, animationDelay: `${idx * 25}ms` }}
            />
          </div>
        );
      })}
    </div>
  );
}

interface CrcErrorBarsProps {
  interfaces: SshInterfaceRow[];
}

export function CrcErrorBars({ interfaces }: CrcErrorBarsProps) {
  const maxErr = Math.max(1, ...interfaces.map((i) => i.crcErrors + i.inputErrors));
  const withData = interfaces.slice(0, 6);

  if (withData.every((i) => i.crcErrors === 0 && i.inputErrors === 0)) {
    return (
      <p className="text-[11px] text-[#6e6a62] font-mono">
        0 CRC / input errors recorded across all polled interfaces.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {withData.map((iface, idx) => {
        const total = iface.crcErrors + iface.inputErrors;
        const pct = total > 0 ? Math.max(6, (total / maxErr) * 100) : 0;
        const barColor = total >= 1000 ? "bg-[#dc2626]" : total > 0 ? "bg-[#d97706]" : "bg-[#059669]";
        return (
          <div key={iface.name} className="flex items-center gap-2.5 text-[11px] font-mono">
            <span className="w-20 shrink-0 text-[#54514b] truncate">{iface.name}</span>
            <span className="flex-1 h-2 rounded-full bg-[#e9e9eb] overflow-hidden">
              <span
                className={`block h-full rounded-full nodeus-bar-slide ${barColor}`}
                style={{ width: `${pct}%`, animationDelay: `${idx * 40}ms` }}
              />
            </span>
            <span className="w-24 shrink-0 text-right tabular-nums text-[#21201e]">
              {iface.crcErrors} CRC
            </span>
          </div>
        );
      })}
    </div>
  );
}

interface PingRttDetailChartProps {
  points: PingSamplePoint[];
  status: DeviceStatus;
}

export function PingRttDetailChart({ points, status }: PingRttDetailChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 560;
  const height = 160;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const valid = points.map((p) => p.latencyMs).filter((v): v is number => v !== null);
  const rawMax = valid.length ? Math.max(...valid) : 10;
  const yMax = Math.max(5, Math.ceil((rawMax * 1.2) / 5) * 5);
  const stepX = plotW / Math.max(1, points.length - 1);

  const paths: string[] = [];
  let activePath = "";
  points.forEach((pt, idx) => {
    const x = padLeft + idx * stepX;
    if (pt.latencyMs === null) {
      if (activePath) {
        paths.push(activePath);
        activePath = "";
      }
      return;
    }
    const y = padTop + plotH - (pt.latencyMs / yMax) * plotH;
    activePath += activePath
      ? ` L ${x.toFixed(1)} ${y.toFixed(1)}`
      : `M ${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  if (activePath) paths.push(activePath);

  const stroke =
    status === "down" ? "#dc2626" : status === "degraded" ? "#d97706" : "#059669";

  const handleMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * width;
    const clampedX = Math.max(padLeft, Math.min(width - padRight, svgX));
    const idx = Math.round((clampedX - padLeft) / stepX);
    setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)));
  };

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const hoveredX = hoverIdx !== null ? padLeft + hoverIdx * stepX : 0;
  const hoveredY =
    hovered && hovered.latencyMs !== null
      ? padTop + plotH - (hovered.latencyMs / yMax) * plotH
      : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-40 select-none cursor-crosshair"
        role="img"
        aria-label="24-point ICMP round-trip latency history"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {[0, 0.5, 1].map((t) => {
          const y = padTop + plotH - t * plotH;
          const val = Math.round(yMax * t);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#e5e5e7"
                strokeWidth={1}
              />
              <text
                x={padLeft - 7}
                y={y + 3.5}
                textAnchor="end"
                fill="#6e6a62"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {val}ms
              </text>
            </g>
          );
        })}

        {points.map((pt, idx) => {
          const x = padLeft + idx * stepX;
          if (pt.latencyMs === null) {
            return (
              <rect
                key={pt.ts}
                x={x - 4}
                y={padTop}
                width={8}
                height={plotH}
                fill="rgba(220, 38, 38, 0.12)"
              />
            );
          }
          const y = padTop + plotH - (pt.latencyMs / yMax) * plotH;
          return (
            <circle
              key={pt.ts}
              cx={x}
              cy={y}
              r={pt.lossPct > 0 ? 3 : 1.75}
              fill={pt.lossPct > 0 ? "#d97706" : stroke}
            />
          );
        })}

        {paths.map((d, idx) => (
          <path
            key={idx}
            d={d}
            fill="none"
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="nodeus-live-line"
          />
        ))}

        {points.length > 0 && (() => {
          const lastIdx = points.length - 1;
          const lastPt = points[lastIdx];
          if (lastPt.latencyMs === null) return null;
          const lx = padLeft + lastIdx * stepX;
          const ly = padTop + plotH - (lastPt.latencyMs / yMax) * plotH;
          return (
            <g pointerEvents="none">
              <circle cx={lx} cy={ly} r={4} fill={stroke} fillOpacity={0.5} className="nodeus-live-beacon" />
              <circle cx={lx} cy={ly} r={2.8} fill={stroke} stroke="#ffffff" strokeWidth={1.2} />
            </g>
          );
        })()}

        {hoverIdx !== null && (
          <g pointerEvents="none">
            <line
              x1={hoveredX}
              y1={padTop}
              x2={hoveredX}
              y2={padTop + plotH}
              stroke="#c4c4ca"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
            {hoveredY !== null && (
              <circle
                cx={hoveredX}
                cy={hoveredY}
                r={4}
                fill="#ffffff"
                stroke="#21201e"
                strokeWidth={1.6}
              />
            )}
          </g>
        )}

        <text x={padLeft} y={height - 6} fill="#6e6a62" fontSize="10" fontFamily="JetBrains Mono, monospace">
          -12m
        </text>
        <text x={padLeft + plotW / 2} y={height - 6} textAnchor="middle" fill="#6e6a62" fontSize="10" fontFamily="JetBrains Mono, monospace">
          -6m (30s interval)
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fill="#6e6a62" fontSize="10" fontFamily="JetBrains Mono, monospace">
          now
        </text>
      </svg>

      {hovered && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 shadow-sm font-mono text-[10px] text-[#21201e] tabular-nums whitespace-nowrap"
          style={{
            left: `${Math.min(72, Math.max(8, (hoveredX / width) * 100))}%`,
            transform: "translateX(-50%)",
          }}
        >
          <div className="text-[#6e6a62]">{formatClock(hovered.ts)}</div>
          <div className="mt-0.5 flex items-center gap-2">
            <span className="font-semibold">
              {hovered.latencyMs !== null ? `${hovered.latencyMs} ms` : "timeout"}
            </span>
            <span className={hovered.lossPct > 0 ? "text-[#b45309]" : "text-[#54514b]"}>
              {hovered.lossPct}% loss
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

interface SnmpBandwidthChartProps {
  inSeries: number[];
  outSeries: number[];
}

export function SnmpBandwidthChart({ inSeries, outSeries }: SnmpBandwidthChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 560;
  const height = 160;
  const padLeft = 48;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(100, ...inSeries, ...outSeries);
  const yMax = Math.ceil((maxVal * 1.15) / 100) * 100;
  const count = Math.max(inSeries.length, outSeries.length, 2);
  const stepX = plotW / Math.max(1, count - 1);

  const buildPath = (series: number[]) =>
    series
      .map((v, idx) => {
        const x = padLeft + idx * stepX;
        const y = padTop + plotH - (v / yMax) * plotH;
        return `${idx === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");

  const inPath = buildPath(inSeries);
  const outPath = buildPath(outSeries);
  const inArea = `${inPath} L ${(padLeft + (inSeries.length - 1) * stepX).toFixed(1)} ${padTop + plotH} L ${padLeft} ${padTop + plotH} Z`;

  const handleMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * width;
    const clampedX = Math.max(padLeft, Math.min(width - padRight, svgX));
    const idx = Math.round((clampedX - padLeft) / stepX);
    setHoverIdx(Math.max(0, Math.min(count - 1, idx)));
  };

  const hoveredX = hoverIdx !== null ? padLeft + hoverIdx * stepX : 0;
  const inVal = hoverIdx !== null ? (inSeries[hoverIdx] ?? 0) : null;
  const outVal = hoverIdx !== null ? (outSeries[hoverIdx] ?? 0) : null;
  const minutesAgo =
    hoverIdx !== null ? Math.round(((count - 1 - hoverIdx) / Math.max(1, count - 1)) * 120) : 0;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-40 select-none cursor-crosshair"
        role="img"
        aria-label="SNMPv3 interface throughput in Mbps"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {[0, 0.5, 1].map((t) => {
          const y = padTop + plotH - t * plotH;
          const val = Math.round(yMax * t);
          return (
            <g key={t}>
              <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#e5e5e7" strokeWidth={1} />
              <text x={padLeft - 7} y={y + 3.5} textAnchor="end" fill="#6e6a62" fontSize="10" fontFamily="JetBrains Mono, monospace">
                {val >= 1000 ? `${(val / 1000).toFixed(1)}G` : `${val}M`}
              </text>
            </g>
          );
        })}

        <path d={inArea} fill="rgba(33, 32, 30, 0.065)" className="nodeus-live-line" />
        <path d={inPath} fill="none" stroke="#21201e" strokeWidth={1.75} strokeLinejoin="round" className="nodeus-live-line" />
        <path d={outPath} fill="none" stroke="#059669" strokeWidth={1.6} strokeDasharray="4 2" strokeLinejoin="round" className="nodeus-live-line" />
        {inSeries.length > 0 && (
          <g pointerEvents="none">
            <circle
              cx={padLeft + (inSeries.length - 1) * stepX}
              cy={padTop + plotH - (inSeries[inSeries.length - 1] / yMax) * plotH}
              r={3.8}
              fill="#21201e"
              fillOpacity={0.45}
              className="nodeus-live-beacon"
            />
            <circle
              cx={padLeft + (inSeries.length - 1) * stepX}
              cy={padTop + plotH - (inSeries[inSeries.length - 1] / yMax) * plotH}
              r={2.5}
              fill="#21201e"
            />
          </g>
        )}

        {hoverIdx !== null && (
          <g pointerEvents="none">
            <line x1={hoveredX} y1={padTop} x2={hoveredX} y2={padTop + plotH} stroke="#c4c4ca" strokeWidth={1} strokeDasharray="2 2" />
            {inVal !== null && <circle cx={hoveredX} cy={padTop + plotH - (inVal / yMax) * plotH} r={3.5} fill="#ffffff" stroke="#21201e" strokeWidth={1.5} />}
            {outVal !== null && <circle cx={hoveredX} cy={padTop + plotH - (outVal / yMax) * plotH} r={3.5} fill="#ffffff" stroke="#059669" strokeWidth={1.8} />}
          </g>
        )}

        <text x={padLeft} y={height - 6} fill="#6e6a62" fontSize="10" fontFamily="JetBrains Mono, monospace">
          -2h
        </text>
        <text x={padLeft + plotW / 2} y={height - 6} textAnchor="middle" fill="#6e6a62" fontSize="10" fontFamily="JetBrains Mono, monospace">
          SNMPv3 IF-MIB Counters
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fill="#6e6a62" fontSize="10" fontFamily="JetBrains Mono, monospace">
          now
        </text>
      </svg>

      {hoverIdx !== null && inVal !== null && outVal !== null && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 shadow-sm font-mono text-[10px] text-[#21201e] tabular-nums whitespace-nowrap"
          style={{
            left: `${Math.min(72, Math.max(8, (hoveredX / width) * 100))}%`,
            transform: "translateX(-50%)",
          }}
        >
          <div className="text-[#6e6a62]">{minutesAgo === 0 ? "now" : `-${minutesAgo}m`}</div>
          <div className="mt-0.5 flex items-center gap-2.5">
            <span className="text-[#21201e] font-semibold">In {inVal}M</span>
            <span className="text-[#059669] font-semibold">Out {outVal}M</span>
          </div>
        </div>
      )}
    </div>
  );
}
