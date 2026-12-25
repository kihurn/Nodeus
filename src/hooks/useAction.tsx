import { useState } from "react";

/** Runs a change and keeps its error next to the button. Polling never clears it. */
export function useAction() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (work: () => unknown): Promise<boolean> => {
    setBusy(true);
    setError("");
    try {
      await work();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run, clear: () => setError("") };
}

export function ActionError({ error }: { error: string }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#b91c1c]">
      {error}
    </p>
  );
}
