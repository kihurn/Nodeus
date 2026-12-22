import { recordAuditEvent } from "../security-audit.js";
import {
  scrubFreeTextPii,
  ScrubberError,
  type PresidioConfig,
  type PresidioStatus,
} from "./presidio-client.js";
import {
  EphemeralTokenVault,
  type IpAnonymizationMode,
  type ScrubKnownEntities,
} from "./token-vault.js";
import { stripVendorSecrets } from "./vendor-secrets.js";

export interface AuditActor {
  userId?: string | null;
  email?: string | null;
  ipAddress?: string | null;
}

export interface ScrubInput {
  configText?: string;
  freeTextFields?: Record<string, string>;
  knownEntities?: ScrubKnownEntities;
  ipMode?: IpAnonymizationMode;
  presidioConfig?: Partial<PresidioConfig>;
  actor?: AuditActor;
  fetchImpl?: typeof fetch;
  skipAudit?: boolean;
}

export interface ScrubSummary {
  secretsRedacted: number;
  piiRedacted: number;
  entitiesTokenized: number;
  byCategory: Record<string, number>;
  stagesRan: string[];
  presidioStatus: PresidioStatus;
  durationMs: number;
}

export interface ScrubResult {
  payload: {
    configText: string;
    freeTextFields: Record<string, string>;
  };
  summary: ScrubSummary;
  rehydrate: (text: string) => string;
  clear: () => void;
}

function mergeCounts(target: Record<string, number>, src: Record<string, number>) {
  for (const [k, v] of Object.entries(src)) {
    target[k] = (target[k] ?? 0) + v;
  }
}

function worstPresidioStatus(statuses: PresidioStatus[]): PresidioStatus {
  if (statuses.includes("blocked_strict")) return "blocked_strict";
  if (statuses.includes("unavailable_fallback")) return "unavailable_fallback";
  if (statuses.includes("used")) return "used";
  return "disabled";
}

/**
 * 3-Layer AI Privacy Airlock orchestrator.
 * Strictly fail-closed: throws ScrubberError if Presidio strict mode fails or if
 * any residual secret survives the final Stage 1 verification sweep.
 */
