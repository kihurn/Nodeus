import { deleteEncryptedSecret, getEncryptedSecretEnvelope, getSettingJson, maskSecretStatus, readDecryptedSecret, setSettingJson, writeEncryptedSecret, } from "./crypto-vault.js";
import { scrubForAi } from "./scrubber/pipeline.js";
import { UNTRUSTED_TELEMETRY_SYSTEM_NOTE, wrapUntrustedTelemetry, } from "./scrubber/token-vault.js";
import { recordAuditEvent } from "./security-audit.js";
export const AI_SETTINGS_KEY = "ai_gateway_config";
export const SECRET_AI_API_KEY = "ai_api_key";
export const SECRET_AI_EXTRA_HEADERS = "ai_extra_headers_json";
const MAX_SCRUBBED_BYTES = 64 * 1024;
const MIN_TIMEOUT_MS = 5_000;
const MAX_TIMEOUT_MS = 95_000;
const DEFAULT_TIMEOUT_MS = 35_000;
const DEFAULT_MAX_CONCURRENCY = 2;
const VALID_MODES = new Set(["disabled", "local", "remote"]);
const VALID_EFFORTS = new Set(["", "none", "low", "medium", "high"]);
export function clampTimeoutMs(raw) {
    const n = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
    if (!Number.isFinite(n))
        return DEFAULT_TIMEOUT_MS;
    return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(n)));
}
export function clampMaxConcurrency(raw) {
    const n = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? ""), 10);
    if (!Number.isFinite(n))
        return DEFAULT_MAX_CONCURRENCY;
    return Math.min(16, Math.max(1, Math.floor(n)));
}
export function normalizeAiBaseUrl(raw) {
    const trimmed = raw.trim();
    if (!trimmed)
        return "";
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("AI base URL must use http:// or https://.");
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    // Avoid doubling /v1 when callers provide /v1/
    return `${parsed.origin}${cleanPath}`;
}
export function isValidAiBaseUrl(raw) {
    if (!raw.trim())
        return true;
    try {
        normalizeAiBaseUrl(raw);
        return true;
    }
    catch {
        return false;
    }
}
function isLoopbackOrRfc1918(rawUrl) {
    if (!rawUrl)
        return true;
    try {
        const { hostname } = new URL(rawUrl);
        const h = hostname.toLowerCase();
        if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".local")) {
            return true;
        }
        const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (!m)
            return false;
        const [a, b] = [Number(m[1]), Number(m[2])];
        return (a === 10 ||
            a === 127 ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 100 && b >= 64 && b <= 127));
    }
    catch {
        return false;
    }
}
function parseExtraHeaders(rawJson) {
    if (!rawJson || !rawJson.trim())
        return {};
    try {
        const parsed = JSON.parse(rawJson);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
            return {};
        const out = {};
        for (const [k, v] of Object.entries(parsed)) {
            const key = k.trim();
            if (!key || /[\r\n:]/.test(key))
                continue;
            if (key.toLowerCase() === "authorization" || key.toLowerCase() === "host" || key.toLowerCase() === "content-length") {
                continue;
            }
            if (typeof v === "string" && v.trim() && !/[\r\n]/.test(v)) {
                out[key] = v.trim();
            }
        }
        return out;
    }
    catch {
        return {};
    }
}
export function sanitizeSecretError(message, secrets) {
    let clean = message;
    for (const s of secrets) {
        if (s && s.length >= 6) {
            clean = clean.split(s).join("[REDACTED]");
        }
    }
    return clean.slice(0, 260);
}
const DEFAULT_SETTINGS = {
    mode: "disabled",
    baseUrl: "",
    model: "",
    reasoningEffort: "",
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxConcurrency: DEFAULT_MAX_CONCURRENCY,
    ipMode: "token",
    presidioEnabled: false,
    presidioAnalyzerUrl: "http://127.0.0.1:5002",
    presidioAnonymizerUrl: "http://127.0.0.1:5001",
    presidioStrict: false,
};
export function resolveAiConfig() {
    const stored = getSettingJson(AI_SETTINGS_KEY) ?? {};
    const envModeSet = typeof process.env.AI_MODE === "string" && process.env.AI_MODE.trim().length > 0;
    const envBaseSet = typeof process.env.AI_BASE_URL === "string" && process.env.AI_BASE_URL.trim().length > 0;
    const envKeySet = typeof process.env.AI_API_KEY === "string" && process.env.AI_API_KEY.trim().length > 0;
    const envModelSet = typeof process.env.AI_MODEL === "string" && process.env.AI_MODEL.trim().length > 0;
    const envHeadersSet = typeof process.env.AI_EXTRA_HEADERS_JSON === "string" &&
        process.env.AI_EXTRA_HEADERS_JSON.trim().length > 0;
    const envEffortSet = typeof process.env.AI_REASONING_EFFORT === "string" &&
        process.env.AI_REASONING_EFFORT.trim().length > 0;
    const envTimeoutSet = typeof process.env.AI_TIMEOUT_MS === "string" && process.env.AI_TIMEOUT_MS.trim().length > 0;
    const envConcSet = typeof process.env.AI_MAX_CONCURRENCY === "string" &&
        process.env.AI_MAX_CONCURRENCY.trim().length > 0;
    const envPresidioEnabledSet = typeof process.env.PRESIDIO_ENABLED === "string" && process.env.PRESIDIO_ENABLED.trim().length > 0;
    const envAnalyzerSet = typeof process.env.PRESIDIO_ANALYZER_URL === "string" &&
        process.env.PRESIDIO_ANALYZER_URL.trim().length > 0;
    const envAnonymizerSet = typeof process.env.PRESIDIO_ANONYMIZER_URL === "string" &&
        process.env.PRESIDIO_ANONYMIZER_URL.trim().length > 0;
    const envStrictSet = typeof process.env.PRESIDIO_STRICT === "string" && process.env.PRESIDIO_STRICT.trim().length > 0;
    const rawMode = (envModeSet ? process.env.AI_MODE : stored.mode) ?? "disabled";
    const mode = VALID_MODES.has(rawMode) ? rawMode : "disabled";
    const rawBaseUrl = (envBaseSet ? process.env.AI_BASE_URL : stored.baseUrl) ?? "";
    let baseUrl = "";
    try {
        baseUrl = rawBaseUrl ? normalizeAiBaseUrl(rawBaseUrl) : "";
    }
    catch {
        baseUrl = "";
    }
    const rawModel = String((envModelSet ? process.env.AI_MODEL : stored.model) ?? "").trim();
    const rawEffort = String((envEffortSet ? process.env.AI_REASONING_EFFORT : stored.reasoningEffort) ?? "").trim();
    const reasoningEffort = VALID_EFFORTS.has(rawEffort) ? rawEffort : "";
    const timeoutMs = clampTimeoutMs(envTimeoutSet ? process.env.AI_TIMEOUT_MS : stored.timeoutMs);
    const maxConcurrency = clampMaxConcurrency(envConcSet ? process.env.AI_MAX_CONCURRENCY : stored.maxConcurrency);
    let apiKey = "";
    let apiKeyConfigured = false;
    if (envKeySet) {
        apiKey = process.env.AI_API_KEY.trim();
        apiKeyConfigured = true;
    }
    else {
        const envMeta = maskSecretStatus(getEncryptedSecretEnvelope(SECRET_AI_API_KEY));
        if (envMeta.configured) {
            try {
                apiKey = readDecryptedSecret(SECRET_AI_API_KEY) ?? "";
                apiKeyConfigured = Boolean(apiKey);
            }
            catch {
                apiKey = "";
                apiKeyConfigured = false;
            }
        }
    }
    let extraHeaders = {};
    let extraHeadersConfigured = false;
    if (envHeadersSet) {
        extraHeaders = parseExtraHeaders(process.env.AI_EXTRA_HEADERS_JSON);
        extraHeadersConfigured = Object.keys(extraHeaders).length > 0;
    }
    else {
        const envMeta = maskSecretStatus(getEncryptedSecretEnvelope(SECRET_AI_EXTRA_HEADERS));
        if (envMeta.configured) {
            try {
                extraHeaders = parseExtraHeaders(readDecryptedSecret(SECRET_AI_EXTRA_HEADERS));
                extraHeadersConfigured = Object.keys(extraHeaders).length > 0;
            }
            catch {
                extraHeaders = {};
                extraHeadersConfigured = false;
            }
        }
    }
    const ipMode = stored.ipMode === "prefix_preserving" ? "prefix_preserving" : "token";
    const presidioEnabled = envPresidioEnabledSet
        ? process.env.PRESIDIO_ENABLED === "true"
        : Boolean(stored.presidioEnabled);
    const presidioAnalyzerUrl = ((envAnalyzerSet ? process.env.PRESIDIO_ANALYZER_URL : stored.presidioAnalyzerUrl) ||
        DEFAULT_SETTINGS.presidioAnalyzerUrl).replace(/\/+$/, "");
    const presidioAnonymizerUrl = ((envAnonymizerSet ? process.env.PRESIDIO_ANONYMIZER_URL : stored.presidioAnonymizerUrl) ||
        DEFAULT_SETTINGS.presidioAnonymizerUrl).replace(/\/+$/, "");
    const presidioStrict = envStrictSet
        ? process.env.PRESIDIO_STRICT === "true"
        : Boolean(stored.presidioStrict);
    return {
        mode,
        baseUrl,
        model: rawModel,
        reasoningEffort,
        timeoutMs,
        maxConcurrency,
        ipMode,
        presidioEnabled,
        presidioAnalyzerUrl,
        presidioAnonymizerUrl,
        presidioStrict,
        apiKey,
        extraHeaders,
        apiKeyConfigured,
        extraHeadersConfigured,
        extraHeaderNames: Object.keys(extraHeaders),
        envOverrides: {
            mode: envModeSet,
            baseUrl: envBaseSet,
            apiKey: envKeySet,
            model: envModelSet,
            extraHeaders: envHeadersSet,
            reasoningEffort: envEffortSet,
            timeoutMs: envTimeoutSet,
            maxConcurrency: envConcSet,
            presidioEnabled: envPresidioEnabledSet,
            presidioAnalyzerUrl: envAnalyzerSet,
            presidioAnonymizerUrl: envAnonymizerSet,
            presidioStrict: envStrictSet,
        },
        localPublicUrlWarning: mode === "local" && Boolean(baseUrl) && !isLoopbackOrRfc1918(baseUrl),
    };
}
export function getPublicAiConfig() {
    const cfg = resolveAiConfig();
    return {
        mode: cfg.mode,
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        reasoningEffort: cfg.reasoningEffort,
        timeoutMs: cfg.timeoutMs,
        maxConcurrency: cfg.maxConcurrency,
        ipMode: cfg.ipMode,
        presidioEnabled: cfg.presidioEnabled,
        presidioAnalyzerUrl: cfg.presidioAnalyzerUrl,
        presidioAnonymizerUrl: cfg.presidioAnonymizerUrl,
        presidioStrict: cfg.presidioStrict,
        apiKeyConfigured: cfg.apiKeyConfigured,
        extraHeadersConfigured: cfg.extraHeadersConfigured,
        extraHeaderNames: cfg.extraHeaderNames,
        envOverrides: cfg.envOverrides,
        localPublicUrlWarning: cfg.localPublicUrlWarning,
    };
}
export function getPresidioConfigFromResolved(cfg = resolveAiConfig()) {
    return {
        enabled: cfg.presidioEnabled,
        analyzerUrl: cfg.presidioAnalyzerUrl,
        anonymizerUrl: cfg.presidioAnonymizerUrl,
        strict: cfg.presidioStrict,
        timeoutMs: 4000,
    };
}
export function saveAiSettings(input, updatedBy) {
    const prev = getSettingJson(AI_SETTINGS_KEY) ?? {};
    const nextMode = input.mode && VALID_MODES.has(input.mode) ? input.mode : (prev.mode ?? "disabled");
    let nextBaseUrl = prev.baseUrl ?? "";
    if (typeof input.baseUrl === "string") {
        nextBaseUrl = input.baseUrl.trim() ? normalizeAiBaseUrl(input.baseUrl) : "";
    }
    const nextModel = typeof input.model === "string" ? input.model.trim().slice(0, 128) : (prev.model ?? "");
    const nextEffort = typeof input.reasoningEffort === "string" && VALID_EFFORTS.has(input.reasoningEffort)
        ? input.reasoningEffort
        : (prev.reasoningEffort ?? "");
    const nextSettings = {
        mode: nextMode,
        baseUrl: nextBaseUrl,
        model: nextModel,
        reasoningEffort: nextEffort,
        timeoutMs: input.timeoutMs !== undefined
            ? clampTimeoutMs(input.timeoutMs)
            : clampTimeoutMs(prev.timeoutMs),
        maxConcurrency: input.maxConcurrency !== undefined
            ? clampMaxConcurrency(input.maxConcurrency)
            : clampMaxConcurrency(prev.maxConcurrency),
        ipMode: input.ipMode === "prefix_preserving" || input.ipMode === "token"
            ? input.ipMode
            : (prev.ipMode ?? "token"),
        presidioEnabled: typeof input.presidioEnabled === "boolean"
            ? input.presidioEnabled
            : Boolean(prev.presidioEnabled),
        presidioAnalyzerUrl: typeof input.presidioAnalyzerUrl === "string" && input.presidioAnalyzerUrl.trim()
            ? normalizeAiBaseUrl(input.presidioAnalyzerUrl)
            : (prev.presidioAnalyzerUrl ?? DEFAULT_SETTINGS.presidioAnalyzerUrl),
        presidioAnonymizerUrl: typeof input.presidioAnonymizerUrl === "string" && input.presidioAnonymizerUrl.trim()
            ? normalizeAiBaseUrl(input.presidioAnonymizerUrl)
            : (prev.presidioAnonymizerUrl ?? DEFAULT_SETTINGS.presidioAnonymizerUrl),
        presidioStrict: typeof input.presidioStrict === "boolean"
            ? input.presidioStrict
            : Boolean(prev.presidioStrict),
    };
    setSettingJson(AI_SETTINGS_KEY, nextSettings, updatedBy);
    if (input.clearApiKey) {
        deleteEncryptedSecret(SECRET_AI_API_KEY);
    }
    else if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
        writeEncryptedSecret(SECRET_AI_API_KEY, input.apiKey.trim(), updatedBy);
    }
    if (input.clearExtraHeaders) {
        deleteEncryptedSecret(SECRET_AI_EXTRA_HEADERS);
    }
    else if (typeof input.extraHeadersJson === "string" && input.extraHeadersJson.trim().length > 0) {
        const parsed = parseExtraHeaders(input.extraHeadersJson);
        if (Object.keys(parsed).length === 0) {
            throw new Error("Custom headers JSON must be an object with at least one valid header.");
        }
        writeEncryptedSecret(SECRET_AI_EXTRA_HEADERS, JSON.stringify(parsed), updatedBy);
    }
}
// Simple in-memory concurrency semaphore to prevent outage storms from exhausting Nodeus
let inFlightCalls = 0;
export function getActiveAiConcurrency() {
    return inFlightCalls;
}
function buildHeaders(cfg) {
    const headers = {
        "Content-Type": "application/json",
    };
    for (const [k, v] of Object.entries(cfg.extraHeaders)) {
        if (k.trim() && v.trim()) {
            headers[k.trim()] = v.trim();
        }
    }
    if (cfg.apiKey && cfg.apiKey.trim()) {
        headers["Authorization"] = `Bearer ${cfg.apiKey.trim()}`;
    }
    return headers;
}
export async function testAiConnection(options) {
    const resolved = resolveAiConfig();
    const fetchImpl = options?.fetchImpl ?? fetch;
    let baseUrl = resolved.baseUrl;
    if (options?.overrideBaseUrl && options.overrideBaseUrl.trim()) {
        try {
            baseUrl = normalizeAiBaseUrl(options.overrideBaseUrl);
        }
        catch (err) {
            return {
                ok: false,
                latencyMs: 0,
                models: [],
                statusCode: null,
                error: err instanceof Error ? err.message : "Invalid base URL.",
            };
        }
    }
    if (!baseUrl) {
        return {
            ok: false,
            latencyMs: 0,
            models: [],
            statusCode: null,
            error: "AI Base URL is not configured.",
        };
    }
    const apiKey = options?.overrideApiKey?.trim() || resolved.apiKey;
    const extraHeaders = options?.overrideExtraHeaders ?? resolved.extraHeaders;
    const secretList = [apiKey, ...Object.values(extraHeaders)].filter(Boolean);
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(15_000, resolved.timeoutMs));
    try {
        const res = await fetchImpl(`${baseUrl}/models`, {
            method: "GET",
            headers: buildHeaders({ apiKey, extraHeaders }),
            signal: controller.signal,
        });
        const latencyMs = Date.now() - startedAt;
        if (!res.ok) {
            return {
                ok: false,
                latencyMs,
                models: [],
                statusCode: res.status,
                error: sanitizeSecretError(`Gateway returned HTTP ${res.status}.`, secretList),
            };
        }
        const body = (await res.json());
        const models = Array.isArray(body?.data)
            ? body.data
                .map((item) => (typeof item?.id === "string" ? item.id : ""))
                .filter(Boolean)
                .slice(0, 50)
            : [];
        return {
            ok: true,
            latencyMs,
            models,
            statusCode: res.status,
            error: null,
        };
    }
    catch (err) {
        const latencyMs = Date.now() - startedAt;
        const rawMsg = err instanceof Error
            ? err.name === "AbortError"
                ? "Connection timed out."
                : err.message
            : "Gateway unreachable.";
        return {
            ok: false,
            latencyMs,
            models: [],
            statusCode: null,
            error: sanitizeSecretError(rawMsg, secretList),
        };
    }
    finally {
        clearTimeout(timer);
    }
}
export async function diagnoseWithAi(req) {
    const baseCfg = resolveAiConfig();
    const cfg = {
        ...baseCfg,
        ...req.configOverride,
    };
    const fetchImpl = req.fetchImpl ?? fetch;
    if (cfg.mode === "disabled") {
        return {
            status: "fallback",
            diagnosis: null,
            deterministicOnly: true,
            fallbackReason: "AI Gateway is disabled — deterministic rules active.",
            scrubSummary: null,
            latencyMs: 0,
            model: null,
            usage: null,
        };
    }
    if (!cfg.baseUrl || !cfg.model) {
        return {
            status: "fallback",
            diagnosis: null,
            deterministicOnly: true,
            fallbackReason: "AI Gateway Base URL or Model ID is missing.",
            scrubSummary: null,
            latencyMs: 0,
            model: null,
            usage: null,
        };
    }
    if (inFlightCalls >= cfg.maxConcurrency) {
        return {
            status: "busy",
            diagnosis: null,
            deterministicOnly: true,
            fallbackReason: `AI Gateway busy (${cfg.maxConcurrency} concurrent requests max).`,
            scrubSummary: null,
            latencyMs: 0,
            model: cfg.model,
            usage: null,
        };
    }
    inFlightCalls++;
    const startedAt = Date.now();
    let scrubResult = null;
    const secretList = [cfg.apiKey, ...Object.values(cfg.extraHeaders)].filter(Boolean);
    try {
        scrubResult = await scrubForAi({
            configText: req.configText,
            freeTextFields: req.freeTextFields,
            knownEntities: req.knownEntities,
            ipMode: cfg.ipMode,
            presidioConfig: getPresidioConfigFromResolved(cfg),
            actor: req.actor,
            fetchImpl,
        });
        const combinedLines = [];
        for (const [k, v] of Object.entries(scrubResult.payload.freeTextFields)) {
            if (v.trim())
                combinedLines.push(`[${k}]\n${v}`);
        }
        if (scrubResult.payload.configText.trim()) {
            combinedLines.push(`[config_excerpt]\n${scrubResult.payload.configText}`);
        }
        const rawCombined = combinedLines.join("\n\n");
        const bodyBytes = Buffer.byteLength(rawCombined, "utf8");
        if (bodyBytes > MAX_SCRUBBED_BYTES) {
            return {
                status: "fallback",
                diagnosis: null,
                deterministicOnly: true,
                fallbackReason: "Scrubbed diagnostic payload exceeds 64 KB limit.",
                scrubSummary: scrubResult.summary,
                latencyMs: Date.now() - startedAt,
                model: cfg.model,
                usage: null,
            };
        }
        const requestBody = {
            model: cfg.model,
            messages: [
                {
                    role: "system",
                    content: [
                        "You are a concise read-only campus network diagnostics analyst for Nodeus.",
                        "Analyze the provided telemetry excerpt and output a brief root-cause hypothesis and 2–3 safe read-only verification checks.",
                        "Do NOT propose destructive commands or ask for passwords/secrets.",
                        UNTRUSTED_TELEMETRY_SYSTEM_NOTE,
                    ].join(" "),
                },
                {
                    role: "user",
                    content: wrapUntrustedTelemetry(rawCombined),
                },
            ],
        };
        // Only include reasoning_effort when explicitly configured (avoid HTTP 400 on non-reasoning providers)
        if (cfg.reasoningEffort) {
            requestBody.reasoning_effort = cfg.reasoningEffort;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
        try {
            const res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
                method: "POST",
                headers: buildHeaders(cfg),
                body: JSON.stringify(requestBody),
                signal: controller.signal,
            });
            const latencyMs = Date.now() - startedAt;
            if (!res.ok) {
                recordAuditEvent({
                    actorUserId: req.actor?.userId ?? null,
                    actorEmail: req.actor?.email ?? null,
                    action: "ai_diagnose_fallback",
                    target: cfg.model,
                    ipAddress: req.actor?.ipAddress ?? null,
                    outcome: "failure",
                    metadata: { statusCode: res.status, latencyMs },
                });
                return {
                    status: "fallback",
                    diagnosis: null,
                    deterministicOnly: true,
                    fallbackReason: sanitizeSecretError(`AI Gateway returned HTTP ${res.status}.`, secretList),
                    scrubSummary: scrubResult.summary,
                    latencyMs,
                    model: cfg.model,
                    usage: null,
                };
            }
            const data = (await res.json());
            const rawContent = data?.choices?.[0]?.message?.content;
            if (typeof rawContent !== "string" || !rawContent.trim()) {
                return {
                    status: "fallback",
                    diagnosis: null,
                    deterministicOnly: true,
                    fallbackReason: "AI Gateway returned an empty response.",
                    scrubSummary: scrubResult.summary,
                    latencyMs,
                    model: cfg.model,
                    usage: null,
                };
            }
            // Re-hydrate ONLY reversible entity tokens (never secrets or PII) inside Nodeus before returning
            const rehydrated = scrubResult.rehydrate(rawContent.trim());
            recordAuditEvent({
                actorUserId: req.actor?.userId ?? null,
                actorEmail: req.actor?.email ?? null,
                action: "ai_diagnose_completed",
                target: cfg.model,
                ipAddress: req.actor?.ipAddress ?? null,
                outcome: "success",
                metadata: {
                    latencyMs,
                    secretsRedacted: scrubResult.summary.secretsRedacted,
                    entitiesTokenized: scrubResult.summary.entitiesTokenized,
                    totalTokens: data?.usage?.total_tokens ?? null,
                },
            });
            return {
                status: "ok",
                diagnosis: rehydrated,
                deterministicOnly: false,
                fallbackReason: null,
                scrubSummary: scrubResult.summary,
                latencyMs,
                model: cfg.model,
                usage: {
                    promptTokens: typeof data?.usage?.prompt_tokens === "number" ? data.usage.prompt_tokens : null,
                    completionTokens: typeof data?.usage?.completion_tokens === "number"
                        ? data.usage.completion_tokens
                        : null,
                    totalTokens: typeof data?.usage?.total_tokens === "number" ? data.usage.total_tokens : null,
                },
            };
        }
        finally {
            clearTimeout(timer);
        }
    }
    catch (err) {
        const latencyMs = Date.now() - startedAt;
        const rawMsg = err instanceof Error
            ? err.name === "AbortError"
                ? `AI Gateway timed out after ${Math.round(cfg.timeoutMs / 1000)}s.`
                : err.message
            : "AI Gateway error.";
        return {
            status: "fallback",
            diagnosis: null,
            deterministicOnly: true,
            fallbackReason: sanitizeSecretError(rawMsg, secretList),
            scrubSummary: scrubResult?.summary ?? null,
            latencyMs,
            model: cfg.model,
            usage: null,
        };
    }
    finally {
        scrubResult?.clear();
        inFlightCalls = Math.max(0, inFlightCalls - 1);
    }
}
