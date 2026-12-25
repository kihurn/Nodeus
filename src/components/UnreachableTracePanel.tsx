import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Info,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { runRuntimeTrace } from "../services/runtimeDataProvider";
import type { AiGatewayConfig, TraceCheckStep, UnreachableTraceResult } from "../types/nodeus";
import { formatClock, formatRelativeTime } from "../utils/time";
import { StatusLabel } from "./StatusLabel";

const ISO_REGEX = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/g;

function renderFormattedDetail(detail: string) {
  const parts = detail.split(ISO_REGEX);
  if (parts.length === 1) return detail;
  return parts.map((part, idx) => {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(part)) {
      const clock = formatClock(part).slice(0, 5);
      return (
        <span
          key={`${part}-${idx}`}
          title={part}
          className="font-mono text-ink underline decoration-dotted decoration-strong underline-offset-2 cursor-help"
        >
          {formatRelativeTime(part)} · {clock} local
        </span>
      );
    }
    return part;
  });
}

interface UnreachableTracePanelProps {
  deviceId: string;
  aiGateway: AiGatewayConfig;
  refreshToken?: number;
  onInspectDevice?: (deviceId: string) => void;
  compact?: boolean;
}

function StepIcon({ status }: { status: TraceCheckStep["status"] }) {
  if (status === "pass") {
    return <CheckCircle2 className="h-4 w-4 text-up-ink shrink-0 mt-0.5" aria-hidden="true" />;
  }
  if (status === "warn") {
    return <AlertTriangle className="h-4 w-4 text-warn shrink-0 mt-0.5" aria-hidden="true" />;
  }
  if (status === "fail") {
    return <XCircle className="h-4 w-4 text-down shrink-0 mt-0.5" aria-hidden="true" />;
  }
  return <Info className="h-4 w-4 text-ink-muted shrink-0 mt-0.5" aria-hidden="true" />;
}

export function UnreachableTracePanel({
  deviceId,
  aiGateway,
  refreshToken = 0,
  onInspectDevice,
  compact = false,
}: UnreachableTracePanelProps) {
  const [trace, setTrace] = useState<UnreachableTraceResult | null>(null);
  const [loading, setLoading] = useState(false);

  const runTrace = async () => {
    setLoading(true);
    try {
      const res = await runRuntimeTrace(deviceId);
      setTrace(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runTrace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, refreshToken, aiGateway.enabled, aiGateway.status, aiGateway.target]);

  if (!trace) {
    return (
      <div className="rounded-lg border border-hairline bg-surface p-4 text-xs text-ink-muted font-mono">
        Tracing reachability...
      </div>
    );
  }

  const aiOnline = aiGateway.enabled && aiGateway.status === "online" && aiGateway.target !== "none";

  return (
    <div className="rounded-lg border border-hairline bg-surface shadow-[0_1px_2px_rgba(14,14,16,0.03)] overflow-hidden">
      <div className="border-b border-hairline px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-inset/55">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-ink">
              Reachability Trace
            </h3>
            <StatusLabel status={trace.effectiveStatus} compact />
          </div>
          <p className="font-mono text-[11px] text-ink-muted truncate">
            {trace.hostname} · {trace.ip} · {formatRelativeTime(trace.tracedAt)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void runTrace()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-inset transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Re-run</span>
          </button>
          {onInspectDevice && (
            <button
              type="button"
              onClick={() => onInspectDevice(trace.deviceId)}
              className="rounded-md bg-ink px-2.5 py-1.5 text-xs font-medium text-white hover:bg-ink-hover transition-colors whitespace-nowrap"
            >
              Inspect
            </button>
          )}
        </div>
      </div>

      <div className={compact ? "p-3.5 space-y-2.5" : "p-5 space-y-4"}>
        <ol className="space-y-2">
          {trace.steps.map((step) => (
            <li
              key={step.stepNumber}
              className="rounded-md border border-hairline bg-canvas/80 px-3 py-2 flex items-start gap-2.5"
            >
              <StepIcon status={step.status} />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-ink">
                    {step.stepNumber}. {step.title}
                  </p>
                  <span className="font-mono text-[11px] font-medium text-ink-soft">
                    {step.summary}
                  </span>
                </div>
                <p className="text-[11px] text-ink-soft leading-snug">
                  {renderFormattedDetail(step.detail)}
                </p>
              </div>
            </li>
          ))}
        </ol>

        <div
          className={`rounded-md border px-3 py-2.5 space-y-1 ${
            trace.effectiveStatus === "down"
              ? "border-red-200 bg-red-50/60"
              : trace.effectiveStatus === "degraded"
                ? "border-amber-200 bg-amber-50/60"
                : trace.effectiveStatus === "up"
                  ? "border-emerald-200 bg-emerald-50/50"
                  : "border-strong bg-inset/70"
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            {trace.effectiveStatus === "down" ? (
              <XCircle className="h-3.5 w-3.5 text-down shrink-0" aria-hidden="true" />
            ) : trace.effectiveStatus === "degraded" ? (
              <AlertTriangle className="h-3.5 w-3.5 text-warn shrink-0" aria-hidden="true" />
            ) : trace.effectiveStatus === "up" ? (
              <ShieldCheck className="h-3.5 w-3.5 text-up-ink shrink-0" aria-hidden="true" />
            ) : (
              <Info className="h-3.5 w-3.5 text-ink-muted shrink-0" aria-hidden="true" />
            )}
            <span>Root-Cause Verdict</span>
          </div>
          <p className="text-xs text-ink leading-relaxed">
            {renderFormattedDetail(trace.verdict)}
          </p>
        </div>

        {aiOnline && trace.aiHypothesis && (
          <div className="rounded-md border border-sky-200/90 bg-sky-50/70 px-3 py-2 space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-sky-900">
                <Bot className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
                AI Hypothesis
              </span>
              {trace.aiConfidence !== undefined && (
                <span className="font-mono text-[11px] font-medium text-sky-800 tabular-nums">
                  {trace.aiConfidence}%
                </span>
              )}
            </div>
            <p className="text-[11px] text-sky-950 leading-relaxed">{trace.aiHypothesis}</p>
          </div>
        )}
      </div>
    </div>
  );
}
