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
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onClose();
      }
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
      aria-label={`Change preview for ${hostname}`}
    >
      <div
        className="fixed inset-0 bg-[#21201e]/35 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="nodeus-pop-in relative z-10 w-full max-w-2xl rounded-lg border border-[#c4c4ca] bg-[#ffffff] shadow-xl overflow-hidden">
        <div className="border-b border-[#d7d7db] px-5 py-4 flex items-start justify-between gap-4 bg-[#e9e9eb]/60">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#c4c4ca] bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-semibold text-[#21201e]">
                <Lock className="h-3 w-3 text-[#6e6a62]" aria-hidden="true" />
                Approval Required
              </span>
              <span className="font-mono text-xs text-[#6e6a62]">
                {hostname}
                {ip ? ` (${ip})` : ""}
              </span>
            </div>
            <h3 className="text-sm font-semibold text-[#21201e]">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close change preview"
            className="rounded-md border border-[#d7d7db] bg-[#ffffff] p-1.5 text-[#6e6a62] hover:text-[#21201e] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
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
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6e6a62]">
              Intent
            </p>
            <p className="text-xs text-[#21201e] leading-relaxed">{summary}</p>
          </div>

          <div className="rounded-md border border-[#d7d7db] bg-[#e9e9eb]/60 overflow-hidden">
            <div className="border-b border-[#d7d7db] bg-[#ffffff] px-3.5 py-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#21201e]">
                <Terminal className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />
                Candidate CLI Preview
              </span>
              <span className="font-mono text-[10px] text-[#6e6a62]">dry-run</span>
            </div>
            <pre className="p-3.5 font-mono text-xs text-[#21201e] overflow-x-auto leading-relaxed">
              {cliPreview.join("\n")}
            </pre>
          </div>

          {rollbackPreview && rollbackPreview.length > 0 && (
            <div className="rounded-md border border-[#d7d7db] bg-[#e9e9eb]/45 overflow-hidden">
              <div className="border-b border-[#d7d7db] bg-[#ffffff] px-3.5 py-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#54514b]">
                  <Undo2 className="h-3.5 w-3.5 text-[#6e6a62]" aria-hidden="true" />
                  Rollback Sequence
                </span>
                <span className="font-mono text-[10px] text-[#6e6a62]">auto-prepared</span>
              </div>
              <pre className="p-3.5 font-mono text-xs text-[#54514b] overflow-x-auto leading-relaxed">
                {rollbackPreview.join("\n")}
              </pre>
            </div>
          )}
        </div>

        <div className="border-t border-[#d7d7db] bg-[#e9e9eb]/60 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-[#6e6a62] font-mono">
            Read-only SSH · {isMac ? "Esc Close · ⌘↵ Submit" : "Esc Close · Ctrl+Enter Submit"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-[#e9e9eb] px-3 py-1.5 text-xs font-medium text-[#6e6a62] cursor-not-allowed whitespace-nowrap"
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>Commit Disabled</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-[#21201e] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] transition-colors whitespace-nowrap"
            >
              Close Preview
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
