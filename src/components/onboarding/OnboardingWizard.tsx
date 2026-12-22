import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  Lock,
  Pause,
  Radar,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { apiFetch } from "../../lib/auth-client";
import type { OnboardingStatusResponse } from "../../services/dataTypes";
import {
  SmartTriagePanel,
  type DiscoveryBatchItem,
  type PersistentCandidateItem,
} from "./SmartTriagePanel";

interface HostnamePreviewRow {
  hostname: string;
  matched: boolean;
  building: string | null;
  floor: string | null;
  role: string | null;
  source: string;
}

interface PreflightResult {
  ok: boolean;
  hostIp: string;
  transportAttached: boolean;
  diagnostic: string;
  commandChecked: string;
  hostname: string | null;
  vendor: string | null;
  readOnlyLikely: boolean;
  privilegeHint: string | null;
  tofu: {
    status: string;
    firstSeen: boolean;
    changed: boolean;
    fingerprintSha256: string | null;
    message: string;
  };
  message: string;
}

interface ScanJobState {
  job: {
    id: string;
    status: string;
    stage: string;
    failed_subnets_json: string;
    error_summary: string | null;
  };
  progress: {
    hostsProbed?: number;
    aliveCount?: number;
    lldpNeighborsFound?: number;
    sshVerifiedCount?: number;
    candidatesSaved?: number;
    highConfidenceCount?: number;
    reviewQueueCount?: number;
    stages?: Array<{
      stage: string;
      label: string;
      status: string;
      detail: string;
    }>;
  };
  diagnostics?: {
    code?: string;
    message?: string;
    suggestions?: string[];
  };
}

interface OnboardingWizardProps {
  status: OnboardingStatusResponse | null;
  isSandbox: boolean;
  isAdmin: boolean;
  onEnterSandbox: () => void;
  onOpenSettings: () => void;
  onRefreshStatus: () => Promise<void>;
  onManagedChanged: () => Promise<void>;
}

const STEP_LABELS = [
  "Mode & Privacy",
  "Scope & Naming",
  "Credentials & Test",
  "One-Push Scan",
  "Review & Approve",
];

const DEFAULT_SAMPLE_HOSTNAMES = "hq-f2-access-01\nbldg1-l3-core-02\nap-lobby-99";

