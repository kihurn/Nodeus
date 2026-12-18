import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Lock,
  MinusCircle,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import type { EffectiveDeviceStatus } from "../types/nodeus";

interface StatusLabelProps {
  status:
    | EffectiveDeviceStatus
    | "critical"
    | "warning"
    | "ai"
    | "disabled"
    | "locked"
    | "mock"
    | "acknowledged";
  label?: string;
  compact?: boolean;
}

const CONFIG = {
  up: {
    text: "Up",
    classes: "text-emerald-700 bg-emerald-50 border-emerald-200",
    dot: "bg-[#10b981]",
    Icon: CheckCircle2,
  },
  degraded: {
    text: "Degraded",
    classes: "text-amber-700 bg-amber-50 border-amber-200",
    dot: "bg-[#f59e0b]",
    Icon: AlertTriangle,
  },
  warning: {
    text: "Warning",
    classes: "text-amber-700 bg-amber-50 border-amber-200",
    dot: "bg-[#f59e0b]",
    Icon: AlertTriangle,
  },
  down: {
    text: "Down",
    classes: "text-red-700 bg-red-50 border-red-200",
    dot: "bg-[#ef4444]",
    Icon: XCircle,
  },
  critical: {
    text: "Critical",
    classes: "text-red-700 bg-red-50 border-red-200",
    dot: "bg-[#ef4444]",
    Icon: XCircle,
  },
  unreachable: {
    text: "Unreachable (Parent Down)",
    classes: "text-slate-700 bg-slate-100 border-slate-300",
    dot: "bg-slate-400",
    Icon: GitBranch,
  },
  maintenance: {
    text: "Maintenance",
    classes: "text-slate-600 bg-slate-100 border-slate-200",
    dot: "bg-[#64748b]",
    Icon: Wrench,
  },
  acknowledged: {
    text: "Ack'd",
    classes: "text-slate-700 bg-slate-100 border-slate-300",
    dot: "bg-slate-500",
    Icon: CheckCircle2,
  },
  ai: {
    text: "AI Correlation",
    classes: "text-sky-700 bg-sky-50 border-sky-200",
    dot: "bg-sky-500",
    Icon: Sparkles,
  },
  mock: {
    text: "Mock Mode",
    classes: "text-slate-700 bg-slate-100 border-slate-200",
    dot: "bg-slate-500",
    Icon: Sparkles,
  },
  disabled: {
    text: "Disabled",
    classes: "text-slate-600 bg-slate-100 border-slate-200",
    dot: "bg-[#64748b]",
    Icon: MinusCircle,
  },
  locked: {
    text: "Locked",
    classes: "text-slate-600 bg-slate-100 border-slate-200",
    dot: "bg-[#64748b]",
    Icon: Lock,
  },
} as const;

export function StatusLabel({ status, label, compact = false }: StatusLabelProps) {
  const { text, classes, Icon } = CONFIG[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap shrink-0 ${
        compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs"
      } ${classes}`}
    >
      <Icon className={compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} aria-hidden="true" />
      <span>{label ?? text}</span>
    </span>
  );
}

interface StateFlagsProps {
  effectiveStatus: EffectiveDeviceStatus;
  stateType: "soft" | "hard";
  retryCount?: string;
  isFlapping: boolean;
  acknowledged?: boolean;
}

export function DeviceStateBadges({
  effectiveStatus,
  stateType,
  retryCount,
  isFlapping,
  acknowledged,
}: StateFlagsProps) {
  const showState =
    effectiveStatus === "down" ||
    effectiveStatus === "degraded" ||
    stateType === "soft";

  return (
    <>
      {showState && stateType === "soft" && (
        <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800 whitespace-nowrap">
          Soft{retryCount ? ` · ${retryCount}` : ""}
        </span>
      )}
      {showState && stateType === "hard" && effectiveStatus === "down" && (
        <span className="inline-flex items-center rounded border border-red-200 bg-red-50/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-red-700 whitespace-nowrap">
          Hard Down
        </span>
      )}
      {showState && stateType === "hard" && effectiveStatus === "degraded" && (
        <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800 whitespace-nowrap">
          Hard{retryCount ? ` · ${retryCount}` : ""}
        </span>
      )}
      {isFlapping && (
        <span className="inline-flex items-center rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700 whitespace-nowrap">
          Flapping
        </span>
      )}
      {acknowledged && (
        <span className="inline-flex items-center rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700 whitespace-nowrap">
          Ack&apos;d
        </span>
      )}
    </>
  );
}
