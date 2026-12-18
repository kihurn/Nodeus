import { useEffect } from "react";
import { Lock, ShieldAlert, Terminal, Undo2, X } from "lucide-react";

interface ProposeConfigModalProps {
  open: boolean;
  hostname: string;
  ip?: string;
  title: string;
  summary: string;
  cliPreview: string[];
  rollbackPreview?: string[];
  onClose: () => void;
}

export function ProposeConfigModal({
  open,
  hostname,
  ip,
  title,
  summary,
  cliPreview,
  rollbackPreview,
  onClose,
}: ProposeConfigModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Propose Config Change for ${hostname}`}
    >
      <div
        className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-2xl rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-4 bg-slate-50/70">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                <Lock className="h-3 w-3 text-slate-500" aria-hidden="true" />
                Human-in-the-Loop Approval Required (Phase 3)
              </span>
              <span className="font-mono text-xs text-slate-500">
                {hostname}
                {ip ? ` (${ip})` : ""}
              </span>
            </div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close proposed change modal"
            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-medium">Phase 1 Read-Only Safeguard Active</p>
              <p className="text-amber-800/90 leading-relaxed">
                Nodeus Phase 1 collects telemetry over ICMP and read-only SSH only. Interactive CLI commit / write-back is disabled until Phase 3 approval workflows are enabled.
              </p>
            </div>
          </div>

          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Change Intent
            </p>
            <p className="text-xs text-slate-700 leading-relaxed">{summary}</p>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50/80 overflow-hidden">
            <div className="border-b border-slate-200 bg-white px-3.5 py-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                <Terminal className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                Read-Only Candidate CLI Preview
              </span>
              <span className="font-mono text-[10px] text-slate-500">dry-run only</span>
            </div>
            <pre className="p-3.5 font-mono text-xs text-slate-800 overflow-x-auto leading-relaxed">
              {cliPreview.join("\n")}
            </pre>
          </div>

          {rollbackPreview && rollbackPreview.length > 0 && (
            <div className="rounded-md border border-slate-200 bg-slate-50/60 overflow-hidden">
              <div className="border-b border-slate-200 bg-white px-3.5 py-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                  <Undo2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  Prepared Rollback Sequence
                </span>
                <span className="font-mono text-[10px] text-slate-500">auto-generated</span>
              </div>
              <pre className="p-3.5 font-mono text-xs text-slate-600 overflow-x-auto leading-relaxed">
                {rollbackPreview.join("\n")}
              </pre>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500 font-mono">
            Write access locked · Phase 1 read-only SSH credential
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-400 cursor-not-allowed"
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>Push Config (Phase 3 Locked)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              Close Preview
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
