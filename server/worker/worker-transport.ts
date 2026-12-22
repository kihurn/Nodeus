import type {
  ScanTransport,
  TransportHostProbe,
  TransportNeighborRecord,
  TransportSshVerifyResult,
  ZeroResultDiagnosticCode,
} from "../discovery/scan-engine.js";
import type { SwitchVendor } from "../ssh-guard.js";

/**
 * Gateway-side ScanTransport proxy that forwards probes to the isolated
 * discovery-worker container over nodeus_backend using NODEUS_WORKER_TOKEN.
 */
export class WorkerProxyScanTransport implements ScanTransport {
  readonly kind = "unattached_live" as const;
  readonly attached = false;

  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;

  constructor(options: { baseUrl: string; token: string; timeoutMs?: number }) {
    const parsed = new URL(options.baseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("[worker-proxy] NODEUS_WORKER_URL must use http:// or https://");
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token.trim();
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  private async postJson<T>(path: string, payload: Record<string, unknown>): Promise<{
    status: number;
    data: T;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.token}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data = (await res.json()) as T;
      return { status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  async probeSubnet(cidr: string): Promise<{
    hostsProbed: number;
    aliveHosts: TransportHostProbe[];
    failed?: boolean;
    diagnostic?: Exclude<ZeroResultDiagnosticCode, "none">;
    error?: string;
  }> {
    try {
      const { data } = await this.postJson<{
        results?: Array<{
          cidr: string;
          hostsProbed: number;
          aliveHosts: TransportHostProbe[];
          failed?: boolean;
          diagnostic?: Exclude<ZeroResultDiagnosticCode, "none">;
          error?: string;
        }>;
      }>("/internal/scan-batch", {
        operation: "probe_subnet",
        cidr,
        confirmLargeScope: true,
      });
      const first = data.results?.[0];
      if (!first) {
        return {
          hostsProbed: 0,
          aliveHosts: [],
          failed: true,
          diagnostic: "transport_not_configured",
          error: "Discovery worker returned no probe results.",
        };
      }
      return {
        hostsProbed: first.hostsProbed,
        aliveHosts: first.aliveHosts,
        failed: first.failed,
        diagnostic: first.diagnostic,
        error: first.error,
      };
    } catch (err) {
      return {
        hostsProbed: 0,
        aliveHosts: [],
        failed: true,
        diagnostic: "transport_not_configured",
        error:
          err instanceof Error
            ? `Discovery worker unreachable: ${err.message}`
            : "Discovery worker unreachable.",
      };
    }
  }

  async crawlNeighbors(seedIps: string[], aliveIps: string[]): Promise<TransportNeighborRecord[]> {
    try {
      const { data } = await this.postJson<{ neighbors?: TransportNeighborRecord[] }>(
        "/internal/scan-batch",
        {
          operation: "crawl_neighbors",
          seedIps,
          aliveIps,
        },
      );
      return Array.isArray(data.neighbors) ? data.neighbors : [];
    } catch {
      return [];
    }
  }

  async verifySshReadOnly(input: {
    hostIp: string;
    knownHostname?: string | null;
    vendorHint?: SwitchVendor;
  }): Promise<TransportSshVerifyResult> {
    try {
      const { data } = await this.postJson<{ result?: TransportSshVerifyResult }>(
        "/internal/preflight",
        {
          hostIp: input.hostIp,
          knownHostname: input.knownHostname ?? null,
          vendorHint: input.vendorHint ?? "cisco_iosxe",
          actionId: "show_version",
        },
      );
      if (data.result) return data.result;
      return {
        verified: false,
        error: "Discovery worker returned an empty preflight response.",
      };
    } catch (err) {
      return {
        verified: false,
        error:
          err instanceof Error
            ? `Discovery worker unreachable: ${err.message}`
            : "Discovery worker unreachable.",
      };
    }
  }
}
