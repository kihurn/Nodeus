import { Lock, ShieldAlert, Terminal, Undo2, X } from "lucide-react";

import { Modal } from "./Modal";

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
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  if (!open) return null;

  return (
    <Modal label={`Change preview for ${hostname}`} onClose={onClose} className="flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-ink/35 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onClose();
          }
        }}
        className="nodeus-pop-in relative z-10 w-full max-w-2xl rounded-lg border border-strong bg-surface shadow-xl overflow-hidden">
        <div className="border-b border-hairline px-5 py-4 flex items-start justify-between gap-4 bg-inset/60">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-strong bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                <Lock className="h-3 w-3 text-ink-muted" aria-hidden="true" />
                Approval Required
              </span>
              <span className="font-mono text-xs text-ink-muted">
                {hostname}
                {ip ? ` (${ip})` : ""}
              </span>
            </div>
            <h3 className="text-sm font-semibold text-ink">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close change preview"
            className="rounded-md border border-hairline bg-surface p-1.5 text-ink-muted hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75svh] overflow-y-auto">
          <div className="rounded-md border border-amber-200/90 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-semibold">Read-Only Mode Active</p>
              <p className="text-amber-900/85 leading-relaxed">
                Telemetry runs over ICMP and read-only SSH. Export or copy this dry-run CLI block to apply through your change ticket workflow.
              </p>
            </div>
          </div>

          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Intent
            </p>
            <p className="text-xs text-ink leading-relaxed">{summary}</p>
          </div>

          <div className="rounded-md border border-hairline bg-inset/60 overflow-hidden">
            <div className="border-b border-hairline bg-surface px-3.5 py-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                <Terminal className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                Candidate CLI Preview
              </span>
              <span className="font-mono text-[11px] font-medium text-ink-muted">dry-run</span>
            </div>
            <pre className="p-3.5 font-mono text-xs text-ink overflow-x-auto leading-relaxed">
              {cliPreview.join("\n")}
            </pre>
          </div>

          {rollbackPreview && rollbackPreview.length > 0 && (
            <div className="rounded-md border border-hairline bg-inset/45 overflow-hidden">
              <div className="border-b border-hairline bg-surface px-3.5 py-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink-soft">
                  <Undo2 className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  Rollback Sequence
                </span>
                <span className="font-mono text-[11px] font-medium text-ink-muted">auto-prepared</span>
              </div>
              <pre className="p-3.5 font-mono text-xs text-ink-soft overflow-x-auto leading-relaxed">
                {rollbackPreview.join("\n")}
              </pre>
            </div>
          )}
        </div>

        <div className="border-t border-hairline bg-inset/60 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-ink-muted font-mono">
            Read-only SSH · {isMac ? "Esc Close · ⌘↵ Submit" : "Esc Close · Ctrl+Enter Submit"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-inset px-3 py-1.5 text-xs font-medium text-ink-muted cursor-not-allowed whitespace-nowrap"
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>Commit Disabled</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-ink-hover transition-colors whitespace-nowrap"
            >
              Close Preview
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
