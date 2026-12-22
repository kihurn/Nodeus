/**
 * Stage 3 — Free-Text PII Scrubber & Optional Microsoft Presidio Sidecar Client.
 * Runs STRICTLY on unstructured free-text fields (descriptions, syslogs, incident notes, prompts).
 * Never run this against raw CLI configuration blocks.
 */

export type PresidioStatus =
  | "used"
  | "disabled"
  | "unavailable_fallback"
  | "blocked_strict";

export interface PresidioConfig {
  enabled: boolean;
  analyzerUrl: string;
  anonymizerUrl: string;
  strict: boolean;
  timeoutMs?: number;
}

export interface FreeTextPiiResult {
  text: string;
  redactedCount: number;
  byCategory: Record<string, number>;
  presidioStatus: PresidioStatus;
}

export class ScrubberError extends Error {
  public readonly code: "presidio_unavailable" | "residual_secret_detected" | "scrub_failed";

  constructor(
    code: "presidio_unavailable" | "residual_secret_detected" | "scrub_failed",
    message: string,
  ) {
    super(message);
    this.name = "ScrubberError";
    this.code = code;
  }
}

const PRESIDIO_ENTITIES = new Set([
  "PERSON",
  "EMAIL_ADDRESS",
  "PHONE_NUMBER",
  "CREDIT_CARD",
  "IBAN_CODE",
  "URL",
  "LOCATION",
]);

function bump(map: Record<string, number>, key: string, delta = 1) {
  if (delta <= 0) return;
  map[key] = (map[key] ?? 0) + delta;
}

function normalizeUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function resolveEnvPresidioConfig(): PresidioConfig {
  return {
    enabled: process.env.PRESIDIO_ENABLED === "true",
    analyzerUrl: normalizeUrl(process.env.PRESIDIO_ANALYZER_URL || "http://127.0.0.1:5002"),
    anonymizerUrl: normalizeUrl(process.env.PRESIDIO_ANONYMIZER_URL || "http://127.0.0.1:5001"),
    strict: process.env.PRESIDIO_STRICT === "true",
    timeoutMs: 4000,
  };
}

/**
 * Deterministic local pre-pass for emails, Malaysian phone numbers, and MyKad/NRIC.
 */
export function redactLocalFreeTextPii(input: string): {
  text: string;
  count: number;
  byCategory: Record<string, number>;
} {
  if (!input) return { text: input, count: 0, byCategory: {} };
  let out = input;
  let count = 0;
  const byCategory: Record<string, number> = {};

  // Emails
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, () => {
    count++;
    bump(byCategory, "email");
    return "[REDACTED_EMAIL]";
  });

  // Malaysian MyKad / NRIC (YYMMDD-PB-#### or compact 12 digits)
  out = out.replace(
    /\b\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-?\d{2}-?\d{4}\b/g,
    () => {
      count++;
      bump(byCategory, "nric");
      return "[REDACTED_NRIC]";
    },
  );

  // Malaysian mobile & landline patterns (+60..., 01x-xxxxxxx(x), 0[3-9]-xxxxxxx(x))
  out = out.replace(
    /(?:\+?60[\s-]?(?:1[0-9]|3|[4-9])[\s-]?\d{3,4}[\s-]?\d{4}|\b01[0-9]-?\d{7,8}\b|\b0[3-9]-?\d{7,8}\b)/g,
    () => {
      count++;
      bump(byCategory, "phone");
      return "[REDACTED_PHONE]";
    },
  );

  return { text: out, count, byCategory };
}

interface AnalyzerEntity {
  entity_type: string;
  start: number;
  end: number;
  score: number;
}

function applyReverseSpanReplacements(text: string, spans: AnalyzerEntity[]): string {
  // Sort descending by start; skip overlapping spans
  const sorted = [...spans].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  let lastStart = out.length + 1;
  for (const s of sorted) {
    if (s.start < 0 || s.end > out.length || s.end <= s.start) continue;
    if (s.end > lastStart) continue;
    const tag =
      s.entity_type === "EMAIL_ADDRESS"
        ? "[REDACTED_EMAIL]"
        : s.entity_type === "PHONE_NUMBER"
          ? "[REDACTED_PHONE]"
          : "[REDACTED_PII]";
    out = `${out.slice(0, s.start)}${tag}${out.slice(s.end)}`;
    lastStart = s.start;
  }
  return out;
}

