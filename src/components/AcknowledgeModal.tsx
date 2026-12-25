import { useRef, useState, type FormEvent } from "react";
import { CheckCircle2, X } from "lucide-react";
import { ActionError, useAction } from "../hooks/useAction";
import { useAppInfo } from "./AppContext";
import { Modal } from "./Modal";

interface AcknowledgeModalProps {
  targetLabel: string;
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
  onConfirm,
  onClose,
}: AcknowledgeModalProps) {
  const [owner, setOwner] = useState(useAppInfo().userName);
  const [note, setNote] = useState("");
  const action = useAction();
  const submitting = action.busy;
  const formRef = useRef<HTMLFormElement>(null);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (await action.run(() => onConfirm(owner, note))) onClose();
  };

  return (
    <Modal
      label={`Acknowledge ${targetLabel}`}
      onClose={onClose}
      className="flex items-center justify-center bg-ink/35 backdrop-blur-[1px] p-4"
    >
      <form
        ref={formRef}
        onSubmit={(e) => void handleSubmit(e)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !submitting) {
            e.preventDefault();
            formRef.current?.requestSubmit();
          }
        }}
        className="nodeus-pop-in w-full max-w-md rounded-lg border border-strong bg-surface p-5 shadow-xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              Acknowledge Alert
            </h3>
            <p className="mt-0.5 font-mono text-xs text-ink-muted truncate">
              {targetLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close acknowledgement dialog"
            className="rounded-md p-1 text-ink-muted hover:bg-inset hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor="ack-owner" className="block text-xs font-medium text-ink mb-1">
              Owner
            </label>
            <input
              id="ack-owner"
              type="text"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              required
              placeholder="e.g. Wong KH"
              className="w-full rounded-md border border-hairline bg-inset/60 px-3 py-1.5 text-xs text-ink focus:border-strong focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/70"
            />
          </div>

          <div>
            <label htmlFor="ack-note" className="block text-xs font-medium text-ink mb-1">
              Note
            </label>
            <input
              id="ack-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              required
              placeholder="e.g. SFP replacement dispatched"
              className="w-full rounded-md border border-hairline bg-inset/60 px-3 py-1.5 text-xs text-ink focus:border-strong focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/70"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_NOTES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNote(preset)}
                  className="rounded border border-hairline bg-inset/70 px-2 py-0.5 text-[11px] text-ink-soft hover:bg-inset hover:text-ink transition-colors"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        </div>

        <ActionError error={action.error} />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-mono text-[10px] text-ink-muted">
            {isMac ? "Esc Close · ⌘↵ Submit" : "Esc Close · Ctrl+Enter Submit"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft hover:bg-inset hover:text-ink transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-ink-hover disabled:opacity-60 transition-colors"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submitting ? "Saving..." : "Save"}</span>
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
