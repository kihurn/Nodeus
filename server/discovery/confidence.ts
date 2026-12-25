import { isIpInCidr } from "./cidr-guard.js";
import type { DiscoveryIgnoreRuleRow, ManagedDeviceRow } from "./db.js";

export interface ConfidenceSignal {
  key:
    | "hostname_matched"
    | "ssh_verified"
    | "lldp_parent_found"
    | "location_mapped"
    | "no_duplicate_conflict"
    | "vendor_supported"
    | "ignore_rule_check";
  label: string;
  passed: boolean;
  weight: number;
  detail: string;
}

export interface DedupCheckResult {
  matchedDeviceId: string | null;
  reason: "chassis_serial" | "mgmt_ip" | "hostname" | null;
  detail: string | null;
}

export interface ConfidenceEvaluationInput {
  hostname: string;
  mgmtIp: string;
  chassisSerial?: string | null;
  vendor: string;
  sshVerified: boolean;
  lldpParentRef?: string | null;
  hostnameMatched: boolean;
  building?: string | null;
  floor?: string | null;
  existingDevices: ManagedDeviceRow[];
  ignoreRules: DiscoveryIgnoreRuleRow[];
}

export interface ConfidenceEvaluationResult {
  score: number;
  tier: "high" | "review";
  ignored: boolean;
  ignoreReason: string | null;
  dedup: DedupCheckResult;
  signals: ConfidenceSignal[];
}

const SUPPORTED_VENDORS = new Set(["cisco_iosxe", "huawei_vrp", "aruba_aoscx", "dell_os10", "nokia_srl", "linux", "cisco", "huawei", "aruba"]);

/**
 * Deduplicate against existing managed_devices:
 * Check chassis_serial FIRST (survives DHCP drift & hostname renames),
 * then mgmt_ip, then hostname.
 */
export function checkDuplicateDevice(
  candidate: { hostname: string; mgmtIp: string; chassisSerial?: string | null },
  existingDevices: ManagedDeviceRow[],
): DedupCheckResult {
  const serial = candidate.chassisSerial?.trim().toUpperCase();
  if (serial) {
    const bySerial = existingDevices.find(
      (d) => d.chassis_serial && d.chassis_serial.trim().toUpperCase() === serial,
    );
    if (bySerial) {
      return {
        matchedDeviceId: bySerial.id,
        reason: "chassis_serial",
        detail: `Matches existing chassis serial on ${bySerial.hostname} (${bySerial.mgmt_ip}) — possible DHCP drift or rename.`,
      };
    }
  }

  const ip = candidate.mgmtIp.trim();
  if (ip) {
    const byIp = existingDevices.find((d) => d.mgmt_ip.trim() === ip);
    if (byIp) {
      return {
        matchedDeviceId: byIp.id,
        reason: "mgmt_ip",
        detail: `Management IP already assigned to ${byIp.hostname} — possible RMA swap or IP conflict.`,
      };
    }
  }

  const host = candidate.hostname.trim().toLowerCase();
  if (host) {
    const byHost = existingDevices.find((d) => d.hostname.trim().toLowerCase() === host);
    if (byHost) {
      return {
        matchedDeviceId: byHost.id,
        reason: "hostname",
        detail: `Hostname already exists on ${byHost.mgmt_ip} — verify before approving.`,
      };
    }
  }

  return { matchedDeviceId: null, reason: null, detail: null };
}

export function matchIgnoreRule(
  candidate: { hostname: string; mgmtIp: string; chassisSerial?: string | null },
  rules: DiscoveryIgnoreRuleRow[],
): DiscoveryIgnoreRuleRow | null {
  for (const rule of rules) {
    const pattern = rule.pattern.trim();
    if (!pattern) continue;
    if (rule.rule_type === "ip" && candidate.mgmtIp.trim() === pattern) {
      return rule;
    }
    if (rule.rule_type === "cidr" && isIpInCidr(candidate.mgmtIp.trim(), pattern)) {
      return rule;
    }
    if (
      rule.rule_type === "hostname_prefix" &&
      candidate.hostname.trim().toLowerCase().startsWith(pattern.toLowerCase())
    ) {
      return rule;
    }
    if (
      rule.rule_type === "chassis_serial" &&
      candidate.chassisSerial &&
      candidate.chassisSerial.trim().toUpperCase() === pattern.toUpperCase()
    ) {
      return rule;
    }
  }
  return null;
}

