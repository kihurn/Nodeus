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
import { useAppInfo } from "../components/AppContext";
import { ActionError, useAction } from "../hooks/useAction";
import { StatusLabel } from "../components/StatusLabel";
import { apiFetch } from "../lib/auth-client";
import type { AiGatewayConfig, AiIncident } from "../types/nodeus";
import { formatClock } from "../utils/time";

interface LiveDiagnosisResult {
  status: "ok" | "fallback" | "busy";
  diagnosis: string | null;
  fallbackReason: string | null;
  latencyMs: number;
  model: string | null;
  scrubSummary: {
    secretsRedacted: number;
    piiRedacted: number;
    entitiesTokenized: number;
  } | null;
}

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
  canRunAi?: boolean;
  isOfflineOrPreview?: boolean;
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
  canRunAi = false,
  isOfflineOrPreview = false,
}: PlaceholderViewProps) {
  const [ackTarget, setAckTarget] = useState<AiIncident | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const { canOperate } = useAppInfo();
  const action = useAction();
  const [runningIncidentId, setRunningIncidentId] = useState<string | null>(null);
  const [diagnoses, setDiagnoses] = useState<Record<string, LiveDiagnosisResult>>({});

  const aiOnline =
    aiGateway.enabled && aiGateway.status === "online" && aiGateway.target !== "none";

  const noAnswer = aiOnline
    ? "The AI did not answer. The checks on the left still run."
    : "AI is off. The checks on the left still run.";

  const activeIncident = selectedIncidentId
    ? incidents.find((i) => i.id === selectedIncidentId) ?? incidents[0]
    : incidents[0];

  const handleCopy = (command: string) => {
    void navigator.clipboard?.writeText(command);
    setCopiedCmd(command);
    window.setTimeout(() => setCopiedCmd(null), 1500);
  };

  const handleRunScrubbedDiagnosis = async (inc: AiIncident) => {
    if (isOfflineOrPreview || !canRunAi) {
      setDiagnoses((prev) => ({
        ...prev,
        [inc.id]: {
          status: "fallback",
          diagnosis: null,
          fallbackReason: isOfflineOrPreview
            ? "Sign in with an authenticated Operator or Admin account (with MFA) to run live scrubbed AI diagnosis."
            : "Your role does not permit triggering AI diagnostics.",
          latencyMs: 0,
          model: null,
          scrubSummary: null,
        },
      }));
      return;
    }

    setRunningIncidentId(inc.id);
    try {
      const res = await apiFetch("/api/ai/diagnose", {
        method: "POST",
        body: JSON.stringify({
          incidentTitle: inc.title,
          deterministicSummary: inc.deterministicSummary,
          interfaceErrors: inc.interfaceErrorsSummary,
          hostname: inc.rootCauseHostname,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<LiveDiagnosisResult> & {
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setDiagnoses((prev) => ({
          ...prev,
          [inc.id]: {
            status: res.status === 429 ? "busy" : "fallback",
            diagnosis: null,
            fallbackReason:
              data.fallbackReason ||
              data.message ||
              data.error ||
              noAnswer,
            latencyMs: 0,
            model: null,
            scrubSummary: null,
          },
        }));
        return;
      }

      setDiagnoses((prev) => ({
        ...prev,
        [inc.id]: {
          status: data.status ?? "fallback",
          diagnosis: data.diagnosis ?? null,
          fallbackReason:
            data.fallbackReason ??
            (data.status === "ok" ? null : noAnswer),
          latencyMs: data.latencyMs ?? 0,
          model: data.model ?? null,
          scrubSummary: data.scrubSummary ?? null,
        },
      }));
    } catch {
      setDiagnoses((prev) => ({
        ...prev,
        [inc.id]: {
          status: "fallback",
          diagnosis: null,
          fallbackReason: noAnswer,
          latencyMs: 0,
          model: null,
          scrubSummary: null,
        },
      }));
    } finally {
      setRunningIncidentId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Summary Card */}
      <section className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 max-w-2xl">
          <div className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-md border border-strong bg-inset text-ink shrink-0">
            <Bot className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">
                Diagnostics &amp; Incidents
              </h2>
              <StatusLabel
                status={aiOnline ? "ai" : "disabled"}
                label={aiOnline ? "AI set up" : "AI off"}
                compact
              />
            </div>
            <p className="mt-1 text-xs text-ink-soft leading-relaxed">
              Problems found by ping and read-only SSH checks. AI is optional.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!aiOnline && (
            <button
              type="button"
              onClick={onConfigureAi}
              className="rounded-md border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-hover transition-colors whitespace-nowrap"
            >
              Configure AI
            </button>
          )}
          {selectedIncidentId && (
            <button
              type="button"
              onClick={onClearContext}
              className="rounded-md border border-hairline bg-inset px-3 py-1.5 text-xs font-medium text-ink hover:bg-hairline transition-colors whitespace-nowrap"
            >
              Show all
            </button>
          )}
          <button
            type="button"
            onClick={onBackToOverview}
            className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft hover:text-ink hover:bg-inset transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Overview</span>
          </button>
        </div>
      </section>

      <ActionError error={action.error} />

      {/* Incident Cards */}
      {incidents.length === 0 ? (
        <section className="rounded-lg border border-hairline bg-surface nodeus-card-depth p-10 text-center space-y-2">
          <p className="text-sm font-medium text-ink">No active incidents</p>
          <p className="text-xs text-ink-muted">
            No device is down or slow. Devices not checked yet are not counted.
          </p>
        </section>
      ) : (
        <div className="nodeus-stagger space-y-4">
          {incidents.map((inc) => {
            const isAck = Boolean(inc.acknowledgement?.acknowledged);
            const isFocused = activeIncident?.id === inc.id && Boolean(selectedIncidentId);

            return (
              <article
                key={inc.id}
                className={`rounded-lg border bg-surface p-5 space-y-4 transition-colors ${
                  isFocused
                    ? "border-strong ring-2 ring-gold/25"
                    : "border-hairline"
                } ${isAck ? "opacity-80" : ""}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <span className="font-mono tabular-nums">{formatClock(inc.createdAt)}</span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => onSelectDevice(inc.rootCauseDeviceId)}
                        className="font-mono font-semibold text-ink hover:text-warn-ink underline decoration-strong decoration-2 underline-offset-2"
                      >
                        {inc.rootCauseHostname}
                      </button>
                      {inc.confidence !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold text-sky-700">
                            {inc.confidence}% AI confidence
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="text-base font-semibold text-ink">{inc.title}</h3>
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
                    {!canOperate ? null : !isAck ? (
                      <button
                        type="button"
                        onClick={() => setAckTarget(inc)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-inset transition-colors"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                        <span>Acknowledge</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void action.run(() => onClearIncidentAck(inc.id))}
                        className="rounded-md border border-hairline bg-inset px-2.5 py-1 text-xs font-medium text-ink-soft hover:text-ink transition-colors"
                      >
                        Clear Ack
                      </button>
                    )}
                  </div>
                </div>

                {inc.acknowledgement?.acknowledged && (
                  <div className="rounded-md border border-hairline bg-inset px-3.5 py-2 text-xs text-ink">
                    <span className="font-semibold">Acknowledged by {inc.acknowledgement.owner}:</span>{" "}
                    {inc.acknowledgement.note}
                  </div>
                )}

                {inc.suppressedChildHostnames.length > 0 && (
                  <div className="rounded-md border border-hairline bg-canvas px-3.5 py-2.5 space-y-1">
                    <p className="text-xs font-medium text-ink flex items-center gap-1.5">
                      <GitBranch className="h-3.5 w-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                      {inc.suppressedChildHostnames.length} device(s) behind it are unreachable too
                    </p>
                    <p className="font-mono text-[11px] text-ink-muted">
                      {inc.suppressedChildHostnames.join(", ")}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-hairline pt-4">
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-ink">
                      What we checked
                    </p>
                    <p className="text-xs text-ink-soft leading-relaxed">
                      {inc.deterministicSummary}
                    </p>
                    <p className="font-mono text-[11px] text-ink-muted pt-1">
                      Counters: {inc.interfaceErrorsSummary}
                    </p>
                  </div>

                  {(() => {
                    const liveDiag = diagnoses[inc.id];
                    const isRunning = runningIncidentId === inc.id;
                    return (
                      <div className="space-y-2.5">
                        {liveDiag?.status === "ok" && liveDiag.diagnosis ? (
                          <div className="rounded-md border border-sky-200 bg-sky-50/50 p-3.5 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs font-semibold text-sky-800">
                                AI answer
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-medium">
                                {liveDiag.scrubSummary && (
                                  <span className="rounded border border-sky-200 bg-surface px-1.5 py-0.5 text-ink">
                                    {liveDiag.scrubSummary.secretsRedacted} secrets removed ·{" "}
                                    {liveDiag.scrubSummary.entitiesTokenized} names hidden
                                  </span>
                                )}
                                <span className="text-ink-muted">{liveDiag.latencyMs}ms</span>
                              </div>
                            </div>
                            <p className="text-xs text-ink leading-relaxed whitespace-pre-wrap">
                              {liveDiag.diagnosis}
                            </p>
                          </div>
                        ) : inc.aiHypothesis ? (
                          <div className="space-y-2.5">
                            <div className="space-y-1">
                              <p className="text-xs font-semibold text-sky-700">
                                Likely cause (AI)
                              </p>
                              <p className="text-xs text-ink leading-relaxed">
                                {inc.aiHypothesis}
                              </p>
                            </div>

                            {inc.suggestedChecks && inc.suggestedChecks.length > 0 && (
                              <div className="space-y-1.5">
                                <p className="text-xs font-medium text-ink-soft flex items-center gap-1.5">
                                  <Terminal className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                                  Suggested read-only SSH checks
                                </p>
                                <div className="divide-y divide-hairline rounded-md border border-hairline bg-canvas">
                                  {inc.suggestedChecks.map((chk) => (
                                    <div
                                      key={chk.command}
                                      className="px-3 py-2 flex items-center justify-between gap-3"
                                    >
                                      <div className="min-w-0">
                                        <p className="font-mono text-[11px] text-ink truncate">
                                          <span className="text-ink-muted">{chk.targetHostname}# </span>
                                          {chk.command}
                                        </p>
                                        <p className="text-[11px] text-ink-muted truncate">
                                          {chk.purpose}
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleCopy(chk.command)}
                                        className="rounded border border-hairline bg-surface px-2 py-1 text-[11px] text-ink-soft hover:text-ink shrink-0 inline-flex items-center gap-1"
                                      >
                                        {copiedCmd === chk.command ? (
                                          <>
                                            <Check className="h-3 w-3 text-up-ink" aria-hidden="true" />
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
                          <div className="rounded-md border border-hairline bg-canvas p-3.5 flex flex-col justify-between gap-2">
                            <p className="text-xs font-semibold text-ink">
                              AI help (optional)
                            </p>
                            <p className="text-xs text-ink-muted leading-relaxed">
                              {liveDiag?.fallbackReason ||
                                (aiOnline
                                  ? canOperate ? "Not asked yet. Press Ask AI." : "Your role cannot ask the AI."
                                  : "AI is off. The checks on the left still run.")}
                            </p>
                          </div>
                        )}

                        {liveDiag && liveDiag.status !== "ok" && inc.aiHypothesis && (
                          <p className="text-[11px] text-ink-muted">
                            {liveDiag.fallbackReason}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-2.5">
                          {canOperate && (
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => void handleRunScrubbedDiagnosis(inc)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-hover disabled:opacity-60 transition-colors"
                          >
                            <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {isRunning ? "Asking..." : "Ask AI"}
                            </span>
                          </button>
                          )}
                          <button
                            type="button"
                            onClick={onConfigureAi}
                            className="text-xs font-medium text-ink-soft underline decoration-strong underline-offset-2 hover:text-ink"
                          >
                            Settings
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Read-Only Remediation Preview Footer */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-hairline bg-canvas px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-ink-soft flex items-center gap-1.5">
                      <Lock className="h-3 w-3 text-ink-muted shrink-0" aria-hidden="true" />
                      Suggested next step (nothing is changed)
                    </p>
                    <p className="font-mono text-[11px] text-ink-muted truncate mt-0.5">
                      {inc.remediationPreview.command} — {inc.remediationPreview.description}
                    </p>
                  </div>
                  <StatusLabel status="locked" label="Read-Only" compact />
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
