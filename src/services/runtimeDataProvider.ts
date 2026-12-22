import type {
  AiGatewayConfig,
  SearchHit,
  SwitchConfigSnapshot,
  DriftFinding,
  UnreachableTraceResult,
} from "../types/nodeus";
import type { ScaleMembersQuery, ScaleMembersResult } from "./dataTypes";
import {
  emptyLiveConfigSnapshots,
  emptyLiveDriftFindings,
  emptyLiveScaleMembers,
  emptyLiveSearch,
  emptyLiveTrace,
  getEmptyAiGatewayConfig,
} from "./liveDataAdapter";

type DemoService = typeof import("./dataService").dataService;

let loadedDemoService: DemoService | null = null;
let sandboxActive = false;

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
  return emptyLiveSearch(query);
}

export async function runRuntimeTrace(deviceId: string): Promise<UnreachableTraceResult> {
  if (sandboxActive && loadedDemoService) {
    const res = await loadedDemoService.traceDeviceReachability(deviceId);
    if (res) return res;
  }
  return emptyLiveTrace(deviceId);
}

export function getRuntimeScaleClusterMembers(query: ScaleMembersQuery): ScaleMembersResult {
  if (sandboxActive && loadedDemoService) {
    return loadedDemoService.getScaleClusterMembers(query);
  }
  return emptyLiveScaleMembers(query);
}
