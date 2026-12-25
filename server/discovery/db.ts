import crypto from "node:crypto";
import { db } from "../db.js";
import {
  decryptSecret,
  encryptSecret,
  getEncryptedSecretEnvelope,
  maskSecretStatus,
  type MaskedSecretStatus,
} from "../crypto-vault.js";

export type DataMode = "live" | "demo";
export type MapPack = "none" | "sunway_campus";
export type AiDefaultMode = "disabled" | "local" | "remote";
export type HostnamePatternMode = "standard" | "custom" | "manual";
export type ApprovalPolicy = "auto_high_confidence" | "manual_all";
export type ScanJobStatus =
  | "pending"
  | "running"
  | "paused"
  | "cancelled"
  | "completed"
  | "failed";
export type ScanStage = "reachability" | "lldp" | "ssh_verify" | "scoring";
export type BatchType = "auto_approved" | "manual_approved";
export type BatchStatus = "committed" | "undone";
export type CandidateTriageStatus = "pending" | "auto_approved" | "approved" | "dismissed";
export type IgnoreRuleType = "ip" | "cidr" | "hostname_prefix" | "chassis_serial";
export type HostKeyStatus = "pinned" | "drift_alert";

export interface SiteProfile {
  id: string;
  siteName: string;
  mapPack: MapPack;
  dataMode: DataMode;
  aiDefaultMode: AiDefaultMode;
  hostnamePatternMode: HostnamePatternMode;
  hostnamePatternRegex: string;
  approvalPolicy: ApprovalPolicy;
  onboardingStep: number;
  declaredCidrs: string[];
  seedIps: string[];
  seedPreflightPassedAt: string | null;
  seedPreflightHost: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface ManagedDeviceRow {
  id: string;
  hostname: string;
  mgmt_ip: string;
  chassis_serial: string | null;
  vendor: string;
  os_version: string | null;
  model: string | null;
  role: string;
  building: string | null;
  floor: string | null;
  status: string;
  parent_device_id: string | null;
  approved_batch_id: string | null;
  manual_notes: string | null;
  polling_enabled: number;
  source: string;
  group_name?: string | null;
  /** Uplink a person chose, instead of the one LLDP shows */
  uplink_by_hand?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ManagedLinkRow {
  id: string;
  source_device_id: string;
  source_port: string;
  target_device_id: string;
  target_port: string;
  protocol: "lldp" | "cdp";
  approved_batch_id: string | null;
  created_at: string;
}

export interface ScanJobRow {
  id: string;
  status: ScanJobStatus;
  stage: ScanStage;
  cidrs_json: string;
  seed_ips_json: string;
  progress_json: string;
  failed_subnets_json: string;
  diagnostics_json: string;
  started_by: string | null;
  started_at: string;
  finished_at: string | null;
  error_summary: string | null;
}

export interface DiscoveryBatchRow {
  id: string;
  scan_job_id: string | null;
  batch_type: BatchType;
  device_count: number;
  status: BatchStatus;
  approved_by: string | null;
  approved_at: string;
  undone_by: string | null;
  undone_at: string | null;
}

export interface DiscoveryCandidateRow {
  id: string;
  scan_job_id: string | null;
  hostname: string;
  mgmt_ip: string;
  chassis_serial: string | null;
  vendor: string;
  os_version: string | null;
  model: string | null;
  role: string;
  building: string | null;
  floor: string | null;
  lldp_parent_ref: string | null;
  sys_location: string | null;
  confidence_score: number;
  confidence_signals_json: string;
  dedup_match_id: string | null;
  dedup_reason: string | null;
  triage_status: CandidateTriageStatus;
  batch_id: string | null;
  manual_notes: string | null;
  ssh_verified: number;
  lldp_port: string | null;
  parent_port: string | null;
  created_at: string;
  updated_at: string;
}

export interface DiscoveryIgnoreRuleRow {
  id: string;
  rule_type: IgnoreRuleType;
  pattern: string;
  reason: string | null;
  created_by: string | null;
  created_at: string;
}

export interface SshHostKeyRow {
  id: string;
  host_ip: string;
  hostname: string | null;
  key_type: string;
  fingerprint_sha256: string;
  status: HostKeyStatus;
  first_seen_at: string;
  last_seen_at: string;
  last_verified_by: string | null;
  previous_fingerprint_sha256: string | null;
}

export const DISCOVERY_SECRET_KEYS = {
  sshUser: { key: "discovery_ssh_user", aad: "discovery:ssh_user" },
  sshPassword: { key: "discovery_ssh_password", aad: "discovery:ssh_password" },
  sshKey: { key: "discovery_ssh_key", aad: "discovery:ssh_key" },
  snmpv3User: { key: "discovery_snmpv3_user", aad: "discovery:snmpv3_user" },
  snmpv3Auth: { key: "discovery_snmpv3_auth", aad: "discovery:snmpv3_auth" },
  snmpv3Priv: { key: "discovery_snmpv3_priv", aad: "discovery:snmpv3_priv" },
} as const;

export type DiscoverySecretName = keyof typeof DISCOVERY_SECRET_KEYS;

export function getServerDataMode(): DataMode {
  return process.env.NODEUS_DATA_MODE === "demo" ? "demo" : "live";
}

export function initDiscoverySchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS nodeus_site_profile (
      id TEXT PRIMARY KEY,
      site_name TEXT NOT NULL DEFAULT 'Primary Site',
      map_pack TEXT NOT NULL DEFAULT 'none' CHECK (map_pack IN ('none', 'sunway_campus')),
      data_mode TEXT NOT NULL DEFAULT 'live' CHECK (data_mode IN ('live', 'demo')),
      ai_default_mode TEXT NOT NULL DEFAULT 'disabled' CHECK (ai_default_mode IN ('disabled', 'local', 'remote')),
      hostname_pattern_mode TEXT NOT NULL DEFAULT 'standard' CHECK (hostname_pattern_mode IN ('standard', 'custom', 'manual')),
      hostname_pattern_regex TEXT NOT NULL DEFAULT '',
      approval_policy TEXT NOT NULL DEFAULT 'auto_high_confidence' CHECK (approval_policy IN ('auto_high_confidence', 'manual_all')),
      onboarding_step INTEGER NOT NULL DEFAULT 1,
      declared_cidrs_json TEXT NOT NULL DEFAULT '[]',
      seed_ips_json TEXT NOT NULL DEFAULT '[]',
      seed_preflight_passed_at TEXT,
      seed_preflight_host TEXT,
      updated_at TEXT NOT NULL,
      updated_by TEXT
    );

    CREATE TABLE IF NOT EXISTS managed_devices (
      id TEXT PRIMARY KEY,
      hostname TEXT NOT NULL,
      mgmt_ip TEXT NOT NULL,
      chassis_serial TEXT,
      vendor TEXT NOT NULL DEFAULT 'unknown',
      os_version TEXT,
      model TEXT,
      role TEXT NOT NULL DEFAULT 'access',
      building TEXT,
      floor TEXT,
      status TEXT NOT NULL DEFAULT 'unknown',
      parent_device_id TEXT,
      approved_batch_id TEXT,
      manual_notes TEXT,
      polling_enabled INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'discovery',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_managed_devices_chassis_serial
      ON managed_devices (chassis_serial)
      WHERE chassis_serial IS NOT NULL AND chassis_serial <> '';
    CREATE INDEX IF NOT EXISTS idx_managed_devices_mgmt_ip
      ON managed_devices (mgmt_ip);
    CREATE INDEX IF NOT EXISTS idx_managed_devices_hostname
      ON managed_devices (hostname);
    CREATE INDEX IF NOT EXISTS idx_managed_devices_batch
      ON managed_devices (approved_batch_id);

    CREATE TABLE IF NOT EXISTS device_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE
    );

    CREATE TABLE IF NOT EXISTS managed_links (
      id TEXT PRIMARY KEY,
      source_device_id TEXT NOT NULL,
      source_port TEXT NOT NULL DEFAULT '',
      target_device_id TEXT NOT NULL,
      target_port TEXT NOT NULL DEFAULT '',
      protocol TEXT NOT NULL DEFAULT 'lldp' CHECK (protocol IN ('lldp', 'cdp')),
      approved_batch_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_managed_links_source
      ON managed_links (source_device_id);
    CREATE INDEX IF NOT EXISTS idx_managed_links_target
      ON managed_links (target_device_id);
    CREATE INDEX IF NOT EXISTS idx_managed_links_batch
      ON managed_links (approved_batch_id);

    CREATE TABLE IF NOT EXISTS discovery_scan_jobs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'paused', 'cancelled', 'completed', 'failed')),
      stage TEXT NOT NULL CHECK (stage IN ('reachability', 'lldp', 'ssh_verify', 'scoring')),
      cidrs_json TEXT NOT NULL DEFAULT '[]',
      seed_ips_json TEXT NOT NULL DEFAULT '[]',
      progress_json TEXT NOT NULL DEFAULT '{}',
      failed_subnets_json TEXT NOT NULL DEFAULT '[]',
      diagnostics_json TEXT NOT NULL DEFAULT '{}',
      started_by TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      error_summary TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_discovery_scan_jobs_started_at
      ON discovery_scan_jobs (started_at DESC);

