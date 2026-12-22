import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  Lock,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { apiFetch } from "../lib/auth-client";

type AiMode = "disabled" | "local" | "remote";
type ReasoningEffort = "" | "none" | "low" | "medium" | "high";
type IpMode = "token" | "prefix_preserving";

interface PublicAiConfig {
  mode: AiMode;
  baseUrl: string;
  model: string;
  reasoningEffort: ReasoningEffort;
  timeoutMs: number;
  maxConcurrency: number;
  ipMode: IpMode;
  presidioEnabled: boolean;
  presidioAnalyzerUrl: string;
  presidioAnonymizerUrl: string;
  presidioStrict: boolean;
  apiKeyConfigured: boolean;
  extraHeadersConfigured: boolean;
  extraHeaderNames: string[];
  envOverrides: Record<string, boolean>;
  localPublicUrlWarning: boolean;
}

interface PresidioHealth {
  enabled: boolean;
  strict: boolean;
  analyzerOk: boolean;
  anonymizerOk: boolean;
}

interface ScrubPreviewResponse {
  scrubbedText: string;
  rehydratedSample: string;
  summary: {
    secretsRedacted: number;
    piiRedacted: number;
    entitiesTokenized: number;
    byCategory: Record<string, number>;
    stagesRan: string[];
    presidioStatus: string;
    durationMs: number;
  };
}

interface AiGatewaySettingsSectionProps {
  isAdmin: boolean;
  isOfflineOrPreview: boolean;
}

const SYNTHETIC_SAMPLES: Array<{
  id: "cisco" | "huawei" | "aruba";
  label: string;
  freeText: string;
  configText: string;
}> = [
  {
    id: "cisco",
    label: "Cisco IOS-XE",
    freeText:
      "Escalated by Alex (alex@example.test, +60 12-000 0000, IC 990101-14-0000) after uplink CRC spike on sb-level_1-mdf_01.",
    configText: [
      "hostname sb-level_1-mdf_01",
      "enable secret 9 $9$FAKE_HASH_EXAMPLE_ONLY_000",
      "username netops_ro privilege 15 secret 5 $1$DEMO$FAKEHASH",
      "snmp-server community DEMO_COMMUNITY_RO RO 10",
      "tacacs-server key 7 0822455D0A16",
      "!",
      "interface GigabitEthernet1/0/1",
      " description Uplink to Core · contact tech@example.test",
      " switchport mode trunk",
      " ip address 10.99.1.10 255.255.255.0",
      ` api_key=${["fake", "Demo", "Secret", "Token", "99X8"].join("")}`,
      "!",
      "line vty 0 4",
      " password 0 FakeVtyPass99!",
    ].join("\n"),
  },
  {
    id: "huawei",
    label: "Huawei VRP",
    freeText:
      "Reported on eb-level_2-idf_01 by site lead (+60 11-0000 0000). Check XGigabitEthernet0/0/2 CRC errors.",
    configText: [
      "sysname eb-level_2-idf_01",
      "snmp-agent sys-info contact noc-team@example.test",
      "local-user campus_ro password irreversible-cipher %@%@FAKE_CIPHER_BLOB_EXAMPLE_1234%@%@",
      "super password level 15 cipher %$%$FAKE_SUPER_BLOB_5678%$%$",
      "snmp-agent community read cipher %@%@FAKE_COMM_BLOB_9999%@%@",
      "radius-server shared-key cipher FakeSharedKey123",
      "interface Vlanif100",
      " ip address 10.99.2.20 255.255.255.0",
      "interface XGigabitEthernet0/0/2",
      " description Core link for Building East",
    ].join("\n"),
  },
  {
    id: "aruba",
    label: "Aruba AOS-CX",
    freeText:
      "Packet loss observed from nb-level_lg-mdf_01 (192.0.2.10). Owner phone 012-0000000, IC 980202-10-0000.",
    configText: [
      "hostname nb-level_lg-mdf_01",
      "user admin_ops group administrators password plaintext FakeArubaPass!99",
      "radius-server host 192.0.2.50 key plaintext FakeRadiusKey42",
      "snmpv3 user mon_v3 auth sha auth-pass plaintext FakeAuthPass99 priv aes priv-pass plaintext FakePrivPass99",
      "snmp-server community FAKE_ARUBA_COMM",
      "interface 1/1/1",
      " description Uplink to aggregation · mac aa:bb:cc:dd:ee:ff",
      " no shutdown",
      " vlan trunk native 1",
    ].join("\n"),
  },
];

