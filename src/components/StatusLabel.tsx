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
    classes: "text-[#54514b]",
    dot: "bg-[#059669]",
    Icon: CheckCircle2,
    quietDot: true,
  },
  degraded: {
    text: "Degraded",
    classes: "text-[#b45309] bg-amber-50 border border-amber-300/90",
    dot: "bg-[#d97706]",
    Icon: AlertTriangle,
    quietDot: false,
  },
  warning: {
    text: "Warning",
    classes: "text-[#b45309] bg-amber-50 border border-amber-300/90",
    dot: "bg-[#d97706]",
    Icon: AlertTriangle,
    quietDot: false,
  },
  down: {
    text: "Down",
    classes: "text-[#b91c1c] bg-red-50 border border-red-200",
    dot: "bg-[#dc2626]",
    Icon: XCircle,
    quietDot: false,
  },
  critical: {
    text: "Critical",
    classes: "text-[#b91c1c] bg-red-50 border border-red-200",
    dot: "bg-[#dc2626]",
    Icon: XCircle,
    quietDot: false,
  },
  unreachable: {
    text: "Unreachable (Parent Down)",
    classes: "text-[#54514b] bg-[#e9e9eb] border border-[#d7d7db]",
    dot: "bg-[#6e6a62]",
    Icon: GitBranch,
    quietDot: false,
  },
  maintenance: {
    text: "Maintenance",
    classes: "text-[#54514b] bg-[#e9e9eb] border border-[#d7d7db]",
    dot: "bg-[#6e6a62]",
    Icon: Wrench,
    quietDot: false,
  },
  unknown: {
    text: "Not checked",
    classes: "text-[#54514b] bg-[#e9e9eb] border border-[#d7d7db]",
    dot: "bg-[#6e6a62]",
    Icon: MinusCircle,
    quietDot: false,
  },
  acknowledged: {
    text: "Ack'd",
    classes: "text-[#54514b] bg-[#e9e9eb] border border-[#d7d7db]",
    dot: "bg-[#6e6a62]",
    Icon: CheckCircle2,
    quietDot: false,
  },
  ai: {
    text: "AI Correlation",
    classes: "text-sky-800 bg-sky-50 border border-sky-200",
    dot: "bg-[#0284c7]",
    Icon: Sparkles,
    quietDot: false,
  },
  mock: {
    text: "Demo Mode",
    classes: "text-[#54514b] bg-[#e9e9eb] border border-[#d7d7db]",
    dot: "bg-[#6e6a62]",
    Icon: Sparkles,
    quietDot: false,
  },
  disabled: {
    text: "Disabled",
    classes: "text-[#54514b] bg-[#e9e9eb] border border-[#d7d7db]",
    dot: "bg-[#6e6a62]",
    Icon: MinusCircle,
    quietDot: false,
  },
  locked: {
    text: "Locked",
    classes: "text-[#54514b] bg-[#e9e9eb] border border-[#d7d7db]",
    dot: "bg-[#6e6a62]",
    Icon: Lock,
    quietDot: false,
  },
} as const;

export function StatusLabel({ status, label, compact = false }: StatusLabelProps) {
  const { text, classes, dot, Icon, quietDot } = CONFIG[status];

  if (quietDot) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0 ${
          compact ? "text-[11px]" : "text-xs"
        } ${classes}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full shrink-0 nodeus-status-up ${dot}`}
          aria-hidden="true"
        />
        <span>{label ?? text}</span>
      </span>
    );
  }

  const isDown = status === "down" || status === "critical";
  const isDeg = status === "degraded" || status === "warning";
  const isMuted = status === "unreachable" || status === "maintenance";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-medium whitespace-nowrap shrink-0 ${
        compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs"
      } ${classes}`}
    >
      {isDown ? (
        <span className="relative inline-flex h-2 w-2 items-center justify-center shrink-0" aria-hidden="true">
          <span className="h-1.5 w-1.5 rounded-full bg-[#dc2626] nodeus-status-down" />
        </span>
      ) : isDeg ? (
        <Icon
          className={`${compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} text-[#d97706] nodeus-status-muted`}
          aria-hidden="true"
        />
      ) : (
        <Icon
          className={`${compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} ${
            isMuted ? "nodeus-status-muted" : ""
          }`}
          aria-hidden="true"
        />
      )}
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
        <span className="inline-flex items-center rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#b45309] whitespace-nowrap">
          Soft{retryCount ? ` · ${retryCount}` : ""}
        </span>
      )}
      {showState && stateType === "hard" && effectiveStatus === "down" && (
        <span className="inline-flex items-center rounded border border-red-200 bg-red-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#b91c1c] whitespace-nowrap">
          Hard Down
        </span>
      )}
      {showState && stateType === "hard" && effectiveStatus === "degraded" && (
        <span className="inline-flex items-center rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#b45309] whitespace-nowrap">
          Hard{retryCount ? ` · ${retryCount}` : ""}
        </span>
      )}
      {isFlapping && (
        <span className="inline-flex items-center rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#b45309] whitespace-nowrap">
          Flapping
        </span>
      )}
      {acknowledged && (
        <span className="inline-flex items-center rounded border border-[#d7d7db] bg-[#e9e9eb] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#54514b] whitespace-nowrap">
          Ack&apos;d
        </span>
      )}
    </>
  );
}
