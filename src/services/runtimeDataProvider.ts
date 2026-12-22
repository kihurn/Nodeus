import type {
  AiGatewayConfig,
  SearchHit,
  SwitchConfigSnapshot,
  SwitchDevice,
  DriftFinding,
  UnreachableTraceResult,
} from "../types/nodeus";
import { floorLabel } from "../utils/hostnameParser";
import { buildTrace } from "./summaries";
import type { ScaleMembersQuery, ScaleMembersResult } from "./dataTypes";
import {
  emptyLiveConfigSnapshots,
  emptyLiveDriftFindings,
  emptyLiveScaleMembers,
  getEmptyAiGatewayConfig,
} from "./liveDataAdapter";

type DemoService = typeof import("./dataService").dataService;

let loadedDemoService: DemoService | null = null;
let sandboxActive = false;
let liveDevices: SwitchDevice[] = [];

/** Search and trace work on the devices last loaded from the server. */
export function setLiveDevices(devices: SwitchDevice[]): void {
  liveDevices = devices;
}

export function setSandboxModeActive(active: boolean): void {
  sandboxActive = active;
}

export function isSandboxModeActive(): boolean {
  return sandboxActive;
}

/**
 * Dynamically imports the demo/sandbox fixture adapter only when the user
 * explicitly opens Sample Sandbox or runs in NODEUS_DATA_MODE=demo.
 */
export async function loadDemoDataService(): Promise<DemoService> {
  if (loadedDemoService) return loadedDemoService;
  const mod = await import("./demoDataAdapter");
  loadedDemoService = mod.demoDataService;
  return loadedDemoService;
}

export function getRuntimeAiGateway(): AiGatewayConfig {
  if (sandboxActive && loadedDemoService) {
    return loadedDemoService.getAiGateway();
  }
  return getEmptyAiGatewayConfig();
}

export async function getRuntimeConfigSnapshots(): Promise<SwitchConfigSnapshot[]> {
  if (sandboxActive && loadedDemoService) {
    return loadedDemoService.getConfigSnapshots();
  }
  return emptyLiveConfigSnapshots();
}

export async function getRuntimeDriftFindings(): Promise<DriftFinding[]> {
  if (sandboxActive && loadedDemoService) {
    return loadedDemoService.getDriftFindings();
  }
  return emptyLiveDriftFindings();
}

export async function runRuntimeSearch(query: string): Promise<SearchHit[]> {
  if (sandboxActive && loadedDemoService) {
    return loadedDemoService.search(query);
  }
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return liveDevices
    .filter((d) => `${d.hostname} ${d.ip} ${d.vendor} ${d.model} ${d.location.building}`.toLowerCase().includes(q))
    .slice(0, 8)
    .map((d) => ({
      kind: "device",
      id: d.id,
      label: d.hostname,
      sublabel: `${d.ip} · ${d.location.building} · ${floorLabel(d.location.floor)}`,
      status: d.effectiveStatus,
      targetTab: "devices",
    }));
}

export async function runRuntimeTrace(deviceId: string): Promise<UnreachableTraceResult | null> {
  if (sandboxActive && loadedDemoService) return loadedDemoService.traceDeviceReachability(deviceId);
  return buildTrace(liveDevices, deviceId);
}

export function getRuntimeScaleClusterMembers(query: ScaleMembersQuery): ScaleMembersResult {
  if (sandboxActive && loadedDemoService) {
    return loadedDemoService.getScaleClusterMembers(query);
  }
  return emptyLiveScaleMembers(query);
}
