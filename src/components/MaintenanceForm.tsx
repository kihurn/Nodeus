import { useState, type FormEvent } from "react";
import { ActionError, useAction } from "../hooks/useAction";

// The server allows at most 72 hours
const HOURS = [1, 2, 4, 8, 24, 72];

export function MaintenanceForm({
  onStart,
  onClose,
}: {
  onStart: (hours: number, reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [hours, setHours] = useState(2);
  const [reason, setReason] = useState("");
  const action = useAction();
  const field =
    "w-full rounded-md border border-hairline bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-strong focus:outline-none focus:ring-2 focus:ring-gold/70";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await action.run(() => onStart(hours, reason.trim()))) onClose();
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <div>
        <h3 className="text-xs font-semibold text-ink">Maintenance window</h3>
        <p className="text-[11px] text-ink-muted">Alerts are muted during planned work.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label className="block text-[11px] font-medium text-ink-soft">
          Duration
          <select value={hours} onChange={(e) => setHours(Number(e.target.value))} className={`mt-1 ${field}`}>
            {HOURS.map((h) => (
              <option key={h} value={h}>
                {h} {h === 1 ? "hour" : "hours"}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-[11px] font-medium text-ink-soft">
          Reason
          <input
            type="text"
            required
            pattern=".*\S.*"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. firmware upgrade"
            className={`mt-1 ${field}`}
          />
        </label>
      </div>
      <ActionError error={action.error} />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-ink-soft hover:text-ink"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={action.busy}
          className="rounded-md border border-ink bg-ink px-3 py-1 text-xs font-medium text-white hover:bg-ink-hover disabled:opacity-60"
        >
          Start maintenance
        </button>
      </div>
    </form>
  );
}