export async function scrubFreeTextPii(
  input: string,
  configOverride?: Partial<PresidioConfig>,
  fetchImpl: typeof fetch = fetch,
): Promise<FreeTextPiiResult> {
  const cfg: PresidioConfig = {
    ...resolveEnvPresidioConfig(),
    ...configOverride,
  };

  const pre = redactLocalFreeTextPii(input);
  let working = pre.text;
  let total = pre.count;
  const byCategory: Record<string, number> = { ...pre.byCategory };

  if (!cfg.enabled || !working.trim()) {
    return {
      text: working,
      redactedCount: total,
      byCategory,
      presidioStatus: "disabled",
    };
  }

  const timeoutMs = cfg.timeoutMs ?? 4000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const analyzeRes = await fetchImpl(`${normalizeUrl(cfg.analyzerUrl)}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: working,
        language: "en",
      }),
      signal: controller.signal,
    });

    if (!analyzeRes.ok) {
      throw new Error(`Presidio analyzer HTTP ${analyzeRes.status}`);
    }

    const rawEntities = (await analyzeRes.json()) as AnalyzerEntity[];
    const filtered = Array.isArray(rawEntities)
      ? rawEntities.filter(
          (e) =>
            e &&
            typeof e.entity_type === "string" &&
            PRESIDIO_ENTITIES.has(e.entity_type) &&
            typeof e.score === "number" &&
            e.score >= 0.6 &&
            typeof e.start === "number" &&
            typeof e.end === "number",
        )
      : [];

    if (filtered.length > 0) {
      // Try anonymizer sidecar first; fall back cleanly to deterministic reverse-offset span replacement
      let anonymizedText: string | null = null;
      try {
        const anonRes = await fetchImpl(`${normalizeUrl(cfg.anonymizerUrl)}/anonymize`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: working,
            analyzer_results: filtered,
            anonymizers: {
              DEFAULT: { type: "replace", new_value: "[REDACTED_PII]" },
              EMAIL_ADDRESS: { type: "replace", new_value: "[REDACTED_EMAIL]" },
              PHONE_NUMBER: { type: "replace", new_value: "[REDACTED_PHONE]" },
            },
          }),
          signal: controller.signal,
        });
        if (anonRes.ok) {
          const anonPayload = (await anonRes.json()) as { text?: string };
          if (typeof anonPayload.text === "string") {
            anonymizedText = anonPayload.text;
          }
        }
      } catch {
        anonymizedText = null;
      }

      working =
        anonymizedText !== null
          ? anonymizedText
          : applyReverseSpanReplacements(working, filtered);

      for (const entity of filtered) {
        total++;
        bump(byCategory, `presidio_${entity.entity_type.toLowerCase()}`);
      }
    }

    return {
      text: working,
      redactedCount: total,
      byCategory,
      presidioStatus: "used",
    };
  } catch {
    if (cfg.strict) {
      throw new ScrubberError(
        "presidio_unavailable",
        "Presidio sidecar is unreachable and PRESIDIO_STRICT is enabled.",
      );
    }
    return {
      text: working,
      redactedCount: total,
      byCategory,
      presidioStatus: "unavailable_fallback",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkPresidioHealth(
  configOverride?: Partial<PresidioConfig>,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  enabled: boolean;
  strict: boolean;
  analyzerOk: boolean;
  anonymizerOk: boolean;
}> {
  const cfg: PresidioConfig = {
    ...resolveEnvPresidioConfig(),
    ...configOverride,
  };

  if (!cfg.enabled) {
    return {
      enabled: false,
      strict: cfg.strict,
      analyzerOk: false,
      anonymizerOk: false,
    };
  }

  const probe = async (url: string): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetchImpl(`${normalizeUrl(url)}/health`, {
        method: "GET",
        signal: controller.signal,
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };

  const [analyzerOk, anonymizerOk] = await Promise.all([
    probe(cfg.analyzerUrl),
    probe(cfg.anonymizerUrl),
  ]);

  return {
    enabled: true,
    strict: cfg.strict,
    analyzerOk,
    anonymizerOk,
  };
}
