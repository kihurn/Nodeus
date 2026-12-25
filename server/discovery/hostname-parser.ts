import vm from "node:vm";
import type { HostnamePatternMode } from "./db.js";

export interface ParsedHostnameLocation {
  matched: boolean;
  mode: HostnamePatternMode;
  building: string | null;
  floor: string | null;
  role: string | null;
  source: "pattern" | "sys_location" | "none";
}

export interface HostnameRegexValidation {
  ok: boolean;
  error?: string;
}

const MAX_REGEX_LENGTH = 160;
const MAX_SAMPLE_LENGTH = 128;
const MATCH_TIME_LIMIT_MS = 50;

/**
 * Runs a user's pattern with a hard time limit: no list of banned shapes catches every slow one.
 * Returns "timeout" when the limit interrupted the match.
 */
function execWithLimit(re: RegExp, input: string): RegExpExecArray | null | "timeout" {
  try {
    return vm.runInNewContext("re.exec(input)", { re, input }, { timeout: MATCH_TIME_LIMIT_MS }) as RegExpExecArray | null;
  } catch {
    return "timeout";
  }
}

// Generic, non-campus-specific naming preset:
// e.g. hq-f2-access-01, bldg1-l3-core-02, sitea-g-dist-01, west-01-sw-04
const STANDARD_HOSTNAME_RE =
  /^(?<building>[a-z][a-z0-9]{1,15})[-_](?:(?:level|lvl|floor|f|l)[-_]?)?(?<floor>lg|b\d+|g|\d{1,2})[-_](?<role>router|rtr|fw|firewall|lb|core|mdf|dist|distribution|idf|access|acc|sw|wlc|ap)[-_]?\d{1,4}$/i;

const ROLE_NORMALIZE_MAP: Record<string, string> = {
  router: "router",
  rtr: "router",
  fw: "firewall",
  firewall: "firewall",
  lb: "load_balancer",
  core: "core",
  mdf: "core",
  dist: "distribution",
  distribution: "distribution",
  idf: "access",
  access: "access",
  acc: "access",
  sw: "access",
  wlc: "wlc",
  ap: "ap",
};

/**
 * Rejects regexes prone to catastrophic backtracking (ReDoS):
 * - Length > MAX_REGEX_LENGTH
 * - Lookarounds / backreferences
 * - Nested quantifiers like (a+)+, (a*)*, (a+){2,}, (a|aa)+
 */
