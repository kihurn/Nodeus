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
  /** In a history list: what happened then, not what is wrong now */
  past?: boolean;
}

const CONFIG = {
  up: {
    text: "Up",
    classes: "text-ink-soft",
    dot: "bg-up",
    Icon: CheckCircle2,
    quietDot: true,
  },
  degraded: {
    text: "Degraded",
    classes: "text-warn-ink bg-amber-50 border border-amber-300/90",
    dot: "bg-warn",
    Icon: AlertTriangle,
    quietDot: false,
  },
  warning: {
    text: "Warning",
    classes: "text-warn-ink bg-amber-50 border border-amber-300/90",
    dot: "bg-warn",
    Icon: AlertTriangle,
    quietDot: false,
  },
  down: {
    text: "Down",
    classes: "text-down-ink bg-red-50 border border-red-200",
    dot: "bg-down",
    Icon: XCircle,
    quietDot: false,
  },
  critical: {
    text: "Critical",
    classes: "text-down-ink bg-red-50 border border-red-200",
    dot: "bg-down",
    Icon: XCircle,
    quietDot: false,
  },
  unreachable: {
    text: "Unreachable",
    classes: "text-ink-soft bg-inset border border-hairline",
    dot: "bg-ink-muted",
    Icon: GitBranch,
    quietDot: false,
  },
  maintenance: {
    text: "Maintenance",
    classes: "text-ink-soft bg-inset border border-hairline",
    dot: "bg-ink-muted",
    Icon: Wrench,
    quietDot: false,
  },
  prepared: {
    text: "Ready to deploy",
    classes: "text-sky-800 bg-sky-50 border border-sky-200",
    dot: "bg-ai",
    Icon: Wrench,
    quietDot: false,
  },
  unknown: {
    text: "Not checked",
    classes: "text-ink-soft bg-inset border border-hairline",
    dot: "bg-ink-muted",
    Icon: MinusCircle,
    quietDot: false,
  },
  acknowledged: {
    text: "Ack'd",
    classes: "text-ink-soft bg-inset border border-hairline",
    dot: "bg-ink-muted",
    Icon: CheckCircle2,
    quietDot: false,
  },
  ai: {
    text: "AI Correlation",
    classes: "text-sky-800 bg-sky-50 border border-sky-200",
    dot: "bg-ai",
    Icon: Sparkles,
    quietDot: false,
  },
  mock: {
    text: "Demo Mode",
    classes: "text-ink-soft bg-inset border border-hairline",
    dot: "bg-ink-muted",
    Icon: Sparkles,
    quietDot: false,
  },
  disabled: {
    text: "Disabled",
    classes: "text-ink-soft bg-inset border border-hairline",
    dot: "bg-ink-muted",
    Icon: MinusCircle,
    quietDot: false,
  },
  locked: {
    text: "Locked",
    classes: "text-ink-soft bg-inset border border-hairline",
    dot: "bg-ink-muted",
    Icon: Lock,
    quietDot: false,
  },
} as const;

export function StatusLabel({ status, label, compact = false, past = false }: StatusLabelProps) {
  const { text, classes, dot, Icon, quietDot } = CONFIG[status];

  if (quietDot) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0 ${
          compact ? "text-[11px]" : "text-xs"
        } ${classes}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full shrink-0 ${dot} ${past ? "" : "nodeus-beat"}`}
          aria-hidden="true"
        />
        <span>{label ?? text}</span>
      </span>
    );
  }

  const isDown = status === "down" || status === "critical";
  const isDeg = status === "degraded" || status === "warning";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-medium whitespace-nowrap shrink-0 ${
        compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs"
      } ${classes}`}
    >
      {isDown ? (
        <span className="relative inline-flex h-2 w-2 items-center justify-center shrink-0" aria-hidden="true">
          <span className={`h-1.5 w-1.5 rounded-full bg-down ${past ? "" : "nodeus-beat nodeus-beat-fast"}`} />
        </span>
      ) : isDeg ? (
        <Icon
          className={`${compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} text-warn`}
          aria-hidden="true"
        />
      ) : (
        <Icon
          className={compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"}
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
        <span className="inline-flex items-center rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-warn-ink whitespace-nowrap">
          Retrying{retryCount ? ` ${retryCount}` : ""}
        </span>
      )}
      {isFlapping && (
        <span className="inline-flex items-center rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-warn-ink whitespace-nowrap">
          Unstable
        </span>
      )}
      {acknowledged && (
        <span className="inline-flex items-center rounded border border-hairline bg-inset px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-soft whitespace-nowrap">
          Ack&apos;d
        </span>
      )}
    </>
  );
}
