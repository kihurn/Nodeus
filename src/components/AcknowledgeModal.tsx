import { useState, type FormEvent } from "react";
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Acknowledge ${targetLabel}`}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Acknowledge Alert
            </h3>
            <p className="mt-0.5 font-mono text-xs text-slate-500 truncate">
              {targetLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close acknowledgement dialog"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label
              htmlFor="ack-owner"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Owner
            </label>
            <input
              id="ack-owner"
              type="text"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              required
              placeholder="e.g. Wong KH / NOC Shift B"
              className="w-full rounded-md border border-slate-200 bg-slate-50/75 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-400 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="ack-note"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Operator Note
            </label>
            <input
              id="ack-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              required
              placeholder="e.g. SFP replacement dispatched"
              className="w-full rounded-md border border-slate-200 bg-slate-50/75 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-400 focus:bg-white focus:outline-none"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_NOTES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNote(preset)}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{submitting ? "Saving..." : "Save Acknowledgement"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