export function validateSafeRegex(rawPattern: string): HostnameRegexValidation {
  const pattern = rawPattern.trim();
  if (!pattern) {
    return { ok: false, error: "Custom regex pattern cannot be empty." };
  }
  if (pattern.length > MAX_REGEX_LENGTH) {
    return {
      ok: false,
      error: `Custom regex must be at most ${MAX_REGEX_LENGTH} characters.`,
    };
  }
  if (/\(\?(?:=|!|<=|<!)/.test(pattern)) {
    return { ok: false, error: "Lookahead and lookbehind assertions are not allowed." };
  }
  if (/\\[1-9]/.test(pattern) || /\\k</.test(pattern)) {
    return { ok: false, error: "Backreferences are not allowed." };
  }

  // Strip safe named-capture (?<name>...) and non-capturing (?:...) prefixes before
  // scanning for nested quantifiers inside grouped subexpressions (e.g. (a+)+, (.*)+).
  const normalizedForQuantCheck = pattern
    .replace(/\(\?<[A-Za-z_][A-Za-z0-9_]*>/g, "(")
    .replace(/\(\?:/g, "(");

  // Detect nested quantifiers inside grouped subexpressions (e.g. (a+)+, (.*)+, (\w+)*)
  const nestedQuantifierRe = /\([^()]*[+*?][^()]*\)\s*(?:[+*]|\{\s*\d+\s*,)/;
  if (nestedQuantifierRe.test(normalizedForQuantCheck)) {
    return {
      ok: false,
      error: "Nested quantifiers (e.g. (a+)+) are blocked to prevent slow matching.",
    };
  }

  // Detect adjacent quantifiers (e.g. a++, a*+, a?*)
  if (/(?:[+*]|\{\d+(?:,\d*)?\})\s*[+*?]/.test(normalizedForQuantCheck)) {
    return {
      ok: false,
      error: "Chained quantifiers are blocked to prevent slow matching.",
    };
  }

  // Detect overlapping wildcard/alternation quantified groups like (.*|a)+ or (a|a)+
  if (/\([^()]*\|[^()]*\)\s*(?:[+*]|\{\s*\d+\s*,)/.test(normalizedForQuantCheck)) {
    return {
      ok: false,
      error: "Repeated alternation groups are blocked to prevent backtracking spikes.",
    };
  }

  // Detect overly broad unbounded repetitions inside multiple sections (e.g. .*.*.*)
  const dotStarCount = (pattern.match(/\.\*/g) || []).length;
  if (dotStarCount > 2) {
    return {
      ok: false,
      error: "Use specific character classes instead of more than two '.*' wildcards.",
    };
  }

  let compiled: RegExp;
  try {
    compiled = new RegExp(pattern, "i");
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid regex syntax: ${err.message}` : "Invalid regex syntax.",
    };
  }

  // Quick sanity smoke check on a synthetic worst-case input
  if (execWithLimit(compiled, "a".repeat(64) + "!") === "timeout") {
    return {
      ok: false,
      error: "Regex took too long during safety verification.",
    };
  }

  return { ok: true };
}

function normalizeRole(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  return ROLE_NORMALIZE_MAP[key] ?? null;
}

function parseSysLocation(sysLocation?: string | null): {
  building: string | null;
  floor: string | null;
} {
  if (!sysLocation || !sysLocation.trim()) {
    return { building: null, floor: null };
  }
  const clean = sysLocation.trim().slice(0, 120);
  const parts = clean.split(/[/,;>]+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return {
      building: parts[0].slice(0, 48),
      floor: parts[1].replace(/^(?:floor|level|fl|l)\s*/i, "").slice(0, 16) || null,
    };
  }
  return { building: parts[0]?.slice(0, 48) ?? null, floor: null };
}

export function parseHostnameByMode(
  hostname: string,
  mode: HostnamePatternMode,
  customRegex?: string,
  sysLocation?: string | null,
): ParsedHostnameLocation {
  const safeHost = hostname.trim().slice(0, MAX_SAMPLE_LENGTH);

  if (mode === "manual") {
    const loc = parseSysLocation(sysLocation);
    return {
      matched: Boolean(loc.building),
      mode,
      building: loc.building,
      floor: loc.floor,
      role: null,
      source: loc.building ? "sys_location" : "none",
    };
  }

  let re: RegExp | null = STANDARD_HOSTNAME_RE;
  if (mode === "custom") {
    const validation = validateSafeRegex(customRegex ?? "");
    if (!validation.ok) {
      return {
        matched: false,
        mode,
        building: null,
        floor: null,
        role: null,
        source: "none",
      };
    }
    re = new RegExp((customRegex ?? "").trim(), "i");
  }

  const result = mode === "custom" ? execWithLimit(re, safeHost) : re.exec(safeHost);
  const m = result === "timeout" ? null : result;
  if (m && m.groups) {
    const building = m.groups.building ? m.groups.building.trim().toUpperCase().slice(0, 32) : null;
    const floor = m.groups.floor ? m.groups.floor.trim().toUpperCase().slice(0, 16) : null;
    const role = normalizeRole(m.groups.role) ?? (m.groups.role?.trim().toLowerCase() || null);
    if (building || floor || role) {
      return {
        matched: true,
        mode,
        building,
        floor,
        role,
        source: "pattern",
      };
    }
  }

  const fallback = parseSysLocation(sysLocation);
  if (fallback.building) {
    return {
      matched: false,
      mode,
      building: fallback.building,
      floor: fallback.floor,
      role: null,
      source: "sys_location",
    };
  }

  return {
    matched: false,
    mode,
    building: null,
    floor: null,
    role: null,
    source: "none",
  };
}

export interface HostnamePreviewItem {
  hostname: string;
  matched: boolean;
  building: string | null;
  floor: string | null;
  role: string | null;
  source: "pattern" | "sys_location" | "none";
}

export function previewHostnamePattern(
  mode: HostnamePatternMode,
  regex: string | undefined,
  samples: string[],
): { ok: boolean; error?: string; results: HostnamePreviewItem[] } {
  if (mode === "custom") {
    const validation = validateSafeRegex(regex ?? "");
    if (!validation.ok) {
      return { ok: false, error: validation.error, results: [] };
    }
  }
  const results = samples
    .slice(0, 25)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((hostname) => {
      const parsed = parseHostnameByMode(hostname, mode, regex);
      return {
        hostname: hostname.slice(0, MAX_SAMPLE_LENGTH),
        matched: parsed.matched,
        building: parsed.building,
        floor: parsed.floor,
        role: parsed.role,
        source: parsed.source,
      };
    });

  return { ok: true, results };
}