export function OnboardingWizard({
  status,
  isSandbox,
  isAdmin,
  onEnterSandbox,
  onOpenSettings,
  onRefreshStatus,
  onManagedChanged,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<number>(status?.profile.onboardingStep ?? 1);
  const [siteName, setSiteName] = useState<string>(status?.profile.siteName ?? "Primary Site");
  const [aiMode, setAiMode] = useState<"disabled" | "local" | "remote">(
    status?.profile.aiDefaultMode ?? "disabled",
  );
  const [cidrsInput, setCidrsInput] = useState<string>(
    status?.profile.declaredCidrs.join(", ") ?? "",
  );
  const [seedIpsInput, setSeedIpsInput] = useState<string>(
    status?.profile.seedIps.join(", ") ?? "",
  );
  const [confirmLargeScope, setConfirmLargeScope] = useState(false);
  const [largeCidrsWarning, setLargeCidrsWarning] = useState<string[]>([]);
  const [patternMode, setPatternMode] = useState<"standard" | "custom" | "manual">(
    status?.profile.hostnamePatternMode ?? "standard",
  );
  const [patternRegex, setPatternRegex] = useState<string>(
    status?.profile.hostnamePatternRegex ?? "",
  );
  const [samplesInput, setSamplesInput] = useState(DEFAULT_SAMPLE_HOSTNAMES);
  const [previewRows, setPreviewRows] = useState<HostnamePreviewRow[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Write-only credential drafts — kept strictly in React state, never localStorage
  const [sshUser, setSshUser] = useState("");
  const [sshPassword, setSshPassword] = useState("");
  const [sshKey, setSshKey] = useState("");
  const [snmpv3User, setSnmpv3User] = useState("");
  const [snmpv3Auth, setSnmpv3Auth] = useState("");
  const [snmpv3Priv, setSnmpv3Priv] = useState("");
  const [preflightIp, setPreflightIp] = useState("");
  const [preflightVendor, setPreflightVendor] = useState<"cisco_iosxe" | "huawei_vrp" | "aruba_aoscx">(
    "cisco_iosxe",
  );
  const [preflightResult, setPreflightResult] = useState<PreflightResult | null>(null);

  // Scan & Triage state
  const [activeScan, setActiveScan] = useState<ScanJobState | null>(null);
  const [candidates, setCandidates] = useState<PersistentCandidateItem[]>([]);
  const [batches, setBatches] = useState<DiscoveryBatchItem[]>([]);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Hydrate persisted step & scope cleanly when backend status arrives
  useEffect(() => {
    if (!status) return;
    setStep(status.profile.onboardingStep);
    setSiteName(status.profile.siteName);
    setAiMode(status.profile.aiDefaultMode);
    if (status.profile.declaredCidrs.length > 0 && !cidrsInput) {
      setCidrsInput(status.profile.declaredCidrs.join(", "));
    }
    if (status.profile.seedIps.length > 0 && !seedIpsInput) {
      setSeedIpsInput(status.profile.seedIps.join(", "));
      if (!preflightIp) setPreflightIp(status.profile.seedIps[0]);
    }
    setPatternMode(status.profile.hostnamePatternMode);
    setPatternRegex(status.profile.hostnamePatternRegex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.profile.updatedAt]);

  const loadTriageData = useCallback(async () => {
    if (isSandbox) return;
    try {
      const [candRes, batchRes] = await Promise.all([
        apiFetch("/api/discovery/candidates"),
        apiFetch("/api/discovery/batches"),
      ]);
      if (candRes.ok) {
        const cData = (await candRes.json()) as { candidates?: PersistentCandidateItem[] };
        setCandidates(Array.isArray(cData.candidates) ? cData.candidates : []);
      }
      if (batchRes.ok) {
        const bData = (await batchRes.json()) as { batches?: DiscoveryBatchItem[] };
        setBatches(Array.isArray(bData.batches) ? bData.batches : []);
      }
    } catch {
      // Keep honest empty triage state
    }
  }, [isSandbox]);

  useEffect(() => {
    if (step === 5 && !isSandbox) {
      void loadTriageData();
    }
  }, [step, isSandbox, loadTriageData]);

  const persistProfile = async (patch: Record<string, unknown>, targetStep?: number) => {
    if (isSandbox || !isAdmin) {
      if (targetStep) setStep(targetStep);
      return true;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch("/api/onboarding/profile", {
        method: "PUT",
        body: JSON.stringify({
          ...patch,
          ...(targetStep ? { onboardingStep: targetStep } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        largeCidrs?: string[];
        requiresLargeScopeConfirm?: boolean;
      };
      if (!res.ok) {
        if (data.requiresLargeScopeConfirm && Array.isArray(data.largeCidrs)) {
          setLargeCidrsWarning(data.largeCidrs);
        }
        setNotice({
          kind: "error",
          text: data.message || data.error || `Could not save settings (HTTP ${res.status}).`,
        });
        return false;
      }
      setLargeCidrsWarning([]);
      if (targetStep) setStep(targetStep);
      await onRefreshStatus();
      return true;
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Network error while saving profile.",
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewHostnames = async () => {
    setPreviewError(null);
    try {
      const res = await apiFetch("/api/onboarding/hostname-preview", {
        method: "POST",
        body: JSON.stringify({
          mode: patternMode,
          regex: patternRegex,
          samples: samplesInput.split(/\r?\n/).filter(Boolean),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        results?: HostnamePreviewRow[];
      };
      if (!res.ok) {
        setPreviewError(data.error || "Invalid hostname pattern.");
        setPreviewRows([]);
        return;
      }
      setPreviewRows(Array.isArray(data.results) ? data.results : []);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Preview request failed.");
    }
  };

  const handleSaveCredentials = async () => {
    if (isSandbox) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch("/api/onboarding/credentials", {
        method: "POST",
        body: JSON.stringify({
          sshUser: sshUser || undefined,
          sshPassword: sshPassword || undefined,
          sshKey: sshKey || undefined,
          snmpv3User: snmpv3User || undefined,
          snmpv3Auth: snmpv3Auth || undefined,
          snmpv3Priv: snmpv3Priv || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setNotice({
          kind: "error",
          text: data.message || data.error || `Failed to save encrypted credentials (HTTP ${res.status}).`,
        });
        return;
      }
      // Wipe write-only secrets from React memory immediately after vault write
      setSshPassword("");
      setSshKey("");
      setSnmpv3Auth("");
      setSnmpv3Priv("");
      setNotice({
        kind: "ok",
        text: "Credentials encrypted and stored in the server-side AES-256-GCM vault.",
      });
      await onRefreshStatus();
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not reach server vault.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRunPreflight = async () => {
    if (isSandbox) return;
    const targetIp = preflightIp.trim() || seedIpsInput.split(",")[0]?.trim() || "";
    if (!targetIp) {
      setNotice({ kind: "error", text: "Enter one seed router or switch IPv4 address to test." });
      return;
    }
    setBusy(true);
    setPreflightResult(null);
    setNotice(null);
    try {
      const res = await apiFetch("/api/onboarding/seed-preflight", {
        method: "POST",
        body: JSON.stringify({ seedIp: targetIp, vendorHint: preflightVendor }),
      });
      const data = (await res.json().catch(() => ({}))) as PreflightResult & { error?: string };
      if (!res.ok && res.status !== 503) {
        setNotice({ kind: "error", text: data.error || data.message || `Preflight failed (HTTP ${res.status}).` });
        return;
      }
      setPreflightResult(data);
      await onRefreshStatus();
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Preflight request failed.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStartScan = async () => {
    if (isSandbox) return;
    setBusy(true);
    setNotice(null);
    try {
      const cidrs = cidrsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const seedIps = seedIpsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch("/api/discovery/scans", {
        method: "POST",
        body: JSON.stringify({ cidrs, seedIps, confirmLargeScope }),
      });
      const data = (await res.json().catch(() => ({}))) as ScanJobState & {
        error?: string;
        message?: string;
      };
      if (!res.ok && res.status !== 503) {
        setNotice({
          kind: "error",
          text: data.message || data.error || `Could not start scan (HTTP ${res.status}).`,
        });
        return;
      }
      setActiveScan(data);
      await loadTriageData();
      await onRefreshStatus();
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Scan request failed.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleScanAction = async (action: "pause" | "cancel" | "retry-failed") => {
    const jobId = activeScan?.job?.id;
    if (!jobId || isSandbox) return;
    setBusy(true);
    try {
      const res = await apiFetch(`/api/discovery/scans/${encodeURIComponent(jobId)}/${action}`, {
        method: "POST",
      });
      if (res.ok || res.status === 503) {
        const data = (await res.json().catch(() => null)) as ScanJobState | null;
        if (data?.job) setActiveScan(data);
      }
      await loadTriageData();
    } finally {
      setBusy(false);
    }
  };

  const failedSubnets: string[] = (() => {
    try {
      return JSON.parse(activeScan?.job?.failed_subnets_json || "[]") as string[];
    } catch {
      return [];
    }
  })();

  const hasPreflightPassed = Boolean(status?.hasSeedPreflightPassed || preflightResult?.ok);
  const liveTransportAttached = Boolean(status?.liveTransportAttached);

  return (
    <section
      aria-label="Guided setup wizard"
      className="rounded-lg border border-[#e8e8ec] bg-white overflow-hidden"
    >
      {/* Header + Stepper */}
      <div className="border-b border-[#e8e8ec] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-[#0e0e10]">Guided Setup Wizard</h2>
            <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-[#71717a] border border-[#e8e8ec] bg-[#fafafa] rounded px-1.5 py-0.5">
              {isSandbox ? "Sandbox" : "Live · Blank Start"}
            </span>
          </div>
          <p className="text-xs text-[#52525b]">
            Zero mock devices loaded. Configure scope, verify one seed host, scan safely, and triage
            results.
          </p>
        </div>

        <button
          type="button"
          onClick={onEnterSandbox}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 text-xs font-medium text-[#0e0e10] hover:bg-[#fafafa] transition-colors whitespace-nowrap"
        >
          <FlaskConical className="h-3.5 w-3.5 text-[#52525b]" aria-hidden="true" />
          <span>Explore Sample Sandbox</span>
        </button>
      </div>

      {/* Stepper bar */}
      <div className="border-b border-[#e8e8ec] bg-[#fafafa] px-4 py-2.5 overflow-x-auto">
        <ol className="flex items-center gap-2 min-w-max">
          {STEP_LABELS.map((label, i) => {
            const num = i + 1;
            const active = step === num;
            const done = step > num;
            return (
              <li key={label} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(num)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "bg-[#0e0e10] text-white"
                      : done
                        ? "text-emerald-700 hover:bg-white"
                        : "text-[#52525b] hover:bg-white"
                  }`}
                >
                  <span className="font-mono text-[10px] tabular-nums">{num}</span>
                  <span>{label}</span>
                </button>
                {num < STEP_LABELS.length && (
                  <span className="text-[#d4d4d8]" aria-hidden="true">
                    /
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      <div className="p-6 space-y-5">
        {notice && (
          <div
            role={notice.kind === "error" ? "alert" : "status"}
            className={`rounded-md border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
              notice.kind === "error"
                ? "border-red-200 bg-red-50 text-red-800"
                : "border-emerald-200 bg-emerald-50 text-emerald-900"
            }`}
          >
            {notice.kind === "error" ? (
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {/* STEP 1: Mode & Privacy Posture */}
        {step === 1 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-lg border-2 border-[#0e0e10] bg-white p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0e0e10]">
                    Live Empty Workspace
                  </span>
                  <span className="font-mono text-[10px] font-semibold text-emerald-700">
                    Active Default
                  </span>
                </div>
                <p className="text-xs text-[#52525b] leading-relaxed">
                  Starts completely blank with zero sample campus switches or 3D map data. Real
                  devices appear only after you approve discovery candidates.
                </p>
              </div>

              <div className="rounded-lg border border-[#e8e8ec] bg-[#fafafa] p-4 space-y-2 flex flex-col justify-between">
                <div className="space-y-1">
                  <span className="text-xs font-semibold text-[#0e0e10]">
                    Explore Sample Sandbox
                  </span>
                  <p className="text-xs text-[#52525b] leading-relaxed">
                    Preview Nodeus with an isolated read-only sample campus. Mutations, credential
                    saves, and real scans are blocked server-side while active.
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={onEnterSandbox}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 text-xs font-medium text-[#0e0e10] hover:bg-[#f4f4f5]"
                  >
                    <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Launch Read-Only Sandbox</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#e8e8ec]">
              <div className="space-y-1.5">
                <label htmlFor="site-name-input" className="text-xs font-semibold text-[#0e0e10]">
                  Site / Workspace Name
                </label>
                <input
                  id="site-name-input"
                  type="text"
                  value={siteName}
                  onChange={(e) => setSiteName(e.target.value)}
                  disabled={isSandbox || !isAdmin}
                  placeholder="Primary Site"
                  className="w-full rounded-md border border-[#e8e8ec] bg-[#fafafa] px-3 py-2 text-xs text-[#0e0e10] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#0e0e10]">AI Diagnostics</span>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="text-[11px] text-[#52525b] hover:text-[#0e0e10] underline underline-offset-2"
                  >
                    Custom gateway in Settings
                  </button>
                </div>
                <div className="inline-flex w-full rounded-md border border-[#e8e8ec] bg-[#fafafa] p-0.5 text-xs">
                  {(
                    [
                      { id: "disabled", label: "Disabled / Local-Only" },
                      { id: "local", label: "Local Gateway" },
                      { id: "remote", label: "Remote Gateway" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isSandbox || !isAdmin}
                      onClick={() => setAiMode(opt.id)}
                      className={`flex-1 rounded py-1.5 px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        aiMode === opt.id
                          ? "bg-[#0e0e10] text-white"
                          : "text-[#52525b] hover:text-[#0e0e10]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#71717a]">
                  Zero-cloud posture by default: deterministic ICMP/SSH rules run completely offline.
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-[#e8e8ec]">
              <button
                type="button"
                disabled={busy}
                onClick={() => void persistProfile({ siteName, aiDefaultMode: aiMode }, 2)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-4 py-2 text-xs font-medium text-white hover:bg-[#27272a] disabled:opacity-50"
              >
                <span>Continue to Scope &amp; Naming</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: Network Scope & Naming Convention */}
        {step === 2 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="cidrs-input" className="text-xs font-semibold text-[#0e0e10]">
                  Private Management Subnets (RFC1918 CIDRs)
                </label>
                <input
                  id="cidrs-input"
                  type="text"
                  value={cidrsInput}
                  onChange={(e) => {
                    setCidrsInput(e.target.value);
                    setLargeCidrsWarning([]);
                  }}
                  placeholder="10.10.0.0/24, 192.168.10.0/24"
                  className="w-full rounded-md border border-[#e8e8ec] bg-[#fafafa] px-3 py-2 font-mono text-xs text-[#0e0e10] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                />
                <p className="text-[11px] text-[#71717a]">
                  Only private ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) are allowed.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="seeds-input" className="text-xs font-semibold text-[#0e0e10]">
                  Seed Core / Gateway IPs
                </label>
                <input
                  id="seeds-input"
                  type="text"
                  value={seedIpsInput}
                  onChange={(e) => {
                    setSeedIpsInput(e.target.value);
                    if (!preflightIp) {
                      setPreflightIp(e.target.value.split(",")[0]?.trim() || "");
                    }
                  }}
                  placeholder="10.10.0.1, 10.10.0.2"
                  className="w-full rounded-md border border-[#e8e8ec] bg-[#fafafa] px-3 py-2 font-mono text-xs text-[#0e0e10] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
                />
                <p className="text-[11px] text-[#71717a]">
                  Used as Layer-3 LLDP/CDP crawl anchors and for the 1-host preflight check.
                </p>
              </div>
            </div>

            {largeCidrsWarning.length > 0 && (
              <label className="rounded-md border border-[#fcbd1c]/70 bg-[#fffbeb] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#78350f] cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmLargeScope}
                  onChange={(e) => setConfirmLargeScope(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm scanning broad subnet(s) larger than <span className="font-mono">/20</span>{" "}
                  (<span className="font-mono">{largeCidrsWarning.join(", ")}</span>) within my
                  authorized management network.
                </span>
              </label>
            )}

            {/* Hostname pattern helper + live sample tester */}
            <div className="rounded-lg border border-[#e8e8ec] bg-[#fafafa] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[#0e0e10]">
                    Hostname Location Inference
                  </p>
                  <p className="text-[11px] text-[#52525b]">
                    No hardcoded campus names — choose a preset, custom regex, or manual tagging.
                  </p>
                </div>
                <div className="inline-flex rounded-md border border-[#e8e8ec] bg-white p-0.5 text-[11px]">
                  {(
                    [
                      { id: "standard", label: "Standard" },
                      { id: "custom", label: "Custom Regex" },
                      { id: "manual", label: "Manual / LLDP" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPatternMode(m.id)}
                      className={`rounded px-2.5 py-1 font-medium transition-colors ${
                        patternMode === m.id
                          ? "bg-[#0e0e10] text-white"
                          : "text-[#52525b] hover:text-[#0e0e10]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {patternMode === "custom" && (
                <div className="space-y-1">
                  <input
                    type="text"
                    value={patternRegex}
                    onChange={(e) => setPatternRegex(e.target.value)}
                    placeholder="^(?<building>[a-z]+)-(?<floor>[a-z0-9]+)-(?<role>[a-z]+)-\\d+$"
                    className="w-full rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 font-mono text-xs text-[#0e0e10]"
                  />
                  <p className="text-[10px] text-[#71717a]">
                    Named groups: <span className="font-mono">building</span>,{" "}
                    <span className="font-mono">floor</span>,{" "}
                    <span className="font-mono">role</span>. Unsafe nested quantifiers are blocked.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1.5">
                  <label htmlFor="sample-hosts" className="text-[11px] font-medium text-[#52525b]">
                    Test Sample Hostnames (one per line)
                  </label>
                  <textarea
                    id="sample-hosts"
                    rows={3}
                    value={samplesInput}
                    onChange={(e) => setSamplesInput(e.target.value)}
                    className="w-full rounded-md border border-[#e8e8ec] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#0e0e10]"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePreviewHostnames()}
                    className="rounded-md border border-[#e8e8ec] bg-white px-3 py-1 text-[11px] font-medium text-[#0e0e10] hover:bg-[#f4f4f5]"
                  >
                    Test Pattern
                  </button>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-[#52525b]">Preview Output</p>
                  {previewError ? (
                    <div className="rounded border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] text-red-700">
                      {previewError}
                    </div>
                  ) : previewRows.length === 0 ? (
                    <div className="rounded border border-[#e8e8ec] bg-white px-2.5 py-2 text-[11px] text-[#71717a]">
                      Click &ldquo;Test Pattern&rdquo; to preview building, floor, and role parsing.
                    </div>
                  ) : (
                    <ul className="divide-y divide-[#e8e8ec] rounded border border-[#e8e8ec] bg-white text-[11px]">
                      {previewRows.map((row) => (
                        <li
                          key={row.hostname}
                          className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <span className="font-mono text-[#0e0e10] truncate">{row.hostname}</span>
                          {row.matched ? (
                            <span className="font-mono text-emerald-700 shrink-0">
                              {row.building ?? "?"} / L{row.floor ?? "?"} / {row.role ?? "?"}
                            </span>
                          ) : (
                            <span className="font-mono text-[#b45309] shrink-0">
                              Needs Review
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#e8e8ec]">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-2 text-xs font-medium text-[#52525b] hover:text-[#0e0e10]"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void persistProfile(
                    {
                      declaredCidrs: cidrsInput
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                      seedIps: seedIpsInput
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                      hostnamePatternMode: patternMode,
                      hostnamePatternRegex: patternRegex,
                      confirmLargeScope,
                    },
                    3,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-4 py-2 text-xs font-medium text-white hover:bg-[#27272a] disabled:opacity-50"
              >
                <span>Save &amp; Continue</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Read-Only Credentials & 1-Host Seed Preflight */}
        {step === 3 && (
          <div className="space-y-5">
            <div className="rounded-md border border-[#fcbd1c]/60 bg-[#fffbeb] px-4 py-3 text-xs text-[#78350f] flex items-start gap-2.5">
              <Lock className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                <strong>Use a Read-Only (privilege 1 / viewer) account.</strong> Secrets are
                encrypted via AES-256-GCM on the server and never returned to the browser or saved
                in draft storage.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-lg border border-[#e8e8ec] bg-[#fafafa] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0e0e10] flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    Read-Only SSH Credentials
                  </span>
                  <span className="font-mono text-[10px] text-[#71717a]">
                    {status?.credentials.sshConfigured ? "Configured in vault" : "Not configured"}
                  </span>
                </div>
                <input
                  type="text"
                  autoComplete="off"
                  value={sshUser}
                  onChange={(e) => setSshUser(e.target.value)}
                  placeholder="Username (e.g. nodeus_ro)"
                  disabled={isSandbox || !isAdmin}
                  className="w-full rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 font-mono text-xs"
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  value={sshPassword}
                  onChange={(e) => setSshPassword(e.target.value)}
                  placeholder="SSH password (optional if key provided)"
                  disabled={isSandbox || !isAdmin}
                  className="w-full rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 font-mono text-xs"
                />
                <textarea
                  rows={2}
                  value={sshKey}
                  onChange={(e) => setSshKey(e.target.value)}
                  placeholder="Read-only SSH private key PEM (optional)"
                  disabled={isSandbox || !isAdmin}
                  className="w-full rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 font-mono text-[11px]"
                />
              </div>

              <div className="rounded-lg border border-[#e8e8ec] bg-[#fafafa] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0e0e10]">
                    Optional SNMPv3 (Read-Only)
                  </span>
                  <span className="font-mono text-[10px] text-[#71717a]">
                    {status?.credentials.snmpv3Configured ? "Configured" : "Optional"}
                  </span>
                </div>
                <input
                  type="text"
                  autoComplete="off"
                  value={snmpv3User}
                  onChange={(e) => setSnmpv3User(e.target.value)}
                  placeholder="SNMPv3 RO user"
                  disabled={isSandbox || !isAdmin}
                  className="w-full rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 font-mono text-xs"
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  value={snmpv3Auth}
                  onChange={(e) => setSnmpv3Auth(e.target.value)}
                  placeholder="Auth passphrase"
                  disabled={isSandbox || !isAdmin}
                  className="w-full rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 font-mono text-xs"
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  value={snmpv3Priv}
                  onChange={(e) => setSnmpv3Priv(e.target.value)}
                  placeholder="Privacy passphrase"
                  disabled={isSandbox || !isAdmin}
                  className="w-full rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={isSandbox || !isAdmin || busy}
                onClick={() => void handleSaveCredentials()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#27272a] disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Encrypt &amp; Store in Vault</span>
              </button>
              <span className="text-[11px] text-[#71717a]">
                {status?.vaultPersistent
                  ? "Vault backed by persistent master key."
                  : "Dev session: ephemeral in-memory vault key active."}
              </span>
            </div>

            {/* Mandatory 1-Host Seed Preflight */}
            <div className="rounded-lg border border-[#e8e8ec] bg-white p-4 space-y-3">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-[#0e0e10]">
                  1-Host Seed Preflight (Required before bulk live scan)
                </p>
                <p className="text-[11px] text-[#52525b]">
                  Validates reachability, allowlisted read-only command, privilege hint, and TOFU
                  host-key fingerprint against a single seed IP before touching the full subnet.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={preflightIp}
                  onChange={(e) => setPreflightIp(e.target.value)}
                  placeholder="10.10.0.1"
                  className="rounded-md border border-[#e8e8ec] bg-[#fafafa] px-3 py-1.5 font-mono text-xs w-44"
                />
                <select
                  value={preflightVendor}
                  onChange={(e) =>
                    setPreflightVendor(
                      e.target.value as "cisco_iosxe" | "huawei_vrp" | "aruba_aoscx",
                    )
                  }
                  className="rounded-md border border-[#e8e8ec] bg-[#fafafa] px-2.5 py-1.5 text-xs"
                >
                  <option value="cisco_iosxe">Cisco IOS-XE</option>
                  <option value="huawei_vrp">Huawei VRP</option>
                  <option value="aruba_aoscx">Aruba AOS-CX</option>
                </select>
                <button
                  type="button"
                  disabled={isSandbox || busy}
                  onClick={() => void handleRunPreflight()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-1.5 text-xs font-medium text-[#0e0e10] hover:bg-[#fafafa] disabled:opacity-50"
                >
                  <Radar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Test 1 Seed Host</span>
                </button>
              </div>

              {preflightResult && (
                <div
                  className={`rounded-md border px-3 py-2.5 text-xs space-y-1 ${
                    preflightResult.ok
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-amber-200 bg-amber-50 text-amber-900"
                  }`}
                >
                  <p className="font-semibold">{preflightResult.message}</p>
                  <p className="font-mono text-[11px]">
                    Command: {preflightResult.commandChecked} &middot; TOFU:{" "}
                    {preflightResult.tofu.status}
                    {preflightResult.tofu.fingerprintSha256
                      ? ` (${preflightResult.tofu.fingerprintSha256})`
                      : ""}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#e8e8ec]">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-2 text-xs font-medium text-[#52525b] hover:text-[#0e0e10]"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={liveTransportAttached && !hasPreflightPassed}
                onClick={() => void persistProfile({}, 4)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-4 py-2 text-xs font-medium text-white hover:bg-[#27272a] disabled:opacity-50"
              >
                <span>Continue to Scan</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: One-Push Network Scan */}
        {step === 4 && (
          <div className="space-y-5">
            <div className="rounded-lg border border-[#e8e8ec] bg-[#fafafa] p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 max-w-xl">
                <h3 className="text-sm font-semibold text-[#0e0e10]">One-Push Network Scan</h3>
                <p className="text-xs text-[#52525b] leading-relaxed">
                  Read-only probes only (ICMP, LLDP/CDP, allowlisted show/display commands). Zero
                  configuration writes are ever sent to network gear.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSandbox || busy}
                  onClick={() => void handleStartScan()}
                  className="inline-flex items-center gap-2 rounded-md bg-[#0e0e10] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#27272a] disabled:opacity-50 whitespace-nowrap"
                >
                  <Radar className="h-4 w-4" aria-hidden="true" />
                  <span>Start Network Scan</span>
                </button>
                {activeScan?.job?.status === "running" && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleScanAction("pause")}
                      className="rounded-md border border-[#e8e8ec] bg-white px-3 py-2 text-xs font-medium text-[#0e0e10]"
                    >
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleScanAction("cancel")}
                      className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
            </div>

            {!liveTransportAttached && (
              <div className="rounded-md border border-[#e8e8ec] bg-white px-4 py-3 text-xs text-[#52525b] flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="text-[#0e0e10]">Live transport not attached.</strong> In live
                  mode Nodeus will report this honestly instead of fabricating switches. You can
                  preview the full workflow in Sample Sandbox anytime.
                </span>
                <button
                  type="button"
                  onClick={onEnterSandbox}
                  className="rounded border border-[#e8e8ec] bg-[#fafafa] px-2.5 py-1 text-[11px] font-medium text-[#0e0e10] hover:bg-[#f4f4f5]"
                >
                  Open Sample Sandbox
                </button>
              </div>
            )}

            {/* 4-Stage Progress Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(
                activeScan?.progress?.stages ?? [
                  { stage: "reachability", label: "Subnet Reachability Sweep", status: "pending", detail: "Probes declared RFC1918 CIDRs" },
                  { stage: "lldp", label: "LLDP / CDP Neighbor Crawl", status: "pending", detail: "Walks uplinks from seed routers" },
                  { stage: "ssh_verify", label: "Read-Only SSH Verification", status: "pending", detail: "Verifies vendor, model & TOFU key" },
                  { stage: "scoring", label: "Location & Confidence Scoring", status: "pending", detail: "Separates >=90% and Review Queue" },
                ]
              ).map((st) => (
                <div
                  key={st.stage}
                  className="rounded-md border border-[#e8e8ec] bg-white p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#0e0e10]">{st.label}</span>
                    {st.status === "done" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    ) : st.status === "failed" ? (
                      <XCircle className="h-3.5 w-3.5 text-red-600 shrink-0" />
                    ) : (
                      <span className="font-mono text-[10px] text-[#71717a] uppercase">
                        {st.status}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#52525b] leading-snug">{st.detail}</p>
                </div>
              ))}
            </div>

            {activeScan?.diagnostics?.code && activeScan.diagnostics.code !== "none" && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-4 space-y-2 text-xs text-amber-950">
                <p className="font-semibold">
                  Scan diagnostic:{" "}
                  <span className="font-mono">{activeScan.diagnostics.code}</span>
                </p>
                <p>{activeScan.diagnostics.message}</p>
                {activeScan.diagnostics.suggestions && activeScan.diagnostics.suggestions.length > 0 && (
                  <ul className="list-disc list-inside text-[11px] space-y-0.5 text-amber-900">
                    {activeScan.diagnostics.suggestions.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                )}
                {failedSubnets.length > 0 && (
                  <button
                    type="button"
                    disabled={isSandbox || busy}
                    onClick={() => void handleScanAction("retry-failed")}
                    className="inline-flex items-center gap-1.5 rounded border border-amber-300 bg-white px-3 py-1.5 text-[11px] font-medium text-[#0e0e10] hover:bg-amber-100/50"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>Retry Failed Subnets Only ({failedSubnets.length})</span>
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-[#e8e8ec]">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-2 text-xs font-medium text-[#52525b] hover:text-[#0e0e10]"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => void persistProfile({}, 5)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-4 py-2 text-xs font-medium text-white hover:bg-[#27272a]"
              >
                <span>Open Review &amp; Approve</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 5: Dry-Run Preview & Smart Approval Triage */}
        {step === 5 && (
          <div className="space-y-4">
            <SmartTriagePanel
              candidates={candidates}
              batches={batches}
              approvalPolicy={status?.profile.approvalPolicy ?? "auto_high_confidence"}
              isSandbox={isSandbox}
              onChangeApprovalPolicy={async (policy) => {
                await persistProfile({ approvalPolicy: policy });
              }}
              onRefresh={async () => {
                await loadTriageData();
                await onRefreshStatus();
                await onManagedChanged();
              }}
            />

            <div className="flex items-center justify-between pt-2 border-t border-[#e8e8ec]">
              <button
                type="button"
                onClick={() => setStep(4)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-3 py-2 text-xs font-medium text-[#52525b] hover:text-[#0e0e10]"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to Scan</span>
              </button>
              <button
                type="button"
                onClick={() => void onManagedChanged()}
                className="rounded-md border border-[#e8e8ec] bg-white px-3.5 py-2 text-xs font-medium text-[#0e0e10] hover:bg-[#fafafa]"
              >
                Refresh Live Workspace
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
