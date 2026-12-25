import type {
  ScanTransport,
  TransportHostProbe,
  TransportNeighborRecord,
  TransportSshVerifyResult,
  ZeroResultDiagnosticCode,
} from "../discovery/scan-engine.js";
import type { SwitchVendor } from "../ssh-guard.js";
import type { DeviceFacts } from "./drivers.js";
import type { SshLogin } from "./ssh.js";

interface SubnetResult {
  hostsProbed: number;
  aliveHosts: TransportHostProbe[];
  failed?: boolean;
  diagnostic?: Exclude<ZeroResultDiagnosticCode, "none">;
  error?: string;
}

export interface WorkerClientOptions {
  baseUrl: string;
  token: string;
  /** The saved read-only login, looked up for each request. */
  getLogin: () => SshLogin | null;
  /** Pinned SSH identity of a switch, if it has been seen before. */
  getFingerprint: (ip: string) => string | null;
  /** A switch showed another key than the pinned one. The login was not sent to it. */
  onKeyChanged?: (ip: string, fingerprint: string) => void;
}

/** No answer at all: unlike an error reply, this does not say whether the work was done. */
export class NoAnswerError extends Error {}

/** The gateway's side of the collector: every ping and SSH session runs in the worker container. */
export class WorkerClient implements ScanTransport {
  readonly kind = "real_ssh" as const;
  readonly attached = true;
  private readonly options: WorkerClientOptions;

  constructor(options: WorkerClientOptions) {
    const { protocol } = new URL(options.baseUrl);
    if (protocol !== "http:" && protocol !== "https:") {
      throw new Error("NODEUS_WORKER_URL must use http:// or https://");
    }
    this.options = options;
  }

  async post<T>(path: string, payload: Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.options.baseUrl.replace(/\/+$/, "")}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.options.token}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new NoAnswerError("The collector container does not answer.");
    }
    const data = (await res.json().catch(() => ({}))) as T & { message?: string; newFingerprint?: string };
    if (!res.ok && data.newFingerprint) this.options.onKeyChanged?.(String(payload.hostIp), data.newFingerprint);
    if (!res.ok) throw new Error(data.message ?? `Collector error (HTTP ${res.status}).`);
    return data;
  }

  async ping(ips: string[]): Promise<Array<{ ip: string; ms: number | null }>> {
    const data = await this.post<{ results: Array<{ ip: string; ms: number | null }> }>(
      "/internal/ping",
      { ips },
    );
    return data.results;
  }

  facts(hostIp: string, vendor?: string): Promise<{ facts: DeviceFacts; fingerprint: string }> {
    return this.post("/internal/facts", {
      hostIp,
      vendor,
      login: this.options.getLogin(),
      fingerprint: this.options.getFingerprint(hostIp),
    });
  }

  /** The switch's config right now, read with the read-only login. */
  async config(hostIp: string, vendor: string): Promise<string[]> {
    const data = await this.post<{ config: string[] }>(
      "/internal/config",
      { hostIp, vendor, login: this.options.getLogin(), fingerprint: this.options.getFingerprint(hostIp) },
      90_000,
    );
    return data.config;
  }

  async probeSubnet(cidr: string): Promise<SubnetResult> {
    try {
      const data = await this.post<{ results: SubnetResult[] }>(
        "/internal/scan-batch",
        { operation: "probe_subnet", cidr, confirmLargeScope: true },
        15 * 60_000,
      );
      return data.results[0];
    } catch (err) {
      return {
        hostsProbed: 0,
        aliveHosts: [],
        failed: true,
        diagnostic: "transport_not_configured",
        error: err instanceof Error ? err.message : "Collector error.",
      };
    }
  }

  async crawlNeighbors(seedIps: string[], aliveIps: string[]): Promise<TransportNeighborRecord[]> {
    const fingerprints = Object.fromEntries(
      aliveIps.map((ip) => [ip, this.options.getFingerprint(ip)]).filter(([, fp]) => fp),
    );
    const data = await this.post<{ neighbors: TransportNeighborRecord[] }>(
      "/internal/scan-batch",
      {
        operation: "crawl_neighbors",
        seedIps,
        aliveIps,
        login: this.options.getLogin(),
        fingerprints,
      },
      15 * 60_000,
    );
    return data.neighbors;
  }

  async verifySshReadOnly(input: {
    hostIp: string;
    vendorHint?: SwitchVendor;
  }): Promise<TransportSshVerifyResult> {
    try {
      const data = await this.post<{ result: TransportSshVerifyResult }>("/internal/preflight", {
        hostIp: input.hostIp,
        vendorHint: input.vendorHint,
        login: this.options.getLogin(),
        fingerprint: this.options.getFingerprint(input.hostIp),
      });
      return data.result;
    } catch (err) {
      return { verified: false, error: err instanceof Error ? err.message : "Collector error." };
    }
  }
}