    CREATE TABLE IF NOT EXISTS discovery_batches (
      id TEXT PRIMARY KEY,
      scan_job_id TEXT,
      batch_type TEXT NOT NULL CHECK (batch_type IN ('auto_approved', 'manual_approved')),
      device_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'committed' CHECK (status IN ('committed', 'undone')),
      approved_by TEXT,
      approved_at TEXT NOT NULL,
      undone_by TEXT,
      undone_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_discovery_batches_approved_at
      ON discovery_batches (approved_at DESC);

    CREATE TABLE IF NOT EXISTS discovery_candidates (
      id TEXT PRIMARY KEY,
      scan_job_id TEXT,
      hostname TEXT NOT NULL,
      mgmt_ip TEXT NOT NULL,
      chassis_serial TEXT,
      vendor TEXT NOT NULL DEFAULT 'unknown',
      os_version TEXT,
      model TEXT,
      role TEXT NOT NULL DEFAULT 'access',
      building TEXT,
      floor TEXT,
      lldp_parent_ref TEXT,
      sys_location TEXT,
      confidence_score INTEGER NOT NULL DEFAULT 0,
      confidence_signals_json TEXT NOT NULL DEFAULT '[]',
      dedup_match_id TEXT,
      dedup_reason TEXT,
      triage_status TEXT NOT NULL DEFAULT 'pending' CHECK (triage_status IN ('pending', 'auto_approved', 'approved', 'dismissed')),
      batch_id TEXT,
      manual_notes TEXT,
      ssh_verified INTEGER NOT NULL DEFAULT 0,
      lldp_port TEXT,
      parent_port TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_discovery_candidates_triage
      ON discovery_candidates (triage_status, confidence_score DESC);
    CREATE INDEX IF NOT EXISTS idx_discovery_candidates_scan_job
      ON discovery_candidates (scan_job_id);
    CREATE INDEX IF NOT EXISTS idx_discovery_candidates_batch
      ON discovery_candidates (batch_id);

    CREATE TABLE IF NOT EXISTS discovery_ignore_rules (
      id TEXT PRIMARY KEY,
      rule_type TEXT NOT NULL CHECK (rule_type IN ('ip', 'cidr', 'hostname_prefix', 'chassis_serial')),
      pattern TEXT NOT NULL,
      reason TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_ignore_rules_unique
      ON discovery_ignore_rules (rule_type, pattern);

    CREATE TABLE IF NOT EXISTS ssh_host_keys (
      id TEXT PRIMARY KEY,
      host_ip TEXT NOT NULL UNIQUE,
      hostname TEXT,
      key_type TEXT NOT NULL DEFAULT 'ssh-ed25519',
      fingerprint_sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pinned' CHECK (status IN ('pinned', 'drift_alert')),
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_verified_by TEXT,
      previous_fingerprint_sha256 TEXT
    );
  `);
  // Columns added after the first release. *_by_hand: chosen by a person, a scan leaves it alone. imported_json keeps a switch as it was on the imported list.
  for (const column of ["imported_json TEXT", "netbox_id INTEGER", "netbox_added INTEGER", "group_id TEXT", "uplink_by_hand TEXT", "role_by_hand INTEGER"]) {
    const name = column.split(" ")[0];
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('managed_devices') WHERE name = ?`).get(name)) {
      db.exec(`ALTER TABLE managed_devices ADD COLUMN ${column}`);
    }
  }
}

