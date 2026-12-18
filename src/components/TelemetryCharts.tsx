import type { DeviceStatus, PingSamplePoint } from "../types/nodeus";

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
    status === "down" ? "#ef4444" : status === "degraded" ? "#f59e0b" : "#10b981";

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
            fill="rgba(239, 68, 68, 0.35)"
          />
        ) : null,
      )}
      {segments.map((d, idx) => (
        <path
          key={idx}
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

interface PingRttDetailChartProps {
  points: PingSamplePoint[];
  status: DeviceStatus;
}

export function PingRttDetailChart({ points, status }: PingRttDetailChartProps) {
  const width = 560;
  const height = 156;
  const padLeft = 42;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 24;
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
    status === "down" ? "#ef4444" : status === "degraded" ? "#f59e0b" : "#10b981";
  const gridTicks = [0, 0.5, 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-40 select-none"
      role="img"
      aria-label="24-point ICMP round-trip latency history"
    >
      {gridTicks.map((t) => {
        const y = padTop + plotH - t * plotH;
        const val = Math.round(yMax * t);
        return (
          <g key={t}>
            <line
              x1={padLeft}
              y1={y}
              x2={width - padRight}
              y2={y}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
            <text
              x={padLeft - 6}
              y={y + 3}
              textAnchor="end"
              fill="#64748b"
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
              fill="rgba(239, 68, 68, 0.14)"
            />
          );
        }
        const y = padTop + plotH - (pt.latencyMs / yMax) * plotH;
        return (
          <circle
            key={pt.ts}
            cx={x}
            cy={y}
            r={pt.lossPct > 0 ? 3 : 2}
            fill={pt.lossPct > 0 ? "#f59e0b" : stroke}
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
        />
      ))}

      <text
        x={padLeft}
        y={height - 6}
        fill="#64748b"
        fontSize="10"
        fontFamily="JetBrains Mono, monospace"
      >
        -12m
      </text>
      <text
        x={padLeft + plotW / 2}
        y={height - 6}
        textAnchor="middle"
        fill="#64748b"
        fontSize="10"
        fontFamily="JetBrains Mono, monospace"
      >
        -6m (30s interval)
      </text>
      <text
        x={width - padRight}
        y={height - 6}
        textAnchor="end"
        fill="#64748b"
        fontSize="10"
        fontFamily="JetBrains Mono, monospace"
      >
        now
      </text>
    </svg>
  );
}

interface SnmpBandwidthChartProps {
  inSeries: number[];
  outSeries: number[];
}

export function SnmpBandwidthChart({ inSeries, outSeries }: SnmpBandwidthChartProps) {
  const width = 560;
  const height = 160;
  const padLeft = 48;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 24;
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

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-40 select-none"
      role="img"
      aria-label="SNMPv3 interface ingress and egress throughput in Mbps"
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
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
            <text
              x={padLeft - 6}
              y={y + 3}
              textAnchor="end"
              fill="#64748b"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {val >= 1000 ? `${(val / 1000).toFixed(1)}G` : `${val}M`}
            </text>
          </g>
        );
      })}

      <path d={inArea} fill="rgba(2, 132, 199, 0.08)" />
      <path d={inPath} fill="none" stroke="#0284c7" strokeWidth={2} strokeLinejoin="round" />
      <path
        d={outPath}
        fill="none"
        stroke="#10b981"
        strokeWidth={1.75}
        strokeDasharray="4 2"
        strokeLinejoin="round"
      />

      <text
        x={padLeft}
        y={height - 6}
        fill="#64748b"
        fontSize="10"
        fontFamily="JetBrains Mono, monospace"
      >
        -2h
      </text>
      <text
        x={padLeft + plotW / 2}
        y={height - 6}
        textAnchor="middle"
        fill="#64748b"
        fontSize="10"
        fontFamily="JetBrains Mono, monospace"
      >
        SNMPv3 High-Res IF-MIB Counter Samples
      </text>
      <text
        x={width - padRight}
        y={height - 6}
        textAnchor="end"
        fill="#64748b"
        fontSize="10"
        fontFamily="JetBrains Mono, monospace"
      >
        now
      </text>
    </svg>
  );
}
