import { useState } from "react";
import {
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  GitBranch,
  Lock,
  Terminal,
} from "lucide-react";
import { AcknowledgeModal } from "../components/AcknowledgeModal";
import { StatusLabel } from "../components/StatusLabel";
import type { AiGatewayConfig, AiIncident } from "../types/nodeus";
import { formatClock } from "../utils/time";

interface PlaceholderViewProps {
  incidents: AiIncident[];
  aiGateway: AiGatewayConfig;
  selectedIncidentId: string | null;
  onBackToOverview: () => void;
  onClearContext: () => void;
  onConfigureAi: () => void;
  onAcknowledgeIncident: (incidentId: string, owner: string, note: string) => Promise<void>;
  onClearIncidentAck: (incidentId: string) => Promise<void>;
  onSelectDevice: (deviceId: string) => void;
}

export function PlaceholderView({
  incidents,
  aiGateway,
  selectedIncidentId,
  onBackToOverview,
  onClearContext,
  onConfigureAi,
  onAcknowledgeIncident,
  onClearIncidentAck,
  onSelectDevice,
}: PlaceholderViewProps) {
  const [ackTarget, setAckTarget] = useState<AiIncident | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const aiOnline =
    aiGateway.enabled && aiGateway.status === "online" && aiGateway.target !== "none";

  const activeIncident = selectedIncidentId
    ? incidents.find((i) => i.id === selectedIncidentId) ?? incidents[0]
    : incidents[0];

  const handleCopy = (command: string) => {
    void navigator.clipboard?.writeText(command);
    setCopiedCmd(command);
    window.setTimeout(() => setCopiedCmd(null), 1500);
  };

  return (
    <div className="space-y-6">
      {/* Header Summary Card */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 max-w-2xl">
          <div className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 shrink-0">
            <Bot className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Incidents &amp; Diagnostics Workbench
              </h2>
              <StatusLabel
                status={aiOnline ? "ai" : "disabled"}
                label={aiOnline ? "AI Gateway Connected" : "Standalone Rule Telemetry"}
                compact
              />
            </div>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Deterministic ICMP reachability, parent–child alert suppression, and read-only SSH
              interface error diagnostics run continuously even when optional AI inference is offline.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!aiOnline && (
            <button
              type="button"
              onClick={onConfigureAi}
              className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap"
            >
              Configure AI
            </button>
          )}
          {selectedIncidentId && (
            <button
              type="button"
              onClick={onClearContext}
              className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
            >
              Show all
            </button>
          )}
          <button
            type="button"
            onClick={onBackToOverview}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Overview</span>
          </button>
        </div>
      </section>

      {/* Incident Cards */}
      {incidents.length === 0 ? (
        <section className="rounded-lg border border-slate-200 bg-white p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-900">No active incidents</p>
          <p className="text-xs text-slate-500">
            All campus switches are reachable or muted inside a scheduled maintenance window.
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {incidents.map((inc) => {
            const isAck = Boolean(inc.acknowledgement?.acknowledged);
            const isFocused = activeIncident?.id === inc.id && Boolean(selectedIncidentId);

            return (
              <article
                key={inc.id}
                className={`rounded-lg border bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4 transition-opacity ${
                  isFocused
                    ? "border-slate-400"
                    : "border-slate-200"
                } ${isAck ? "opacity-80" : ""}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">{inc.id}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatClock(inc.createdAt)}</span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => onSelectDevice(inc.rootCauseDeviceId)}
                        className="font-mono font-medium text-slate-800 hover:text-sky-700 underline underline-offset-2"
                      >
                        {inc.rootCauseHostname}
                      </button>
                      {inc.confidence !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-medium text-sky-700">
                            {inc.confidence}% AI confidence
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="text-base font-semibold text-slate-900">{inc.title}</h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isAck && <StatusLabel status="acknowledged" compact />}
                    <StatusLabel
                      status={isAck ? "disabled" : inc.severity}
                      label={
                        isAck
                          ? inc.severity === "critical"
                            ? "Critical (Muted)"
                            : "Warning (Muted)"
                          : undefined
                      }
                      compact
                    />
                    {!isAck ? (
                      <button
                        type="button"
                        onClick={() => setAckTarget(inc)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                        <span>Acknowledge</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void onClearIncidentAck(inc.id)}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
                      >
                        Clear Ack
                      </button>
                    )}
                  </div>
                </div>

                {inc.acknowledgement?.acknowledged && (
                  <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                    <span className="font-semibold">Acknowledged by {inc.acknowledgement.owner}:</span>{" "}
                    {inc.acknowledgement.note}
                  </div>
                )}

                {inc.suppressedChildHostnames.length > 0 && (
                  <div className="rounded-md border border-slate-200 bg-slate-50/75 px-3.5 py-2.5 space-y-1">
                    <p className="text-xs font-medium text-slate-800 flex items-center gap-1.5">
                      <GitBranch className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                      Parent–Child Reachability: {inc.suppressedChildHostnames.length} downstream switches marked Unreachable (Parent Down) and suppressed
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Suppressed children: {inc.suppressedChildHostnames.join(", ")}
                    </p>
                  </div>
                )}

                {/* Always-on deterministic telemetry */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-slate-100 pt-4">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-slate-700">
                      Deterministic ICMP / SSH Summary
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {inc.deterministicSummary}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 pt-1">
                      Interface counters: {inc.interfaceErrorsSummary}
                    </p>
                  </div>

                  {/* Optional AI Hypothesis or Standalone Note */}
                  {inc.aiHypothesis ? (
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <p className="text-xs font-medium text-sky-700">AI Root-Cause Hypothesis</p>
                        <p className="text-xs text-slate-800 leading-relaxed">
                          {inc.aiHypothesis}
                        </p>
                      </div>

                      {inc.suggestedChecks && inc.suggestedChecks.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                            <Terminal className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            Suggested read-only SSH checks
                          </p>
                          <div className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-slate-50">
                            {inc.suggestedChecks.map((chk) => (
                              <div
                                key={chk.command}
                                className="px-3 py-2 flex items-center justify-between gap-3"
                              >
                                <div className="min-w-0">
                                  <p className="font-mono text-[11px] text-slate-900 truncate">
                                    <span className="text-slate-400">{chk.targetHostname}# </span>
                                    {chk.command}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {chk.purpose}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(chk.command)}
                                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 shrink-0 inline-flex items-center gap-1"
                                >
                                  {copiedCmd === chk.command ? (
                                    <>
                                      <Check className="h-3 w-3 text-[#10b981]" aria-hidden="true" />
                                      <span>Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" aria-hidden="true" />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-md border border-slate-200 bg-slate-50/75 p-3.5 flex flex-col justify-between gap-2.5">
                      <div className="space-y-1">
                        <p className="text-xs font-medium text-slate-700">
                          Optional AI Triage
                        </p>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          AI summary unavailable in standalone mode — core rule telemetry active
                        </p>
                      </div>
                      <div>
                        <button
                          type="button"
                          onClick={onConfigureAi}
                          className="text-xs font-medium text-slate-800 underline underline-offset-2 hover:text-slate-950"
                        >
                          Configure AI
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Locked Phase 3 Footer */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50/60 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-slate-600 flex items-center gap-1.5">
                      <Lock className="h-3 w-3 text-slate-400 shrink-0" aria-hidden="true" />
                      Phase 3 Remediation Placeholder (Write-back locked)
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 truncate mt-0.5">
                      {inc.remediationPlaceholder.command} — {inc.remediationPlaceholder.description}
                    </p>
                  </div>
                  <StatusLabel status="locked" compact />
                </div>
              </article>
            );
          })}
        </div>
      )}

      {ackTarget && (
        <AcknowledgeModal
          targetLabel={`${ackTarget.id} · ${ackTarget.rootCauseHostname}`}
          onConfirm={(owner, note) => onAcknowledgeIncident(ackTarget.id, owner, note)}
          onClose={() => setAckTarget(null)}
        />
      )}
    </div>
  );
}
