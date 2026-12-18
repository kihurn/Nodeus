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
import { dataService } from "../services/dataService";
import type { AiGatewayConfig, TraceCheckStep, UnreachableTraceResult } from "../types/nodeus";
import { formatRelativeTime } from "../utils/time";
import { StatusLabel } from "./StatusLabel";

interface UnreachableTracePanelProps {
  deviceId: string;
  aiGateway: AiGatewayConfig;
  refreshToken?: number;
  onInspectDevice?: (deviceId: string) => void;
  compact?: boolean;
}

function StepIcon({ status }: { status: TraceCheckStep["status"] }) {
  if (status === "pass") {
    return <CheckCircle2 className="h-4 w-4 text-[#10b981] shrink-0 mt-0.5" aria-hidden="true" />;
  }
  if (status === "warn") {
    return <AlertTriangle className="h-4 w-4 text-[#f59e0b] shrink-0 mt-0.5" aria-hidden="true" />;
  }
  if (status === "fail") {
    return <XCircle className="h-4 w-4 text-[#ef4444] shrink-0 mt-0.5" aria-hidden="true" />;
  }
  return <Info className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />;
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
      const res = await dataService.traceDeviceReachability(deviceId);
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
      <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-500 font-mono">
        Running deterministic reachability trace...
      </div>
    );
  }

  const aiOnline = aiGateway.enabled && aiGateway.status === "online" && aiGateway.target !== "none";

  return (
    <div className="rounded-lg border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      <div className="border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Unreachable Switch Diagnosis
            </h3>
            <StatusLabel status={trace.effectiveStatus} compact />
          </div>
          <p className="font-mono text-[11px] text-slate-500 truncate">
            {trace.hostname} ({trace.ip}) · Traced {formatRelativeTime(trace.tracedAt)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void runTrace()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Re-run Trace</span>
          </button>
          {onInspectDevice && (
            <button
              type="button"
              onClick={() => onInspectDevice(trace.deviceId)}
              className="rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Open SSH Inspector
            </button>
          )}
        </div>
      </div>

      <div className={compact ? "p-4 space-y-3" : "p-5 space-y-4"}>
        {/* Deterministic 3-step checklist */}
        <ol className="space-y-2.5">
          {trace.steps.map((step) => (
            <li
              key={step.stepNumber}
              className="rounded-md border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 flex items-start gap-3"
            >
              <StepIcon status={step.status} />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900">
                    Step {step.stepNumber}: {step.title}
                  </p>
                  <span className="font-mono text-[11px] font-medium text-slate-700">
                    {step.summary}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{step.detail}</p>
              </div>
            </li>
          ))}
        </ol>

        {/* Deterministic Verdict */}
        <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-3 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Deterministic Root-Cause Verdict</span>
          </div>
          <p className="text-xs text-slate-800 leading-relaxed font-medium">{trace.verdict}</p>
        </div>

        {/* Optional AI Gateway enrichment */}
        {aiOnline && trace.aiHypothesis ? (
          <div className="rounded-md border border-sky-200 bg-sky-50/60 px-3.5 py-2.5 space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-sky-900">
                <Bot className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                AI Gateway Hypothesis
              </span>
              {trace.aiConfidence !== undefined && (
                <span className="font-mono text-[11px] text-sky-700 tabular-nums">
                  {trace.aiConfidence}% confidence
                </span>
              )}
            </div>
            <p className="text-xs text-sky-900/90 leading-relaxed">{trace.aiHypothesis}</p>
          </div>
        ) : (
          <p className="text-[11px] text-slate-500">
            AI enrichment unavailable in standalone mode — core rule telemetry verdict active.
          </p>
        )}
      </div>
    </div>
  );
}
