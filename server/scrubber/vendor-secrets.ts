/**
 * Stage 1 — Deterministic Irreversible Secret Stripper.
 * Covers Cisco IOS-XE, Huawei VRP, Aruba AOS-CX, PEM blocks, known key prefixes,
 * JWTs, high-entropy assignments, and base64-encoded secret prefix checks.
 *
 * Every secret is replaced with [REDACTED_SECRET] (or [REDACTED_CONTACT] for SNMP sys-info contact).
 * Secrets are NEVER placed into any reversible token map.
 */

export const REDACTED_SECRET = "[REDACTED_SECRET]";
export const REDACTED_CONTACT = "[REDACTED_CONTACT]";

export interface VendorSecretResult {
  text: string;
  count: number;
  byCategory: Record<string, number>;
  extractedUsernames: string[];
}

const KNOWN_SECRET_PREFIXES = ["c0re_", "sk-", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "AKIA", "-----BEGIN "];

/** Each rule keeps group 1 and replaces group 2. */
const COMMAND_SECRETS: Array<[string, RegExp]> = [
  // inside a tacacs/radius server block; the type digit tells it from a key number
  ["aaa_shared_key", /^(\s+key\s+[067]\s+)(\S+)(?=\s*$)/i],
  ["neighbor_password", /^(\s*(?:neighbor|peer)\s+\S+\s+password(?:\s+(?:[0567]|cipher|simple|plain))?\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)/i],
  ["routing_auth", /\b(message-digest-key\s+\d+\s+md5(?:\s+[07])?\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)/i],
  ["routing_auth", /\b(authentication-mode\s+\S+(?:\s+\d+)?\s+(?:cipher|plain|simple)\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)/i],
  ["snmp_community", /^(\s*snmp-agent\s+target-host\b.*?\bsecurityname(?:\s+cipher)?\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)/i],
  [
    "snmp_community",
    /^(\s*snmp-server\s+host\s+\S+(?:\s+vrf\s+\S+)?(?:\s+(?:traps|informs))?(?:\s+version\s+(?:1|2c|3(?:\s+(?:auth|noauth|priv))?))?\s+)(?!(?:vrf|traps|informs|version)\b)(\S+)/i,
  ],
  // OSPF/RIP interface authentication keys (plaintext or Cisco type-7)
  ["routing_auth", /\b((?:ip\s+)?(?:ospf|rip)\s+authentication-key\s+(?:[0-7]\s+)?)(\S+)/i],
  // Generic keyed authentication-key (SR Linux / VRP cipher forms)
  ["routing_auth", /\b(authentication-key\s+(?:cipher|md5|hmac-sha-?\d*|simple|plain)\s+)(%@%@[\s\S]*?%@%@|\S+)/i],
  // HSRP / VRRP group authentication
  ["hsrp_vrrp_auth", /\b((?:standby|vrrp)\s+\d+\s+authentication\s+(?:md5\s+key-string|text)\s+(?:[0-7]\s+)?)(\S+)/i],
  ["hsrp_vrrp_auth", /\b(standby\s+\d+\s+authentication\s+)(?!(?:md5|text)\b)(\S+)/i],
  ["hsrp_vrrp_auth", /\b(vrrp\s+vrid\s+\d+\s+authentication-mode\s+(?:simple|md5)\s+(?:(?:plain|cipher)\s+)?)(\S+)/i],
  // NTP authentication key
  ["ntp_auth", /\b(ntp\s+authentication-key\s+\d+\s+(?:md5|sha1|sha256)\s+)(\S+)/i],
  // PPP CHAP/PAP credentials
  ["ppp_auth", /\b(ppp\s+(?:chap|pap)\s+(?:password|secret)\s+(?:[0-7]\s+)?)(\S+)/i],
  // service account passwords (ftp/tftp/smtp)
  ["service_password", /\b((?:ftp|tftp|smtp)\s+password\s+(?:[0-7]\s+)?)(\S+)/i],
  // IKE/IPsec pre-shared key (the key sits after "key", not after "address")
  ["pre_shared_key", /\b(pre-shared-key\b[\s\S]*?\bkey\s+(?:cipher\s+)?)(\S+)/i],
  // "secret <type> <value>" on its own line ("enable secret" has its own rule below)
  ["line_secret", /^(\s*secret\s+(?:[0-9]\s+)?)(?!(?:is|are)\b)(\S+)/i],
  // quoted SNMP community (SR Linux: set / system ... community "X")
  ["snmp_community", /\b(community\s+)("(?:[^"\\]|\\.)*")/i],
  // credential written out in free text
  ["freetext_password", /\b((?:password|passphrase|secret)s?\s*(?:is|are|:|=)\s*)(\S+)/i],
];

