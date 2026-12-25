import { spawn } from "node:child_process";
import { parseIpv4Cidr, uint32ToIpv4 } from "../discovery/cidr-guard.js";
import type {
  TransportNeighborRecord,
  TransportSshVerifyResult,
} from "../discovery/scan-engine.js";
import type { SwitchVendor } from "../ssh-guard.js";
import { plain } from "../uplinks.js";
import { readFacts, type DeviceFacts } from "./drivers.js";
import { connectSsh, SshAuthError, SshHostKeyError, type SshLogin } from "./ssh.js";

export type Fingerprints = Record<string, string>;

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** One echo request. Returns the round trip in ms, or null when nothing answered. */
export function pingOnce(ip: string): Promise<number | null> {
  // Only IP characters: an address starting with "-" would otherwise be read as a ping option
  if (!/^[0-9a-fA-F:.]+$/.test(ip)) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const child = spawn("ping", ["-n", "-c", "1", "-W", "1", ip], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", () => reject(new Error("The collector has no ping program.")));
    child.on("close", (code) => {
      const ms = /time=([\d.]+)/.exec(out)?.[1];
      if (ms) resolve(Number(ms));
      else if (code === 1 || /unreachable/i.test(out + err)) resolve(null);
      else reject(new Error(`ping failed: ${err.trim().slice(0, 120) || `exit ${code}`}`));
    });
  });
}

export class LiveTransport {
  readonly kind = "real_ssh" as const;
  readonly attached = true;

  ping(ips: string[]): Promise<Array<{ ip: string; ms: number | null }>> {
    return mapLimit(ips, 64, async (ip) => ({ ip, ms: await pingOnce(ip) }));
  }

  async probeSubnet(cidr: string) {
    const parsed = parseIpv4Cidr(cidr);
    if (!parsed.ok) throw new Error(parsed.error);
    const ips: string[] = [];
    for (let n = parsed.networkUint32 + 1; n < parsed.broadcastUint32; n++) ips.push(uint32ToIpv4(n));
    if (ips.length === 0) ips.push(uint32ToIpv4(parsed.networkUint32));
    const alive = (await this.ping(ips)).filter((r) => r.ms !== null);
    return {
      hostsProbed: ips.length,
      aliveHosts: alive.map((r) => ({ ip: r.ip, reachable: true })),
    };
  }

  async facts(
    hostIp: string,
    login: SshLogin,
    expectedFingerprint?: string | null,
    vendor?: SwitchVendor,
  ): Promise<{ facts: DeviceFacts; fingerprint: string }> {
    const ssh = await connectSsh({ hostIp, login, expectedFingerprint });
    try {
      return { facts: await readFacts(ssh, vendor), fingerprint: ssh.fingerprint };
    } finally {
      ssh.close();
    }
  }

  /** Logs in to every address that answers and works out who hangs off whom, starting at the seeds. */
  async crawlNeighbors(
    seedIps: string[],
    aliveIps: string[],
    login: SshLogin,
    fingerprints: Fingerprints = {},
  ): Promise<TransportNeighborRecord[]> {
    const found = new Map<string, DeviceFacts>();
    await mapLimit(aliveIps, 8, async (ip) => {
      try {
        found.set(ip, (await this.facts(ip, login, fingerprints[ip])).facts);
      } catch {
        // PCs, printers and refused logins: not a switch we can read
      }
    });
    return buildTree(seedIps, found);
  }

  async verifySshReadOnly(
    input: { hostIp: string; vendorHint?: SwitchVendor },
    login: SshLogin,
    expectedFingerprint?: string | null,
  ): Promise<TransportSshVerifyResult> {
    try {
      const { facts, fingerprint } = await this.facts(input.hostIp, login, expectedFingerprint);
      return {
        verified: true,
        hostname: facts.hostname,
        chassisSerial: facts.serial,
        vendor: facts.vendor,
        model: facts.model,
        osVersion: facts.osVersion,
        hostKeyType: "ssh",
        hostKeyFingerprintSha256: fingerprint,
      };
    } catch (err) {
      return {
        verified: false,
        authRejected: err instanceof SshAuthError,
        hostKeyChanged: err instanceof SshHostKeyError,
        hostKeyFingerprintSha256: err instanceof SshHostKeyError ? err.fingerprint : undefined,
        error: err instanceof Error ? err.message : "SSH failed.",
      };
    }
  }
}

export function buildTree(
  seedIps: string[],
  found: Map<string, DeviceFacts>,
): TransportNeighborRecord[] {
  const ipByName = new Map([...found].map(([ip, f]) => [plain(f.hostname), ip]));
  const records = new Map<string, TransportNeighborRecord>();
  const add = (ip: string, parentIp: string | null, localPort = "", parentPort = "") => {
    const f = found.get(ip)!;
    records.set(ip, {
      hostname: f.hostname,
      mgmtIp: ip,
      parentRef: parentIp ? found.get(parentIp)!.hostname : null,
      localPort,
      parentPort,
    });
  };
  const queue: string[] = [];
  // Seeds first, then anything LLDP did not connect to them
  for (const start of [...seedIps.filter((ip) => found.has(ip)), ...found.keys()]) {
    if (records.has(start)) continue;
    add(start, null);
    queue.push(start);
    while (queue.length) {
      const parentIp = queue.shift()!;
      for (const n of found.get(parentIp)!.neighbors) {
        const ip = ipByName.get(plain(n.name)) ?? (n.ip && found.has(n.ip) ? n.ip : null);
        if (!ip || records.has(ip)) continue;
        add(ip, parentIp, n.remotePort, n.localPort);
        queue.push(ip);
      }
    }
  }
  return [...records.values()];
}
