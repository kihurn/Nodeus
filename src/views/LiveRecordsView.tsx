import { useEffect, useState } from "react";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { useAppInfo } from "../components/AppContext";
import { apiJson } from "../lib/auth-client";
import { formatRelativeTime } from "../utils/time";

export interface NetboxState {
  configured: boolean;
  site: string;
  at: string | null;
  error: string | null;
  differences: Array<{
    id: string;
    deviceId: string | null;
    hostname: string;
    title: string;
    recorded: string;
    found: string;
  }>;
}

/** Where the record (NetBox) and the real switch disagree. */
export function LiveRecordsView({ onSelectDevice }: { onSelectDevice: (id: string) => void }) {
  const [state, setState] = useState<NetboxState | null>(null);
  const { canOperate } = useAppInfo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiJson<NetboxState>("/api/netbox").then(setState, (e: Error) => setError(e.message));
  }, []);

  const sync = async () => {
    setBusy(true);
    setError("");
    try {
      setState(await apiJson<NetboxState>("/api/netbox/sync", { method: "POST" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!state) return <p className="text-xs text-ink-muted">{error || "Loading..."}</p>;
  if (!state.configured) {
    return (
      <p className="rounded-lg border border-hairline bg-surface p-5 text-xs text-ink-soft">
        NetBox is not connected. Set NETBOX_URL and NETBOX_TOKEN to compare the record with the real
        switches.
      </p>
    );
  }
  const problem = error || state.error;
  return (
    <section className="rounded-lg border border-hairline bg-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Record against reality</h2>
          <p className="text-xs text-ink-muted">
            NetBox site {state.site}, {state.at ? `compared ${formatRelativeTime(state.at)}` : "not compared yet"}. Nodeus never
            overwrites NetBox: correct the record there, or fix the switch.
          </p>
        </div>
        {canOperate && (
        <button
          type="button"
          onClick={() => void sync()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-hover disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> {busy ? "Comparing..." : "Compare now"}
        </button>
        )}
      </div>
      {problem && <p role="alert" className="px-5 py-3 text-xs text-down-ink">{problem}</p>}
      {state.differences.length === 0 && (!state.at || problem) ? (
        <p className="px-5 py-6 text-xs text-ink-soft">
          {problem ? "The record could not be compared." : "No comparison yet."}
        </p>
      ) : state.differences.length === 0 ? (
        <p className="flex items-center gap-2 px-5 py-6 text-xs text-ink-soft">
          <CheckCircle2 className="h-4 w-4 text-up-ink" aria-hidden="true" /> Every device matches its
          record.
        </p>
      ) : (
        <table className="w-full text-left text-xs">
          <thead className="bg-canvas text-ink-soft">
            <tr>
              <th className="px-5 py-2.5 font-semibold">Device</th>
              <th className="px-3 py-2.5 font-semibold">Difference</th>
              <th className="px-3 py-2.5 font-semibold">In NetBox</th>
              <th className="px-3 py-2.5 font-semibold">On the switch</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline/60">
            {state.differences.map((d) => (
              <tr key={d.id}>
                <td className="px-5 py-3">
                  <button
                    type="button"
                    onClick={() => d.deviceId && onSelectDevice(d.deviceId)}
                    className="font-mono font-semibold underline underline-offset-2"
                  >
                    {d.hostname}
                  </button>
                </td>
                <td className="px-3 py-3">{d.title}</td>
                <td className="px-3 py-3 font-mono">{d.recorded}</td>
                <td className="px-3 py-3 font-mono">{d.found}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