function shannonEntropy(input: string): number {
  if (!input.length) return 0;
  const counts = new Map<string, number>();
  for (const ch of input) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const c of counts.values()) {
    const p = c / input.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isPlaceholder(val: string): boolean {
  const trimmed = val.trim().replace(/^["']|["']$/g, "");
  return (
    trimmed === REDACTED_SECRET ||
    trimmed === REDACTED_CONTACT ||
    trimmed === "[REDACTED_EMAIL]" ||
    trimmed === "[REDACTED_PHONE]" ||
    trimmed === "[REDACTED_NRIC]" ||
    trimmed === "[REDACTED_PII]" ||
    /^<[A-Z0-9_]+>$/.test(trimmed)
  );
}

function looksLikeInterfaceName(val: string): boolean {
  return /^(?:GigabitEthernet|TenGigabitEthernet|XGigabitEthernet|FastEthernet|Ethernet|Vlanif|LoopBack|Tunnel|Port-channel|Eth-Trunk|Gi|Te|Fa|Et|GE|XGE)\d+(?:\/\d+)*(?:\.\d+)?$/i.test(
    val.trim(),
  );
}

function bump(map: Record<string, number>, key: string, amount = 1) {
  if (amount <= 0) return;
  map[key] = (map[key] ?? 0) + amount;
}

function hasSecretInDecodedBase64(token: string): boolean {
  if (token.length < 24 || token.length > 512) return false;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(token)) return false;
  try {
    const normalized = token.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = Buffer.from(normalized, "base64").toString("utf8");
    if (!decoded) return false;
    return KNOWN_SECRET_PREFIXES.some((prefix) => decoded.includes(prefix));
  } catch {
    return false;
  }
}

export function stripVendorSecrets(rawText: string): VendorSecretResult {
  if (!rawText) {
    return { text: rawText, count: 0, byCategory: {}, extractedUsernames: [] };
  }

  const byCategory: Record<string, number> = {};
  const extractedUsernames = new Set<string>();
  let total = 0;

  const track = (category: string, delta = 1) => {
    total += delta;
    bump(byCategory, category, delta);
  };

  // 1. Multi-line PEM private key blocks first
  let working = rawText.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    () => {
      track("pem_private_key");
      return REDACTED_SECRET;
    },
  );

  // Also catch unclosed PEM headers just in case of truncated configs
  working = working.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*/g, () => {
    track("pem_private_key");
    return REDACTED_SECRET;
  });

  // Huawei %^%# blobs go before the keyword rules: those stop at a space and would leave half behind.
  // A blob with no closing marker is redacted to the end of its line.
  working = working.replace(/%\^%#(?:[^\r\n]*?%\^%#|[^\r\n]*)/g, () => {
    track("huawei_cipher_blob");
    return REDACTED_SECRET;
  });

  // 2. Line-by-line vendor CLI sanitization (preserves structure & CRLF/LF)
  const lines = working.split(/\r?\n/);
  const processedLines = lines.map((line) => {
    let out = line;

    // Extract usernames BEFORE redacting password fields on the same line
    const ciscoUserMatch = out.match(/^\s*username\s+("?[^"\s]+"?)\b/i);
    if (ciscoUserMatch?.[1]) extractedUsernames.add(ciscoUserMatch[1].replace(/^"|"$/g, ""));

    const huaweiUserMatch = out.match(/^\s*local-user\s+("?[^"\s]+"?)\b/i);
    if (huaweiUserMatch?.[1]) extractedUsernames.add(huaweiUserMatch[1].replace(/^"|"$/g, ""));

    const arubaUserMatch = out.match(/^\s*user\s+("?[^"\s]+"?)\s+(?:group|password)\b/i);
    if (arubaUserMatch?.[1]) extractedUsernames.add(arubaUserMatch[1].replace(/^"|"$/g, ""));

    // --- Cisco IOS-XE ---
    // enable secret|password [level N] [0|5|7|8|9] <value>
    out = out.replace(
      /^(\s*enable\s+(?:secret|password)(?:\s+level\s+\d+)?(?:\s+[05789])?\s+)(.+?)\s*$/i,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("cisco_enable");
        return `${prefix}${REDACTED_SECRET}`;
      },
    );

    // username <user> ... (secret|password) [0|5|7|8|9] <value>
    out = out.replace(
      /^(\s*username\s+.+?\b(?:secret|password)(?:\s+[05789])?\s+)(.+?)\s*$/i,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("cisco_username_secret");
        return `${prefix}${REDACTED_SECRET}`;
      },
    );

    // snmp-server community <community> [RO|RW] [ACL...]
    out = out.replace(
      /^(\s*snmp-server\s+community\s+)(\S+)(\s*.*)$/i,
      (full, prefix: string, community: string, rest: string) => {
        if (isPlaceholder(community)) return full;
        track("snmp_community");
        return `${prefix}${REDACTED_SECRET}${rest}`;
      },
    );

    // snmp-server user ... auth <alg> <pass> [priv <alg> <pass>]
    out = out.replace(
      /(\bsnmp-server\s+user\s+\S+.*?\bauth\s+\S+\s+)(\S+)((?:\s+priv\s+(?:\S+\s+)?\S+)?)/i,
      (full, p1: string, authPass: string, privPart: string) => {
        let next = full;
        let changed = false;
        let nextAuth = authPass;
        if (!isPlaceholder(authPass)) {
          nextAuth = REDACTED_SECRET;
          track("snmpv3_secret");
          changed = true;
        }
        let nextPriv = privPart;
        if (privPart) {
          nextPriv = privPart.replace(
            /^(\s+priv\s+(?:\S+\s+)?)(\S+)$/i,
            (pf, pp: string, pv: string) => {
              if (isPlaceholder(pv)) return pf;
              track("snmpv3_secret");
              changed = true;
              return `${pp}${REDACTED_SECRET}`;
            },
          );
        }
        if (changed) next = `${p1}${nextAuth}${nextPriv}`;
        return next;
      },
    );

    // (tacacs-server|radius-server|tacacs|radius) ... key [0|6|7] <value>
    out = out.replace(
      /^(\s*(?:tacacs-server|radius-server|tacacs|radius)\b.*?\bkey(?:\s+[067])?\s+)(?!plaintext\b|ciphertext\b)(.+?)\s*$/i,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("aaa_shared_key");
        return `${prefix}${REDACTED_SECRET}`;
      },
    );

    // Aruba AOS-CX radius-server / tacacs-server key (plaintext|ciphertext) <value>
    out = out.replace(
      /^(\s*(?:radius-server|tacacs-server)\b.*?\bkey\s+(?:plaintext|ciphertext)\s+)(.+?)\s*$/i,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("aruba_aaa_key");
        return `${prefix}${REDACTED_SECRET}`;
      },
    );

    // line vty|con|aux password [0|7] <value> OR key-string [0|7] <value>
    out = out.replace(
      /^(\s*(?:password|key-string)(?:\s+[07])?\s+)(.+?)\s*$/i,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("line_or_key_string");
        return `${prefix}${REDACTED_SECRET}`;
      },
    );

    // crypto isakmp key <value>, pre-shared-key <value>, wpa-psk <value>
    out = out.replace(
      /^(\s*(?:crypto\s+isakmp\s+key|pre-shared-key|wpa-psk)(?:\s+(?:ascii|hex|0|6|7|cipher|simple|plaintext|ciphertext|local|remote))*\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)(\s*.*)$/i,
      (full, prefix: string, val: string, rest: string) => {
        if (isPlaceholder(val)) return full;
        track("psk_secret");
        return `${prefix}${REDACTED_SECRET}${rest}`;
      },
    );

    // Secrets that follow their own command. Free text in a description is left alone.
    if (!/^\s*description\s/i.test(out)) {
      for (const [category, rule] of COMMAND_SECRETS) {
        out = out.replace(rule, (full, prefix: string, val: string) => {
          if (isPlaceholder(val)) return full;
          track(category);
          return `${prefix}${REDACTED_SECRET}`;
        });
      }
    }

    // --- Huawei VRP ---
    // Handle %@%@ ... %@%@ and %$%$ ... %$%$ cipher blobs (may contain spaces/symbols)
    out = out.replace(
      /^(\s*local-user\s+.+?\bpassword\s+(?:irreversible-cipher|cipher|simple)\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)(\s*.*)$/i,
      (full, prefix: string, val: string, rest: string) => {
        if (isPlaceholder(val)) return full;
        track("huawei_local_user_secret");
        return `${prefix}${REDACTED_SECRET}${rest}`;
      },
    );

    out = out.replace(
      /^(\s*super\s+password(?:\s+level\s+\d+)?\s+(?:irreversible-cipher|cipher|simple)\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)(\s*.*)$/i,
      (full, prefix: string, val: string, rest: string) => {
        if (isPlaceholder(val)) return full;
        track("huawei_super_secret");
        return `${prefix}${REDACTED_SECRET}${rest}`;
      },
    );

    out = out.replace(
      /^(\s*set\s+authentication\s+password\s+(?:cipher|simple)\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)(\s*.*)$/i,
      (full, prefix: string, val: string, rest: string) => {
        if (isPlaceholder(val)) return full;
        track("huawei_auth_secret");
        return `${prefix}${REDACTED_SECRET}${rest}`;
      },
    );

    out = out.replace(
      /^(\s*snmp-agent\s+community\s+(?:read|write)(?:\s+(?:cipher|simple))?\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)(\s*.*)$/i,
      (full, prefix: string, val: string, rest: string) => {
        if (isPlaceholder(val)) return full;
        track("huawei_snmp_community");
        return `${prefix}${REDACTED_SECRET}${rest}`;
      },
    );

    out = out.replace(
      /(\bsnmp-agent\s+usm-user\b.*?\b(?:authentication-mode|privacy-mode)\s+\S+\s+)(?:cipher\s+)?(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)/gi,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("huawei_snmpv3_secret");
        return `${prefix}${REDACTED_SECRET}`;
      },
    );

    out = out.replace(
      /^(\s*(?:radius-server|hwtacacs-server)\s+(?:shared-key)(?:\s+(?:cipher|simple))?\s+)(%@%@[\s\S]*?%@%@|%\$%\$[\s\S]*?%\$%\$|\S+)(\s*.*)$/i,
      (full, prefix: string, val: string, rest: string) => {
        if (isPlaceholder(val)) return full;
        track("huawei_aaa_secret");
        return `${prefix}${REDACTED_SECRET}${rest}`;
      },
    );

    // Huawei SNMP contact PII
    out = out.replace(
      /^(\s*snmp-agent\s+sys-info\s+contact\s+)(.+?)\s*$/i,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("snmp_contact");
        return `${prefix}${REDACTED_CONTACT}`;
      },
    );

    // Catch standalone Huawei cipher blobs appearing on any line
    out = out.replace(/(%@%@[^@]+%@%@|%\$%\$[^$]+%\$%\$)/g, () => {
      track("huawei_cipher_blob");
      return REDACTED_SECRET;
    });

    // --- Aruba AOS-CX ---
    // snmpv3 user <user> auth <alg> auth-pass (plaintext|ciphertext) <value> [priv <alg> priv-pass (plaintext|ciphertext) <value>]
    out = out.replace(
      /(\b(?:auth-pass|priv-pass)\s+(?:plaintext|ciphertext)\s+)(\S+)/gi,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("aruba_snmpv3_secret");
        return `${prefix}${REDACTED_SECRET}`;
      },
    );

    // user <user> ... password (plaintext|ciphertext) <value>
    out = out.replace(
      /^(\s*user\s+.+?\bpassword\s+(?:plaintext|ciphertext)\s+)(.+?)\s*$/i,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val)) return full;
        track("aruba_user_secret");
        return `${prefix}${REDACTED_SECRET}`;
      },
    );

    // Stored hashes and encrypted keys on any brand: $aes1$salt$data, $ar2$..., $6$..., $y$...
    out = out.replace(/\$[A-Za-z0-9]{1,10}\$[^\s"']{16,}/g, () => {
      track("stored_hash");
      return REDACTED_SECRET;
    });

    // --- Generic Tokens, Bearer, Prefixed API Keys & JWTs ---
    out = out.replace(/(Authorization:\s*Bearer\s+)([A-Za-z0-9._~+/=-]+)/gi, (full, prefix: string, tok: string) => {
      if (isPlaceholder(tok)) return full;
      track("bearer_token");
      return `${prefix}${REDACTED_SECRET}`;
    });

    out = out.replace(/\b(c0re_[A-Za-z0-9_-]{12,})\b/g, () => {
      track("c0re_api_key");
      return REDACTED_SECRET;
    });

    out = out.replace(/\b(gh[pousr]_[A-Za-z0-9_]{20,})\b/g, () => {
      track("github_token");
      return REDACTED_SECRET;
    });

    out = out.replace(/\b(sk-[A-Za-z0-9_-]{20,})\b/g, () => {
      track("api_key_prefix");
      return REDACTED_SECRET;
    });

    out = out.replace(/\b(AKIA[0-9A-Z]{16})\b/g, () => {
      track("aws_access_key");
      return REDACTED_SECRET;
    });

    out = out.replace(/\b(eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g, () => {
      track("jwt_token");
      return REDACTED_SECRET;
    });

    // High-entropy key=value / key: value secret assignments
    out = out.replace(
      /\b((?:api_?key|token|secret|password|passwd|psk|auth_?key|priv_?key)\s*[:=]\s*)(["']?)([^\s"']+)\2/gi,
      (full, prefix: string, quote: string, val: string) => {
        if (isPlaceholder(val) || looksLikeInterfaceName(val)) return full;
        if (val.length >= 12 && shannonEntropy(val) >= 3.5) {
          track("high_entropy_assignment");
          return `${prefix}${quote}${REDACTED_SECRET}${quote}`;
        }
        return full;
      },
    );

    // Single-pass Base64 decode check for encoded known secret prefixes
    out = out.replace(
      /(^|[\s"'=:,])([A-Za-z0-9+/_-]{22,}={0,2})(?=$|[\s"',;)\]])/g,
      (full, lead: string, candidate: string) => {
        if (isPlaceholder(candidate) || looksLikeInterfaceName(candidate)) return full;
        if (hasSecretInDecodedBase64(candidate)) {
          track("base64_encoded_secret");
          return `${lead}${REDACTED_SECRET}`;
        }
        return full;
      },
    );

    return out;
  });

  return {
    text: processedLines.join("\n"),
    count: total,
    byCategory,
    extractedUsernames: Array.from(extractedUsernames).filter(
      (u) => u && !isPlaceholder(u),
    ),
  };
}
