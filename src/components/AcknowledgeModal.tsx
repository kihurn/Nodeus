import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, X } from "lucide-react";

interface AcknowledgeModalProps {
  targetLabel: string;
  initialOwner?: string;
  initialNote?: string;
  onConfirm: (owner: string, note: string) => Promise<void> | void;
  onClose: () => void;
}

const QUICK_NOTES = [
  "SFP replacement dispatched",
  "Investigating fiber uplink",
  "Coordinating with building facilities",
];

export function AcknowledgeModal({
  targetLabel,
  initialOwner = "NOC Engineer",
  initialNote = "",
  onConfirm,
  onClose,
}: AcknowledgeModalProps) {
  const [owner, setOwner] = useState(initialOwner);
  const [note, setNote] = useState(initialNote || "SFP replacement dispatched");
  const [submitting, setSubmitting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !submitting) {
        e.preventDefault();
        formRef.current?.requestSubmit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, submitting]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onConfirm(owner, note);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#21201e]/35 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Acknowledge ${targetLabel}`}
    >
      <form
        ref={formRef}
        onSubmit={(e) => void handleSubmit(e)}
        className="nodeus-pop-in w-full max-w-md rounded-lg border border-[#c4c4ca] bg-[#ffffff] p-5 shadow-xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#21201e]">
              Acknowledge Alert
            </h3>
            <p className="mt-0.5 font-mono text-xs text-[#6e6a62] truncate">
              {targetLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close acknowledgement dialog"
            className="rounded-md p-1 text-[#6e6a62] hover:bg-[#e9e9eb] hover:text-[#21201e] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor="ack-owner" className="block text-xs font-medium text-[#21201e] mb-1">
              Owner
            </label>
            <input
              id="ack-owner"
              type="text"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              required
              placeholder="e.g. Wong KH"
              className="w-full rounded-md border border-[#d7d7db] bg-[#e9e9eb]/60 px-3 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
          </div>

          <div>
            <label htmlFor="ack-note" className="block text-xs font-medium text-[#21201e] mb-1">
              Note
            </label>
            <input
              id="ack-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              required
              placeholder="e.g. SFP replacement dispatched"
              className="w-full rounded-md border border-[#d7d7db] bg-[#e9e9eb]/60 px-3 py-1.5 text-xs text-[#21201e] focus:border-[#c4c4ca] focus:bg-[#ffffff] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_NOTES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNote(preset)}
                  className="rounded border border-[#d7d7db] bg-[#e9e9eb]/70 px-2 py-0.5 text-[11px] text-[#54514b] hover:bg-[#e9e9eb] hover:text-[#21201e] transition-colors"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-mono text-[10px] text-[#6e6a62]">
            {isMac ? "Esc Close · ⌘↵ Submit" : "Esc Close · Ctrl+Enter Submit"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#d7d7db] bg-[#ffffff] px-3 py-1.5 text-xs font-medium text-[#54514b] hover:bg-[#e9e9eb] hover:text-[#21201e] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#21201e] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-60 transition-colors"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submitting ? "Saving..." : "Save"}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
