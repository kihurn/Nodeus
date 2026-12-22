import net from "node:net";

export interface CidrValidationResult {
  ok: boolean;
  cidrs: string[];
  largeCidrs: string[];
  requiresLargeScopeConfirm: boolean;
  errors: string[];
}

export function ipv4ToUint32(ip: string): number | null {
  if (net.isIPv4(ip) === false) return null;
  const parts = ip.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

export function isRfc1918Ipv4(ipUint32: number): boolean {
  const first = (ipUint32 >>> 24) & 0xff;
  const second = (ipUint32 >>> 16) & 0xff;
  if (first === 10) return true; // 10.0.0.0/8
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12
  if (first === 192 && second === 168) return true; // 192.168.0.0/16
  return false;
}

export function isDisallowedSpecialIpv4(ipUint32: number): string | null {
  const first = (ipUint32 >>> 24) & 0xff;
  const second = (ipUint32 >>> 16) & 0xff;
  if (first === 127) return "loopback range (127.0.0.0/8)";
  if (first === 0) return "unspecified range (0.0.0.0/8)";
  if (first === 169 && second === 254) return "link-local / metadata range (169.254.0.0/16)";
  if (first >= 224 && first <= 239) return "multicast range (224.0.0.0/4)";
  if (first >= 240) return "reserved range (240.0.0.0/4)";
  return null;
}

export function parseIpv4Cidr(raw: string): {
  ok: true;
  cidr: string;
  networkUint32: number;
  broadcastUint32: number;
  prefix: number;
  hostCount: number;
} | {
  ok: false;
  error: string;
} {
  const trimmed = raw.trim();
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: `"${trimmed}" is not a valid IPv4 CIDR (expected e.g. 10.10.0.0/24).`,
    };
  }
  const ipStr = match[1];
  const prefix = Number.parseInt(match[2], 10);
  if (!Number.isInteger(prefix) || prefix < 8 || prefix > 32) {
    return {
      ok: false,
      error: `"${trimmed}" has an invalid prefix length (allowed /8 to /32).`,
    };
  }
  const ipInt = ipv4ToUint32(ipStr);
  if (ipInt === null) {
    return { ok: false, error: `"${trimmed}" contains an invalid IPv4 address.` };
  }

  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const networkUint32 = (ipInt & mask) >>> 0;
  const broadcastUint32 = (networkUint32 | (~mask >>> 0)) >>> 0;

  const special = isDisallowedSpecialIpv4(networkUint32) || isDisallowedSpecialIpv4(broadcastUint32);
  if (special) {
    return {
      ok: false,
      error: `"${trimmed}" is blocked: ${special} is not permitted for network discovery.`,
    };
  }

  if (!isRfc1918Ipv4(networkUint32) || !isRfc1918Ipv4(broadcastUint32)) {
    return {
      ok: false,
      error: `"${trimmed}" is blocked: only private RFC1918 subnets (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) are allowed.`,
    };
  }

  const hostCount = 2 ** (32 - prefix);
  return {
    ok: true,
    cidr: `${uint32ToIpv4(networkUint32)}/${prefix}`,
    networkUint32,
    broadcastUint32,
    prefix,
    hostCount,
  };
}

export function uint32ToIpv4(value: number): string {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join(".");
}

export function isIpInCidr(ip: string, cidr: string): boolean {
  const ipInt = ipv4ToUint32(ip);
  if (ipInt === null) return false;
  const parsed = parseIpv4Cidr(cidr);
  if (!parsed.ok) return false;
  return ipInt >= parsed.networkUint32 && ipInt <= parsed.broadcastUint32;
}

export function validateSeedIp(raw: string): { ok: true; ip: string } | { ok: false; error: string } {
  const ip = raw.trim();
  const ipInt = ipv4ToUint32(ip);
  if (ipInt === null) {
    return { ok: false, error: `"${ip}" is not a valid IPv4 address.` };
  }
  const special = isDisallowedSpecialIpv4(ipInt);
  if (special) {
    return { ok: false, error: `"${ip}" is blocked: ${special}.` };
  }
  if (!isRfc1918Ipv4(ipInt)) {
    return {
      ok: false,
      error: `"${ip}" is blocked: seed host IP must be a private RFC1918 address.`,
    };
  }
  return { ok: true, ip };
}

export function validateDeclaredCidrs(
  rawCidrs: string[],
  options?: { confirmLargeScope?: boolean; maxCidrs?: number },
): CidrValidationResult {
  const maxCidrs = options?.maxCidrs ?? 32;
  const confirmLargeScope = Boolean(options?.confirmLargeScope);
  const errors: string[] = [];
  const cidrs: string[] = [];
  const largeCidrs: string[] = [];
  const seen = new Set<string>();

  if (rawCidrs.length > maxCidrs) {
    errors.push(`Too many subnets declared (maximum ${maxCidrs}).`);
  }

  for (const entry of rawCidrs.slice(0, maxCidrs)) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const parsed = parseIpv4Cidr(trimmed);
    if (!parsed.ok) {
      errors.push(parsed.error);
      continue;
    }
    if (!seen.has(parsed.cidr)) {
      seen.add(parsed.cidr);
      cidrs.push(parsed.cidr);
      if (parsed.prefix < 20) {
        largeCidrs.push(parsed.cidr);
      }
    }
  }

  const requiresLargeScopeConfirm = largeCidrs.length > 0 && !confirmLargeScope;
  if (requiresLargeScopeConfirm) {
    errors.push(
      `Subnets broader than /20 (${largeCidrs.join(", ")}) require explicit large-scope confirmation.`,
    );
  }

  return {
    ok: errors.length === 0,
    cidrs,
    largeCidrs,
    requiresLargeScopeConfirm,
    errors,
  };
}