initDiscoverySchema();

const DEFAULT_PROFILE_ID = "default";

function safeParseArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function getSiteProfile(): SiteProfile {
  const row = db
    .prepare(`SELECT * FROM nodeus_site_profile WHERE id = ?`)
    .get(DEFAULT_PROFILE_ID) as Record<string, unknown> | undefined;

  if (!row) {
    const now = new Date().toISOString();
    const dataMode = getServerDataMode();
    db.prepare(
      `INSERT OR IGNORE INTO nodeus_site_profile (
        id, site_name, map_pack, data_mode, ai_default_mode,
        hostname_pattern_mode, hostname_pattern_regex, approval_policy,
        onboarding_step, declared_cidrs_json, seed_ips_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      DEFAULT_PROFILE_ID,
      "Primary Site",
      "none",
      dataMode,
      "disabled",
      "standard",
      "",
      "auto_high_confidence",
      1,
      "[]",
      "[]",
      now,
    );
    return {
      id: DEFAULT_PROFILE_ID,
      siteName: "Primary Site",
      mapPack: "none",
      dataMode,
      aiDefaultMode: "disabled",
      hostnamePatternMode: "standard",
      hostnamePatternRegex: "",
      approvalPolicy: "auto_high_confidence",
      onboardingStep: 1,
      declaredCidrs: [],
      seedIps: [],
      seedPreflightPassedAt: null,
      seedPreflightHost: null,
      updatedAt: now,
      updatedBy: null,
    };
  }

  return {
    id: String(row.id),
    siteName: String(row.site_name ?? "Primary Site"),
    mapPack: row.map_pack === "sunway_campus" ? "sunway_campus" : "none",
    dataMode: row.data_mode === "demo" ? "demo" : getServerDataMode(),
    aiDefaultMode:
      row.ai_default_mode === "local" || row.ai_default_mode === "remote"
        ? row.ai_default_mode
        : "disabled",
    hostnamePatternMode:
      row.hostname_pattern_mode === "custom" || row.hostname_pattern_mode === "manual"
        ? row.hostname_pattern_mode
        : "standard",
    hostnamePatternRegex: String(row.hostname_pattern_regex ?? ""),
    approvalPolicy:
      row.approval_policy === "manual_all" ? "manual_all" : "auto_high_confidence",
    onboardingStep: Math.max(1, Math.min(4, Number(row.onboarding_step) || 1)),
    declaredCidrs: safeParseArray(String(row.declared_cidrs_json ?? "[]")),
    seedIps: safeParseArray(String(row.seed_ips_json ?? "[]")),
    seedPreflightPassedAt: row.seed_preflight_passed_at
      ? String(row.seed_preflight_passed_at)
      : null,
    seedPreflightHost: row.seed_preflight_host ? String(row.seed_preflight_host) : null,
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
  };
}

export interface UpdateSiteProfileInput {
  siteName?: string;
  mapPack?: MapPack;
  aiDefaultMode?: AiDefaultMode;
  hostnamePatternMode?: HostnamePatternMode;
  hostnamePatternRegex?: string;
  approvalPolicy?: ApprovalPolicy;
  onboardingStep?: number;
  declaredCidrs?: string[];
  seedIps?: string[];
  seedPreflightPassedAt?: string | null;
  seedPreflightHost?: string | null;
}

export function updateSiteProfile(
  patch: UpdateSiteProfileInput,
  updatedBy: string | null,
): SiteProfile {
  const current = getSiteProfile();
  const next: SiteProfile = {
    ...current,
    siteName: patch.siteName !== undefined ? patch.siteName.trim().slice(0, 120) || "Primary Site" : current.siteName,
    mapPack: patch.mapPack ?? current.mapPack,
    dataMode: getServerDataMode(),
    aiDefaultMode: patch.aiDefaultMode ?? current.aiDefaultMode,
    hostnamePatternMode: patch.hostnamePatternMode ?? current.hostnamePatternMode,
    hostnamePatternRegex:
      patch.hostnamePatternRegex !== undefined
        ? patch.hostnamePatternRegex.slice(0, 240)
        : current.hostnamePatternRegex,
    approvalPolicy: patch.approvalPolicy ?? current.approvalPolicy,
    onboardingStep:
      patch.onboardingStep !== undefined
        ? Math.max(1, Math.min(4, Math.floor(patch.onboardingStep)))
        : current.onboardingStep,
    declaredCidrs: patch.declaredCidrs ?? current.declaredCidrs,
    seedIps: patch.seedIps ?? current.seedIps,
    seedPreflightPassedAt:
      patch.seedPreflightPassedAt !== undefined
        ? patch.seedPreflightPassedAt
        : current.seedPreflightPassedAt,
    seedPreflightHost:
      patch.seedPreflightHost !== undefined
        ? patch.seedPreflightHost
        : current.seedPreflightHost,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };

  db.prepare(
    `UPDATE nodeus_site_profile
     SET site_name = ?,
         map_pack = ?,
         data_mode = ?,
         ai_default_mode = ?,
         hostname_pattern_mode = ?,
         hostname_pattern_regex = ?,
         approval_policy = ?,
         onboarding_step = ?,
         declared_cidrs_json = ?,
         seed_ips_json = ?,
         seed_preflight_passed_at = ?,
         seed_preflight_host = ?,
         updated_at = ?,
         updated_by = ?
     WHERE id = ?`,
  ).run(
    next.siteName,
    next.mapPack,
    next.dataMode,
    next.aiDefaultMode,
    next.hostnamePatternMode,
    next.hostnamePatternRegex,
    next.approvalPolicy,
    next.onboardingStep,
    JSON.stringify(next.declaredCidrs),
    JSON.stringify(next.seedIps),
    next.seedPreflightPassedAt,
    next.seedPreflightHost,
    next.updatedAt,
    next.updatedBy,
    DEFAULT_PROFILE_ID,
  );

  return next;
}

const upsertSecretStmt = db.prepare(`
  INSERT INTO nodeus_secrets (key, envelope, updated_at, updated_by)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET
    envelope = excluded.envelope,
    updated_at = excluded.updated_at,
    updated_by = excluded.updated_by
`);
const deleteSecretStmt = db.prepare(`DELETE FROM nodeus_secrets WHERE key = ?`);

/**
 * Store discovery credentials encrypted via AES-256-GCM with distinct AAD bindings.
 * Never persists plaintext secrets in nodeus_site_profile or audit logs.
 */
export function writeDiscoverySecret(
  name: DiscoverySecretName,
  plaintext: string,
  updatedBy: string | null,
): void {
  const spec = DISCOVERY_SECRET_KEYS[name];
  const envelope = encryptSecret(plaintext, spec.aad);
  upsertSecretStmt.run(spec.key, envelope, new Date().toISOString(), updatedBy);
}

export function readDiscoverySecret(name: DiscoverySecretName): string | null {
  const spec = DISCOVERY_SECRET_KEYS[name];
  const env = getEncryptedSecretEnvelope(spec.key);
  if (!env) return null;
  return decryptSecret(env, spec.aad);
}

export function deleteDiscoverySecret(name: DiscoverySecretName): void {
  deleteSecretStmt.run(DISCOVERY_SECRET_KEYS[name].key);
}

export function getDiscoveryCredentialStatus(): Record<DiscoverySecretName, MaskedSecretStatus> & {
  sshConfigured: boolean;
  snmpv3Configured: boolean;
} {
  const sshUser = maskSecretStatus(getEncryptedSecretEnvelope(DISCOVERY_SECRET_KEYS.sshUser.key));
  const sshPassword = maskSecretStatus(
    getEncryptedSecretEnvelope(DISCOVERY_SECRET_KEYS.sshPassword.key),
  );
  const sshKey = maskSecretStatus(getEncryptedSecretEnvelope(DISCOVERY_SECRET_KEYS.sshKey.key));
  const snmpv3User = maskSecretStatus(
    getEncryptedSecretEnvelope(DISCOVERY_SECRET_KEYS.snmpv3User.key),
  );
  const snmpv3Auth = maskSecretStatus(
    getEncryptedSecretEnvelope(DISCOVERY_SECRET_KEYS.snmpv3Auth.key),
  );
  const snmpv3Priv = maskSecretStatus(
    getEncryptedSecretEnvelope(DISCOVERY_SECRET_KEYS.snmpv3Priv.key),
  );

  return {
    sshUser,
    sshPassword,
    sshKey,
    snmpv3User,
    snmpv3Auth,
    snmpv3Priv,
    sshConfigured: sshUser.configured && (sshKey.configured || sshPassword.configured),
    snmpv3Configured: snmpv3User.configured && snmpv3Auth.configured,
  };
}

export function countManagedDevices(): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM managed_devices`).get() as
    | { count: number }
    | undefined;
  return row?.count ?? 0;
}

export function countPendingCandidates(): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS count FROM discovery_candidates WHERE triage_status = 'pending'`)
    .get() as { count: number } | undefined;
  return row?.count ?? 0;
}

export function listManagedDevices(): ManagedDeviceRow[] {
  return db
    .prepare(
      `SELECT d.*, g.name AS group_name
       FROM managed_devices d LEFT JOIN device_groups g ON g.id = d.group_id
       ORDER BY d.hostname ASC`,
    )
    .all() as ManagedDeviceRow[];
}

export function listManagedLinks(): ManagedLinkRow[] {
  return db
    .prepare(`SELECT * FROM managed_links ORDER BY created_at ASC`)
    .all() as ManagedLinkRow[];
}

export function listIgnoreRules(): DiscoveryIgnoreRuleRow[] {
  return db
    .prepare(`SELECT * FROM discovery_ignore_rules ORDER BY created_at DESC`)
    .all() as DiscoveryIgnoreRuleRow[];
}

export function addIgnoreRule(input: {
  ruleType: IgnoreRuleType;
  pattern: string;
  reason?: string;
  createdBy?: string | null;
}): DiscoveryIgnoreRuleRow {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const pattern = input.pattern.trim().slice(0, 128);
  const reason = input.reason ? input.reason.trim().slice(0, 240) : null;
  db.prepare(
    `INSERT OR IGNORE INTO discovery_ignore_rules (id, rule_type, pattern, reason, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, input.ruleType, pattern, reason, input.createdBy ?? null, createdAt);

  return db
    .prepare(`SELECT * FROM discovery_ignore_rules WHERE rule_type = ? AND pattern = ?`)
    .get(input.ruleType, pattern) as DiscoveryIgnoreRuleRow;
}

export function deleteIgnoreRule(id: string): boolean {
  const info = db.prepare(`DELETE FROM discovery_ignore_rules WHERE id = ?`).run(id);
  return info.changes > 0;
}