function renderHighlightedText(text: string) {
  const parts = text.split(/(\[REDACTED_[A-Z_]+\]|<[A-Z0-9_]+>)/g);
  return parts.map((part, idx) => {
    if (/^\[REDACTED_[A-Z_]+\]$/.test(part)) {
      return (
        <span
          key={idx}
          className="rounded bg-red-100 text-red-800 border border-red-200 px-1 py-0.5 font-semibold"
        >
          {part}
        </span>
      );
    }
    if (/^<[A-Z0-9_]+>$/.test(part)) {
      return (
        <span
          key={idx}
          className="rounded bg-amber-100 text-[#92400e] border border-amber-200 px-1 py-0.5 font-semibold"
        >
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function AiGatewaySettingsSection({
  isAdmin,
  isOfflineOrPreview,
}: AiGatewaySettingsSectionProps) {
  const [config, setConfig] = useState<PublicAiConfig | null>(null);
  const [vaultPersistent, setVaultPersistent] = useState<boolean>(true);
  const [presidioHealth, setPresidioHealth] = useState<PresidioHealth | null>(null);
  const [loading, setLoading] = useState(false);

  // Form fields
  const [mode, setMode] = useState<AiMode>("disabled");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>("");
  const [timeoutSec, setTimeoutSec] = useState("35");
  const [maxConcurrency, setMaxConcurrency] = useState("2");
  const [ipMode, setIpMode] = useState<IpMode>("token");
  const [presidioEnabled, setPresidioEnabled] = useState(false);
  const [presidioAnalyzerUrl, setPresidioAnalyzerUrl] = useState("http://127.0.0.1:5002");
  const [presidioAnonymizerUrl, setPresidioAnonymizerUrl] = useState("http://127.0.0.1:5001");
  const [presidioStrict, setPresidioStrict] = useState(false);

  // Write-only secrets
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [headersDraft, setHeadersDraft] = useState("");
  const [clearExtraHeaders, setClearExtraHeaders] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    models: string[];
    error: string | null;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; message: string } | null>(null);

  // Scrubber Lab state
  const [sampleConfig, setSampleConfig] = useState(SYNTHETIC_SAMPLES[0].configText);
  const [sampleFreeText, setSampleFreeText] = useState(SYNTHETIC_SAMPLES[0].freeText);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubOutput, setScrubOutput] = useState<ScrubPreviewResponse | null>(null);
  const [scrubError, setScrubError] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    if (!isAdmin || isOfflineOrPreview) return;
    setLoading(true);
    try {
      const res = await apiFetch("/api/settings/ai");
      if (!res.ok) return;
      const data = (await res.json()) as {
        config: PublicAiConfig;
        vaultPersistent: boolean;
        presidioHealth: PresidioHealth;
      };
      setConfig(data.config);
      setVaultPersistent(data.vaultPersistent);
      setPresidioHealth(data.presidioHealth);
      setMode(data.config.mode);
      setBaseUrl(data.config.baseUrl);
      setModel(data.config.model);
      setReasoningEffort(data.config.reasoningEffort);
      setTimeoutSec(String(Math.round(data.config.timeoutMs / 1000)));
      setMaxConcurrency(String(data.config.maxConcurrency));
      setIpMode(data.config.ipMode);
      setPresidioEnabled(data.config.presidioEnabled);
      setPresidioAnalyzerUrl(data.config.presidioAnalyzerUrl);
      setPresidioAnonymizerUrl(data.config.presidioAnonymizerUrl);
      setPresidioStrict(data.config.presidioStrict);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, isOfflineOrPreview]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const res = await apiFetch("/api/settings/ai", {
        method: "PUT",
        body: JSON.stringify({
          mode,
          baseUrl,
          model,
          reasoningEffort,
          timeoutMs: Math.round((Number.parseFloat(timeoutSec) || 35) * 1000),
          maxConcurrency: Number.parseInt(maxConcurrency, 10) || 2,
          ipMode,
          presidioEnabled,
          presidioAnalyzerUrl,
          presidioAnonymizerUrl,
          presidioStrict,
          apiKey: apiKeyDraft.trim() || undefined,
          clearApiKey,
          extraHeadersJson: headersDraft.trim() || undefined,
          clearExtraHeaders,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({ kind: "err", message: payload.error || "Could not save AI gateway settings." });
        return;
      }
      setApiKeyDraft("");
      setHeadersDraft("");
      setClearApiKey(false);
      setClearExtraHeaders(false);
      setFeedback({ kind: "ok", message: "AI Gateway & Privacy Airlock settings saved securely." });
      await loadSettings();
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTestResult(null);
    setTesting(true);
    try {
      const res = await apiFetch("/api/ai/test", {
        method: "POST",
        body: JSON.stringify({ baseUrl: baseUrl.trim() || undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        latencyMs?: number;
        models?: string[];
        error?: string | null;
      };
      setTestResult({
        ok: Boolean(data.ok),
        latencyMs: data.latencyMs ?? 0,
        models: data.models ?? [],
        error: data.error ?? (res.ok ? null : "Request failed."),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleRunScrubber = async () => {
    setScrubError(null);
    setScrubOutput(null);
    setScrubbing(true);
    try {
      const res = await apiFetch("/api/scrubber/preview", {
        method: "POST",
        body: JSON.stringify({
          configText: sampleConfig,
          freeText: sampleFreeText,
          ipMode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setScrubError(
          (data as { message?: string; error?: string }).message ||
            (data as { error?: string }).error ||
            "Privacy airlock blocked preview.",
        );
        return;
      }
      setScrubOutput(data as ScrubPreviewResponse);
    } finally {
      setScrubbing(false);
    }
  };

  if (isOfflineOrPreview) {
    return (
      <section
        aria-label="AI Gateway and Privacy Airlock"
        className="rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth p-6 space-y-2"
      >
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#21201e]" aria-hidden="true" />
          <h2 className="text-base font-semibold text-[#21201e]">
            AI Gateway &amp; Privacy Airlock (Scrubber Lab)
          </h2>
        </div>
        <p className="text-xs text-[#54514b] leading-relaxed">
          Complete <span className="font-medium text-[#21201e]">Initial Admin Setup</span> with a
          real admin account and MFA to configure the encrypted AES-256-GCM credential vault,
          OpenAI-compatible AI gateway, Presidio sidecar, and run the interactive Scrubber Lab.
        </p>
      </section>
    );
  }

  if (!isAdmin) {
    return null;
  }

  const ov = config?.envOverrides ?? {};

  return (
    <section
      aria-label="Hardened AI Gateway and Privacy Airlock"
      className="rounded-lg border border-[#d7d7db] bg-white nodeus-card-depth p-6 space-y-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#d7d7db] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#21201e] shrink-0" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#21201e]">
              AI Gateway &amp; 3-Layer Privacy Airlock
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                vaultPersistent
                  ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                  : "border-amber-200 bg-amber-50 text-[#b45309]"
              }`}
            >
              <KeyRound className="h-3 w-3" aria-hidden="true" />
              {vaultPersistent ? "VAULT PERSISTENT" : "EPHEMERAL DEV KEY"}
            </span>
          </div>
          <p className="text-xs text-[#54514b]">
            Credentials are encrypted at rest with AES-256-GCM + AAD. Environment variables always
            override saved UI values.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadSettings()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-1.5 text-xs text-[#21201e] hover:bg-[#e9e9eb]"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {feedback && (
        <div
          role={feedback.kind === "err" ? "alert" : "status"}
          className={`rounded-md border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
            feedback.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {feedback.kind === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {config?.localPublicUrlWarning && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-[#92400e] flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Mode is set to <strong>Local</strong>, but the Base URL appears to point to a public
            non-RFC1918 address.
          </span>
        </div>
      )}

      {/* Gateway & Airlock Form */}
      <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[#21201e] flex items-center justify-between gap-2">
              <span>AI Mode</span>
              {ov.mode && (
                <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-[#6e6a62]">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" /> ENV
                </span>
              )}
            </label>
            <select
              value={mode}
              disabled={Boolean(ov.mode)}
              onChange={(e) => setMode(e.target.value as AiMode)}
              className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-2 text-xs text-[#21201e] disabled:opacity-60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            >
              <option value="disabled">Disabled / Local-Only</option>
              <option value="local">Local Network AI</option>
              <option value="remote">Remote Gateway</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#21201e] flex items-center justify-between gap-2">
              <span>OpenAI-Compatible Base URL</span>
              {ov.baseUrl && (
                <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-[#6e6a62]">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" /> ENV
                </span>
              )}
            </label>
            <input
              type="url"
              placeholder="http://127.0.0.1:11434/v1"
              value={baseUrl}
              disabled={Boolean(ov.baseUrl)}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 font-mono text-xs text-[#21201e] disabled:opacity-60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#21201e] flex items-center justify-between gap-2">
              <span>Model ID</span>
              {ov.model && (
                <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-[#6e6a62]">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" /> ENV
                </span>
              )}
            </label>
            <input
              type="text"
              placeholder="Exact model ID from gateway"
              value={model}
              disabled={Boolean(ov.model)}
              onChange={(e) => setModel(e.target.value)}
              className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 font-mono text-xs text-[#21201e] disabled:opacity-60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#21201e] flex items-center justify-between gap-2">
              <span>Reasoning Effort</span>
              {ov.reasoningEffort && (
                <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-[#6e6a62]">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" /> ENV
                </span>
              )}
            </label>
            <select
              value={reasoningEffort}
              disabled={Boolean(ov.reasoningEffort)}
              onChange={(e) => setReasoningEffort(e.target.value as ReasoningEffort)}
              className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-2 text-xs text-[#21201e] disabled:opacity-60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            >
              <option value="">Provider default (omitted)</option>
              <option value="none">none</option>
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
            </select>
            <p className="text-[10.5px] text-[#6e6a62]">
              Omitted when unset so local/Ollama OpenAI endpoints never reject the request.
            </p>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#21201e] flex items-center justify-between gap-2">
              <span>Timeout (5–95s)</span>
              {ov.timeoutMs && (
                <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-[#6e6a62]">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" /> ENV
                </span>
              )}
            </label>
            <input
              type="number"
              min={5}
              max={95}
              value={timeoutSec}
              disabled={Boolean(ov.timeoutMs)}
              onChange={(e) => setTimeoutSec(e.target.value)}
              className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 font-mono text-xs text-[#21201e] disabled:opacity-60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#21201e] flex items-center justify-between gap-2">
              <span>Max Concurrency</span>
              {ov.maxConcurrency && (
                <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-[#6e6a62]">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" /> ENV
                </span>
              )}
            </label>
            <input
              type="number"
              min={1}
              max={16}
              value={maxConcurrency}
              disabled={Boolean(ov.maxConcurrency)}
              onChange={(e) => setMaxConcurrency(e.target.value)}
              className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 font-mono text-xs text-[#21201e] disabled:opacity-60 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
          </div>
        </div>

        {/* Write-Only Encrypted Secrets */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-md border border-[#d7d7db] bg-[#f5f5f6] p-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#21201e]">API Key (write-only)</span>
              <span className="font-mono text-[10px] text-[#6e6a62]">
                {config?.apiKeyConfigured ? "Saved (encrypted)" : "Not set"}
                {ov.apiKey ? " · ENV" : ""}
              </span>
            </div>
            <input
              type="password"
              autoComplete="new-password"
              placeholder={config?.apiKeyConfigured ? "Enter new key to rotate..." : "Optional Bearer key"}
              value={apiKeyDraft}
              disabled={Boolean(ov.apiKey) || clearApiKey}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              className="w-full rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 font-mono text-xs text-[#21201e] disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
            {config?.apiKeyConfigured && !ov.apiKey && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#54514b] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearApiKey}
                  onChange={(e) => setClearApiKey(e.target.checked)}
                />
                <span>Clear stored API key on save</span>
              </label>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#21201e]">Custom Headers JSON (write-only)</span>
              <span className="font-mono text-[10px] text-[#6e6a62]">
                {config?.extraHeadersConfigured
                  ? `Saved (${config.extraHeaderNames.join(", ")})`
                  : "Not set"}
                {ov.extraHeaders ? " · ENV" : ""}
              </span>
            </div>
            <input
              type="password"
              autoComplete="new-password"
              placeholder='{"X-Custom-Header":"value"}'
              value={headersDraft}
              disabled={Boolean(ov.extraHeaders) || clearExtraHeaders}
              onChange={(e) => setHeadersDraft(e.target.value)}
              className="w-full rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 font-mono text-xs text-[#21201e] disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
            />
            {config?.extraHeadersConfigured && !ov.extraHeaders && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#54514b] cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearExtraHeaders}
                  onChange={(e) => setClearExtraHeaders(e.target.checked)}
                />
                <span>Clear stored headers on save</span>
              </label>
            )}
          </div>
        </div>

        {/* Privacy Airlock & Presidio Sidecar Controls */}
        <div className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#21201e]">Privacy Airlock Settings</h3>
              <p className="text-[11px] text-[#6e6a62]">
                Stage 1 strips secrets irreversibly. Stage 3 runs strictly on free text. Stage 2
                tokenizes topology entities per request.
              </p>
            </div>
            {presidioHealth && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] ${
                  !presidioHealth.enabled
                    ? "border-[#d7d7db] bg-white text-[#6e6a62]"
                    : presidioHealth.analyzerOk
                      ? "border-emerald-200 bg-emerald-50 text-[#059669]"
                      : "border-red-200 bg-red-50 text-red-700"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    !presidioHealth.enabled
                      ? "bg-[#9ca3af]"
                      : presidioHealth.analyzerOk
                        ? "bg-[#059669]"
                        : "bg-[#dc2626]"
                  }`}
                />
                {!presidioHealth.enabled
                  ? "Presidio Off"
                  : presidioHealth.analyzerOk
                    ? "Presidio Online"
                    : "Presidio Unreachable"}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#21201e]">IP Anonymization Mode</label>
              <select
                value={ipMode}
                onChange={(e) => setIpMode(e.target.value as IpMode)}
                className="w-full rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              >
                <option value="token">Tokenized (&lt;MGMT_IP_01&gt;)</option>
                <option value="prefix_preserving">Prefix-Preserving Subnet</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[#21201e]">Analyzer URL</label>
              <input
                type="url"
                value={presidioAnalyzerUrl}
                disabled={Boolean(ov.presidioAnalyzerUrl)}
                onChange={(e) => setPresidioAnalyzerUrl(e.target.value)}
                className="w-full rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 font-mono text-xs disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[#21201e]">Anonymizer URL</label>
              <input
                type="url"
                value={presidioAnonymizerUrl}
                disabled={Boolean(ov.presidioAnonymizerUrl)}
                onChange={(e) => setPresidioAnonymizerUrl(e.target.value)}
                className="w-full rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 font-mono text-xs disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              />
            </div>

            <div className="flex flex-col justify-end gap-1.5 text-xs text-[#21201e]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={presidioEnabled}
                  disabled={Boolean(ov.presidioEnabled)}
                  onChange={(e) => setPresidioEnabled(e.target.checked)}
                />
                <span>Enable Presidio sidecar</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={presidioStrict}
                  disabled={Boolean(ov.presidioStrict)}
                  onChange={(e) => setPresidioStrict(e.target.checked)}
                />
                <span>Strict fail-closed</span>
              </label>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="submit"
            disabled={saving}
            className="rounded-md border border-[#21201e] bg-[#21201e] px-4 py-2 text-xs font-semibold text-white hover:bg-[#36332f] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
          >
            {saving ? "Saving..." : "Save Gateway Settings"}
          </button>

          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTestConnection()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d7d7db] bg-white px-3.5 py-2 text-xs font-medium text-[#21201e] hover:bg-[#e9e9eb] disabled:opacity-60"
          >
            <PlugZap className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{testing ? "Testing..." : "Test Connection"}</span>
          </button>
        </div>

        {testResult && (
          <div
            className={`rounded-md border px-3.5 py-2.5 text-xs space-y-1 ${
              testResult.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-red-200 bg-red-50 text-red-800"
            }`}
          >
            <p className="font-semibold">
              {testResult.ok
                ? `Connected (${testResult.latencyMs} ms)`
                : `Connection failed (${testResult.latencyMs} ms)`}
            </p>
            {testResult.error && <p>{testResult.error}</p>}
            {testResult.models.length > 0 && (
              <p className="font-mono text-[11px] break-all">
                Models: {testResult.models.slice(0, 8).join(", ")}
              </p>
            )}
          </div>
        )}
      </form>

      {/* Interactive Scrubber Lab */}
      <div className="border-t border-[#d7d7db] pt-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[#d97706]" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-[#21201e]">
                Scrubber Lab (Interactive Dry-Run)
              </h3>
              <p className="text-[11px] text-[#6e6a62]">
                Runs entirely in memory — never calls the AI gateway and never stores input text.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SYNTHETIC_SAMPLES.map((sample) => (
              <button
                key={sample.id}
                type="button"
                onClick={() => {
                  setSampleConfig(sample.configText);
                  setSampleFreeText(sample.freeText);
                  setScrubOutput(null);
                  setScrubError(null);
                }}
                className="rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-2.5 py-1 text-[11px] font-medium text-[#21201e] hover:bg-[#e9e9eb]"
              >
                {sample.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#21201e]">
                Free-Text Note / Syslog (Stage 3 PII + Stage 1/2)
              </label>
              <textarea
                rows={2}
                value={sampleFreeText}
                onChange={(e) => setSampleFreeText(e.target.value)}
                className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 font-mono text-[11px] text-[#21201e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[#21201e]">
                Raw Switch Config Sample (Stage 1 + Stage 2)
              </label>
              <textarea
                rows={8}
                value={sampleConfig}
                onChange={(e) => setSampleConfig(e.target.value)}
                className="w-full rounded-md border border-[#d7d7db] bg-[#f5f5f6] px-3 py-2 font-mono text-[11px] text-[#21201e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70"
              />
            </div>

            <button
              type="button"
              disabled={scrubbing}
              onClick={() => void handleRunScrubber()}
              className="rounded-md border border-[#21201e] bg-[#21201e] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#36332f] disabled:opacity-60"
            >
              {scrubbing ? "Scrubbing..." : "Run Scrubber Preview"}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#21201e]">Scrubbed Payload Preview</span>
              {scrubOutput && (
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-red-800">
                    {scrubOutput.summary.secretsRedacted} secrets
                  </span>
                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[#92400e]">
                    {scrubOutput.summary.piiRedacted} PII
                  </span>
                  <span className="rounded border border-[#d7d7db] bg-[#f5f5f6] px-1.5 py-0.5 text-[#21201e]">
                    {scrubOutput.summary.entitiesTokenized} tokens
                  </span>
                </div>
              )}
            </div>

            {scrubError && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
              >
                {scrubError}
              </div>
            )}

            <pre className="min-h-[220px] max-h-[300px] overflow-auto rounded-md border border-[#d7d7db] bg-[#f5f5f6] p-3 font-mono text-[11px] leading-relaxed text-[#21201e] whitespace-pre-wrap break-words">
              {scrubOutput
                ? renderHighlightedText(scrubOutput.scrubbedText)
                : "Click \"Run Scrubber Preview\" to verify secrets and PII are stripped before outbound AI calls."}
            </pre>

            <p className="text-[11px] text-[#6e6a62]">
              Tokens like <span className="font-mono text-[#21201e]">&lt;SW_01&gt;</span> can be
              re-hydrated inside Nodeus for readability. Redacted secrets (
              <span className="font-mono text-red-800">[REDACTED_SECRET]</span>) are discarded
              permanently and never stored or restored.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
