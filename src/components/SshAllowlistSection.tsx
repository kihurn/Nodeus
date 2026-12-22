import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Lock, ShieldAlert, Terminal } from "lucide-react";
import { apiFetch } from "../lib/auth-client";

interface ActionSpec {
  id: string;
  label: string;
  description: string;
  params: Array<{
    name: string;
    label: string;
    required: boolean;
    placeholder: string;
  }>;
  templates: Record<"cisco_iosxe" | "huawei_vrp" | "aruba_aoscx", string>;
}

interface SshAllowlistSectionProps {
  canInspect: boolean;
  isOfflineOrPreview: boolean;
}

export function SshAllowlistSection({
  canInspect,
  isOfflineOrPreview,
}: SshAllowlistSectionProps) {
  const [actions, setActions] = useState<ActionSpec[]>([]);
  const [vendor, setVendor] = useState<"cisco_iosxe" | "huawei_vrp" | "aruba_aoscx">(
    "cisco_iosxe",
  );
  const [actionId, setActionId] = useState("show_interface_detail");
  const [paramValue, setParamValue] = useState("Gi1/0/1");
  const [result, setResult] = useState<
    | { ok: true; command: string }
    | { ok: false; error: string }
    | null
  >(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!canInspect || isOfflineOrPreview) return;
    let cancelled = false;
    void apiFetch("/api/diagnostics/actions").then(async (res) => {
      if (!res.ok || cancelled) return;
      const payload = (await res.json()) as { actions?: ActionSpec[] };
      if (!cancelled && payload.actions?.length) {
        setActions(payload.actions);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canInspect, isOfflineOrPreview]);

  if (!canInspect) return null;

  const selectedSpec = actions.find((a) => a.id === actionId);
  const activeParam = selectedSpec?.params[0];

  const handleValidate = async (e: FormEvent) => {
    e.preventDefault();
    setChecking(true);
    setResult(null);
    try {
      const params: Record<string, unknown> = {};
      if (activeParam && paramValue.trim()) {
        params[activeParam.name] = paramValue.trim();
      }
      const res = await apiFetch("/api/diagnostics/preview-command", {
        method: "POST",
        body: JSON.stringify({ vendor, action: actionId, params }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        command?: string;
        error?: string;
      };
      if (res.ok && data.ok && data.command) {
        setResult({ ok: true, command: data.command });
      } else {
        setResult({ ok: false, error: data.error || "Command rejected by SSH guard." });
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <section
      aria-label="Read-only SSH command allowlist"
      className="rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#21201e]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#21201e]">
              Read-Only SSH Command Guardrail
            </h2>
            <span className="inline-flex items-center gap-1 rounded border border-[#d7d7db] bg-[#f5f5f6] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#54514b]">
              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
              ALLOWLIST ONLY
            </span>
          </div>
          <p className="text-xs text-[#54514b]">
            Free-form CLI strings and write/config/reload keywords are blocked at the server before
            reaching any switch.
          </p>
        </div>
      </div>

      {isOfflineOrPreview ? (
        <p className="text-xs text-[#6e6a62]">
          Sign in with an authenticated Operator or Admin account to test live allowlist parameter
          validation against <span className="font-mono">/api/diagnostics/preview-command</span>.
        </p>
      ) : (
        <>
          <form onSubmit={(e) => void handleValidate(e)} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <select
              value={vendor}
              aria-label="Switch vendor"
              onChange={(e) =>
                setVendor(e.target.value as "cisco_iosxe" | "huawei_vrp" | "aruba_aoscx")
              }
              className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-2 text-xs text-[#21201e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            >
              <option value="cisco_iosxe">Cisco IOS-XE</option>
              <option value="huawei_vrp">Huawei VRP</option>
              <option value="aruba_aoscx">Aruba AOS-CX</option>
            </select>

            <select
              value={actionId}
              aria-label="Read-only action"
              onChange={(e) => {
                const next = e.target.value;
                setActionId(next);
                const nextSpec = actions.find((a) => a.id === next);
                setParamValue(nextSpec?.params[0]?.placeholder ?? "");
                setResult(null);
              }}
              className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-2 text-xs text-[#21201e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            >
              {actions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>

            <input
              type="text"
              placeholder={activeParam ? activeParam.placeholder : "No parameters required"}
              disabled={!activeParam}
              value={activeParam ? paramValue : ""}
              onChange={(e) => setParamValue(e.target.value)}
              aria-label="Command parameter"
              className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 font-mono text-xs text-[#21201e] disabled:opacity-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />

            <button
              type="submit"
              disabled={checking || actions.length === 0}
              className="rounded-md border border-[#21201e] bg-[#21201e] px-3 py-2 text-xs font-medium text-white hover:bg-[#36332f] disabled:opacity-60 whitespace-nowrap"
            >
              {checking ? "Validating..." : "Validate Command"}
            </button>
          </form>

          {result && (
            <div
              role={result.ok ? "status" : "alert"}
              className={`rounded-md border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                result.ok
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-red-200 bg-red-50 text-red-800"
              }`}
            >
              {result.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="min-w-0">
                {result.ok ? (
                  <p className="font-mono break-all">
                    <span className="font-semibold">Approved read-only:</span> {result.command}
                  </p>
                ) : (
                  <p>
                    <span className="font-semibold">Blocked:</span> {result.error}
                  </p>
                )}
              </div>
            </div>
          )}

          <p className="text-[11px] text-[#6e6a62]">
            Try entering <span className="font-mono text-[#21201e]">Gi1/0/1; reload</span> to verify
            command injection attempts are rejected and audited.
          </p>
        </>
      )}
    </section>
  );
}