export function evaluateDiscoveryConfidence(
  input: ConfidenceEvaluationInput,
): ConfidenceEvaluationResult {
  const dedup = checkDuplicateDevice(
    {
      hostname: input.hostname,
      mgmtIp: input.mgmtIp,
      chassisSerial: input.chassisSerial,
    },
    input.existingDevices,
  );
  const matchedIgnore = matchIgnoreRule(
    {
      hostname: input.hostname,
      mgmtIp: input.mgmtIp,
      chassisSerial: input.chassisSerial,
    },
    input.ignoreRules,
  );

  const vendorSupported = SUPPORTED_VENDORS.has(input.vendor.trim().toLowerCase());
  const locationMapped = Boolean(input.building?.trim() && input.floor?.trim());
  const lldpFound = Boolean(input.lldpParentRef?.trim());
  const noConflict = dedup.matchedDeviceId === null;
  const notIgnored = matchedIgnore === null;

  const signals: ConfidenceSignal[] = [
    {
      key: "ssh_verified",
      label: "Read-only SSH verified",
      passed: input.sshVerified,
      weight: 25,
      detail: input.sshVerified
        ? "Host responded to allowlisted read-only verification command."
        : "Not verified via read-only SSH (SNMP/ICMP only or auth pending).",
    },
    {
      key: "hostname_matched",
      label: "Hostname pattern matched",
      passed: input.hostnameMatched,
      weight: 20,
      detail: input.hostnameMatched
        ? "Matches the site's naming convention or its imported switch list."
        : "Does not match the configured hostname template.",
    },
    {
      key: "lldp_parent_found",
      label: "LLDP/CDP parent found",
      passed: lldpFound,
      weight: 15,
      detail: lldpFound
        ? `Upstream neighbor identified: ${input.lldpParentRef}.`
        : "No upstream LLDP/CDP parent observed during crawl.",
    },
    {
      key: "location_mapped",
      label: "Building & floor mapped",
      passed: locationMapped,
      weight: 15,
      detail: locationMapped
        ? `Mapped to ${input.building} · Floor ${input.floor}.`
        : "Missing building or floor assignment.",
    },
    {
      key: "no_duplicate_conflict",
      label: "No duplicate conflict",
      passed: noConflict,
      weight: 15,
      detail: noConflict
        ? "No matching chassis serial, IP, or hostname in inventory."
        : dedup.detail ?? "Matches an existing managed device.",
    },
    {
      key: "vendor_supported",
      label: "Supported vendor OS",
      passed: vendorSupported,
      weight: 5,
      detail: vendorSupported
        ? `Vendor "${input.vendor}" is in the read-only command allowlist.`
        : `Vendor "${input.vendor || "unknown"}" requires manual confirmation.`,
    },
    {
      key: "ignore_rule_check",
      label: "Not excluded by ignore rule",
      passed: notIgnored,
      weight: 5,
      detail: notIgnored
        ? "No active ignore rule matched this device."
        : `Matched ignore rule (${matchedIgnore?.rule_type}: ${matchedIgnore?.pattern}).`,
    },
  ];

  const score = signals.reduce((sum, s) => sum + (s.passed ? s.weight : 0), 0);

  // Strict High Confidence rule: score >= 90 AND zero duplicate conflicts AND SSH verified AND not ignored
  const tier: "high" | "review" =
    score >= 90 && noConflict && input.sshVerified && notIgnored ? "high" : "review";

  return {
    score,
    tier,
    ignored: !notIgnored,
    ignoreReason: matchedIgnore
      ? `${matchedIgnore.rule_type}:${matchedIgnore.pattern}`
      : null,
    dedup,
    signals,
  };
}
