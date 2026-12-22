import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { apiFetch } from "../lib/auth-client";
import { formatRelativeTime } from "../utils/time";

interface SshHostKeyRecord {
  id: string;
  host_ip: string;
  hostname: string | null;
  key_type: string;
  fingerprint_sha256: string;
  status: "pinned" | "drift_alert";
  first_seen_at: string;
  last_seen_at: string;
  last_verified_by: string | null;
  previous_fingerprint_sha256: string | null;
}

interface SshHostKeysSectionProps {
  isAdmin: boolean;
  isOfflineOrPreview: boolean;
  isSandbox?: boolean;
}

export function SshHostKeysSection({
  isAdmin,
  isOfflineOrPreview,
  isSandbox = false,
}: SshHostKeysSectionProps) {
  const [keys, setKeys] = useState<SshHostKeyRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trustingId, setTrustingId] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    if (isOfflineOrPreview || isSandbox) {
      setKeys([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch("/api/security/ssh-host-keys");
      if (!res.ok) {
        if (res.status === 403 || res.status === 401) {
          setKeys([]);
          return;
        }
        throw new Error(`Could not load host keys (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { hostKeys?: SshHostKeyRecord[] };
      setKeys(Array.isArray(data.hostKeys) ? data.hostKeys : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load SSH host keys.");
    } finally {
      setLoading(false);
    }
  }, [isOfflineOrPreview, isSandbox]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleReTrust = async (id: string) => {
    if (!isAdmin || isSandbox) return;
    setTrustingId(id);
    setError(null);
    try {
      const res = await apiFetch(`/api/security/ssh-host-keys/${encodeURIComponent(id)}/trust`, {
        method: "POST",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        throw new Error(body.message || body.error || `Failed to re-trust key (HTTP ${res.status})`);
      }
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not re-trust host key.");
    } finally {
      setTrustingId(null);
    }
  };

  const driftCount = keys.filter((k) => k.status === "drift_alert").length;

  return (
    <section
      aria-label="SSH host-key pinning"
      className="rounded-lg border border-[#e8e8ec] bg-white p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#0e0e10]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#0e0e10]">
              Known switch identities (SSH keys)
            </h2>
            {driftCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-red-700 tabular-nums">
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                {driftCount} drift alert{driftCount > 1 ? "s" : ""}
              </span>
            )}
          </div>
          <p className="text-xs text-[#52525b] leading-relaxed">
            First-seen SSH fingerprints are pinned per host. Unexpected key changes automatically
            block discovery probing until an admin verifies and re-trusts the new fingerprint.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadKeys()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 text-xs font-medium text-[#0e0e10] hover:bg-[#fafafa] transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      )}

      {isSandbox ? (
        <div className="rounded-md border border-[#e8e8ec] bg-[#fafafa] px-4 py-3 text-xs text-[#52525b]">
          SSH host-key verification is disabled inside Sample Sandbox mode.
        </div>
      ) : keys.length === 0 ? (
        <div className="rounded-md border border-[#e8e8ec] bg-[#fafafa] px-4 py-4 text-xs text-[#52525b]">
          No pinned SSH host keys recorded yet. Fingerprints populate automatically after your first
          seed preflight or discovery scan.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-[#e8e8ec]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e8e8ec] bg-[#fafafa] text-[11px] font-medium text-[#71717a]">
                <th className="py-2 px-3">Host</th>
                <th className="py-2 px-3">Key Type</th>
                <th className="py-2 px-3">SHA-256 Fingerprint</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Last Seen</th>
                <th className="py-2 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e8e8ec]">
              {keys.map((item) => (
                <tr key={item.id} className="hover:bg-[#fafafa]">
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="font-mono font-semibold text-[#0e0e10]">{item.host_ip}</div>
                    {item.hostname && (
                      <div className="font-mono text-[10px] text-[#71717a]">{item.hostname}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#52525b]">
                    {item.key_type}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[10px] text-[#52525b] max-w-[280px]">
                    <div className="truncate" title={item.fingerprint_sha256}>
                      {item.fingerprint_sha256}
                    </div>
                    {item.previous_fingerprint_sha256 && (
                      <div
                        className="truncate text-red-700 mt-0.5"
                        title={`Previous: ${item.previous_fingerprint_sha256}`}
                      >
                        Prev: {item.previous_fingerprint_sha256}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {item.status === "drift_alert" ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-red-700">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        Drift Alert
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Pinned
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#71717a] tabular-nums whitespace-nowrap">
                    {formatRelativeTime(item.last_seen_at)}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    {item.status === "drift_alert" && isAdmin ? (
                      <button
                        type="button"
                        disabled={trustingId === item.id}
                        onClick={() => void handleReTrust(item.id)}
                        className="inline-flex items-center gap-1 rounded bg-[#0e0e10] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#27272a] transition-colors disabled:opacity-50"
                      >
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        <span>Re-trust Key</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#71717a]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