export async function scrubForAi(input: ScrubInput): Promise<ScrubResult> {
  const startedAt = Date.now();
  const vault = new EphemeralTokenVault({ ipMode: input.ipMode ?? "token" });
  const stagesRan: string[] = [];
  const byCategory: Record<string, number> = {};
  let secretsRedacted = 0;
  let piiRedacted = 0;
  const presidioStatuses: PresidioStatus[] = [];

  try {
    // Stage 1: Irreversible vendor secrets stripper on BOTH configText and freeTextFields
    stagesRan.push("stage1_vendor_secrets");
    const collectedUsernames = new Set<string>(input.knownEntities?.usernames ?? []);

    const configStage1 = stripVendorSecrets(input.configText ?? "");
    secretsRedacted += configStage1.count;
    mergeCounts(byCategory, configStage1.byCategory);
    for (const u of configStage1.extractedUsernames) collectedUsernames.add(u);

    const freeTextStage1: Record<string, string> = {};
    for (const [field, val] of Object.entries(input.freeTextFields ?? {})) {
      const res = stripVendorSecrets(val ?? "");
      freeTextStage1[field] = res.text;
      secretsRedacted += res.count;
      mergeCounts(byCategory, res.byCategory);
      for (const u of res.extractedUsernames) collectedUsernames.add(u);
    }

    // Stage 3: Free-text PII (local MY/email patterns + optional Presidio sidecar)
    // Strictly NEVER run on raw config blocks — only freeTextFields AND extracted description line values!
    stagesRan.push("stage3_free_text_pii");
    const freeTextStage3: Record<string, string> = {};
    for (const [field, val] of Object.entries(freeTextStage1)) {
      const piiRes = await scrubFreeTextPii(val, input.presidioConfig, input.fetchImpl);
      freeTextStage3[field] = piiRes.text;
      piiRedacted += piiRes.redactedCount;
      mergeCounts(byCategory, piiRes.byCategory);
      presidioStatuses.push(piiRes.presidioStatus);
    }

    // Safely extract ONLY `description ...` values from configText, scrub PII, splice back
    let configWithPiiScrubbed = configStage1.text;
    if (configWithPiiScrubbed) {
      const lines = configWithPiiScrubbed.split("\n");
      const outLines: string[] = [];
      for (const line of lines) {
        const descMatch = line.match(/^(\s*description\s+)(.+)$/i);
        if (descMatch) {
          const piiRes = await scrubFreeTextPii(
            descMatch[2],
            input.presidioConfig,
            input.fetchImpl,
          );
          outLines.push(`${descMatch[1]}${piiRes.text}`);
          piiRedacted += piiRes.redactedCount;
          mergeCounts(byCategory, piiRes.byCategory);
          presidioStatuses.push(piiRes.presidioStatus);
        } else {
          outLines.push(line);
        }
      }
      configWithPiiScrubbed = outLines.join("\n");
    }

    // Stage 2: Ephemeral reversible entity tokenization across the entire payload
    stagesRan.push("stage2_token_vault");
    const mergedEntities: ScrubKnownEntities = {
      ...input.knownEntities,
      usernames: Array.from(collectedUsernames),
    };

    const configTokenized = vault.tokenize(configWithPiiScrubbed, mergedEntities);
    const freeTextTokenized: Record<string, string> = {};
    for (const [field, val] of Object.entries(freeTextStage3)) {
      freeTextTokenized[field] = vault.tokenize(val, mergedEntities);
    }

    // Final fail-closed leak assertion sweep
    stagesRan.push("stage4_leak_assertion");
    const configLeakCheck = stripVendorSecrets(configTokenized);
    if (configLeakCheck.count > 0) {
      throw new ScrubberError(
        "residual_secret_detected",
        "Outbound AI payload blocked: residual secret pattern detected after sanitization.",
      );
    }
    for (const [field, val] of Object.entries(freeTextTokenized)) {
      const freeLeakCheck = stripVendorSecrets(val);
      if (freeLeakCheck.count > 0) {
        throw new ScrubberError(
          "residual_secret_detected",
          `Outbound AI payload blocked: residual secret detected in field "${field}".`,
        );
      }
    }

    const vaultStats = vault.getStats();
    mergeCounts(byCategory, vaultStats.byCategory);
    const presidioStatus = worstPresidioStatus(presidioStatuses);
    const durationMs = Date.now() - startedAt;

    const summary: ScrubSummary = {
      secretsRedacted,
      piiRedacted,
      entitiesTokenized: vaultStats.total,
      byCategory,
      stagesRan,
      presidioStatus,
      durationMs,
    };

    if (!input.skipAudit) {
      recordAuditEvent({
        actorUserId: input.actor?.userId ?? null,
        actorEmail: input.actor?.email ?? null,
        action: "ai_scrub_executed",
        target: input.configText ? "config+freetext" : "freetext",
        ipAddress: input.actor?.ipAddress ?? null,
        outcome: "success",
        metadata: {
          secretsRedacted,
          piiRedacted,
          entitiesTokenized: vaultStats.total,
          presidioStatus,
          durationMs,
        },
      });
    }

    return {
      payload: {
        configText: configTokenized,
        freeTextFields: freeTextTokenized,
      },
      summary,
      rehydrate: (text: string) => vault.rehydrate(text),
      clear: () => vault.clear(),
    };
  } catch (err) {
    vault.clear();
    if (!input.skipAudit) {
      recordAuditEvent({
        actorUserId: input.actor?.userId ?? null,
        actorEmail: input.actor?.email ?? null,
        action: "ai_scrub_blocked",
        target: err instanceof ScrubberError ? err.code : "scrub_failed",
        ipAddress: input.actor?.ipAddress ?? null,
        outcome: "denied",
        metadata: {
          secretsRedacted,
          piiRedacted,
          reason: err instanceof Error ? err.name : "unknown",
        },
      });
    }
    if (err instanceof ScrubberError) {
      throw err;
    }
    throw new ScrubberError(
      "scrub_failed",
      "Privacy airlock encountered an unexpected error and blocked outbound transmission.",
    );
  }
}
