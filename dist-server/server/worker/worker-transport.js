/**
 * Gateway-side ScanTransport proxy that forwards probes to the isolated
 * discovery-worker container over nodeus_backend using NODEUS_WORKER_TOKEN.
 */
export class WorkerProxyScanTransport {
    kind = "unattached_live";
    attached = false;
    baseUrl;
    token;
    timeoutMs;
    constructor(options) {
        const parsed = new URL(options.baseUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            throw new Error("[worker-proxy] NODEUS_WORKER_URL must use http:// or https://");
        }
        this.baseUrl = options.baseUrl.replace(/\/+$/, "");
        this.token = options.token.trim();
        this.timeoutMs = options.timeoutMs ?? 10_000;
    }
    async postJson(path, payload) {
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
            const data = (await res.json());
            return { status: res.status, data };
        }
        finally {
            clearTimeout(timer);
        }
    }
    async probeSubnet(cidr) {
        try {
            const { data } = await this.postJson("/internal/scan-batch", {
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
        }
        catch (err) {
            return {
                hostsProbed: 0,
                aliveHosts: [],
                failed: true,
                diagnostic: "transport_not_configured",
                error: err instanceof Error
                    ? `Discovery worker unreachable: ${err.message}`
                    : "Discovery worker unreachable.",
            };
        }
    }
    async crawlNeighbors(seedIps, aliveIps) {
        try {
            const { data } = await this.postJson("/internal/scan-batch", {
                operation: "crawl_neighbors",
                seedIps,
                aliveIps,
            });
            return Array.isArray(data.neighbors) ? data.neighbors : [];
        }
        catch {
            return [];
        }
    }
    async verifySshReadOnly(input) {
        try {
            const { data } = await this.postJson("/internal/preflight", {
                hostIp: input.hostIp,
                knownHostname: input.knownHostname ?? null,
                vendorHint: input.vendorHint ?? "cisco_iosxe",
                actionId: "show_version",
            });
            if (data.result)
                return data.result;
            return {
                verified: false,
                error: "Discovery worker returned an empty preflight response.",
            };
        }
        catch (err) {
            return {
                verified: false,
                error: err instanceof Error
                    ? `Discovery worker unreachable: ${err.message}`
                    : "Discovery worker unreachable.",
            };
        }
    }
}
