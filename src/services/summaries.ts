import type {
  BuildingCode,
  BuildingHealthSummary,
  DeviceRole,
  DeviceStatus,
  FleetRoleSummary,
  FloorHealthSummary,
  SwitchDevice,
  TraceCheckStep,
  UnreachableTraceResult,
} from "../types/nodeus";
import { ROLE_PLURAL_LABELS } from "../utils/hostnameParser";

const ROLE_ORDER: DeviceRole[] = [
  "router",
  "firewall",
  "load_balancer",
  "core",
  "distribution",
  "access",
  "wlc",
  "ap",
];

const FLOOR_ORDER: Record<string, number> = {
  LG: 0,
  G: 1,
  "1": 2,
  "2": 3,
  "3": 4,
  "4": 5,
  "5": 6,
};

function worstStatus(statuses: DeviceStatus[]): DeviceStatus {
  if (statuses.includes("down")) return "down";
  if (statuses.includes("degraded")) return "degraded";
  return "up";
}

function effectiveToBuildingStatus(dev: SwitchDevice): DeviceStatus {
  if (dev.effectiveStatus === "maintenance") return "up";
  if (dev.effectiveStatus === "down" || dev.effectiveStatus === "unreachable") return "down";
  if (dev.effectiveStatus === "degraded") return "degraded";
  return "up";
}

export function buildBuildingSummaries(devices: SwitchDevice[]): BuildingHealthSummary[] {
  const byBuilding = new Map<BuildingCode, SwitchDevice[]>();
  for (const d of devices) {
    const list = byBuilding.get(d.location.buildingCode) ?? [];
    list.push(d);
    byBuilding.set(d.location.buildingCode, list);
  }

  const summaries: BuildingHealthSummary[] = [];
  for (const [code, list] of byBuilding) {
    const byFloor = new Map<string, SwitchDevice[]>();
    for (const d of list) {
      const fList = byFloor.get(d.location.floor) ?? [];
      fList.push(d);
      byFloor.set(d.location.floor, fList);
    }

    const floors: FloorHealthSummary[] = [...byFloor.entries()]
      .sort(([a], [b]) => (FLOOR_ORDER[a] ?? 99) - (FLOOR_ORDER[b] ?? 99))
      .map(([, fDevs]) => ({
        floor: fDevs[0].location.floor,
        deviceCount: fDevs.length,
        upCount: fDevs.filter((x) => x.effectiveStatus === "up").length,
        degradedCount: fDevs.filter((x) => x.effectiveStatus === "degraded").length,
        downCount: fDevs.filter((x) => x.effectiveStatus === "down").length,
        unreachableCount: fDevs.filter((x) => x.effectiveStatus === "unreachable").length,
        maintenanceCount: fDevs.filter((x) => x.effectiveStatus === "maintenance").length,
        status: worstStatus(fDevs.map(effectiveToBuildingStatus)),
      }));

    summaries.push({
      buildingCode: code,
      building: list[0].location.building,
      deviceCount: list.length,
      upCount: list.filter((x) => x.effectiveStatus === "up").length,
      degradedCount: list.filter((x) => x.effectiveStatus === "degraded").length,
      downCount: list.filter((x) => x.effectiveStatus === "down").length,
      unreachableCount: list.filter((x) => x.effectiveStatus === "unreachable").length,
      maintenanceCount: list.filter((x) => x.effectiveStatus === "maintenance").length,
      status: worstStatus(list.map(effectiveToBuildingStatus)),
      floors,
    });
  }

  const rank = { down: 0, degraded: 1, up: 2 };
  return summaries.sort(
    (a, b) => rank[a.status] - rank[b.status] || a.building.localeCompare(b.building),
  );
}

/** scale: how many of each role the full campus has, when more than the devices listed */
export function buildRoleSummaries(
  devices: SwitchDevice[],
  scale: Partial<Record<DeviceRole, number>> = {},
): FleetRoleSummary[] {
  return ROLE_ORDER.map((role) => {
    const group = devices.filter((d) => d.role === role);
    return {
      role,
      label: ROLE_PLURAL_LABELS[role],
      count: group.length,
      upCount: group.filter((x) => x.effectiveStatus === "up" || x.effectiveStatus === "maintenance").length,
      degradedCount: group.filter((x) => x.effectiveStatus === "degraded").length,
      downCount: group.filter((x) => x.effectiveStatus === "down" || x.effectiveStatus === "unreachable").length,
      scaleCount: Math.max(scale[role] ?? 0, group.length),
    };
  });
}

/** Why can this device not be reached? Works from the last ping and SSH results. */
export function buildTrace(effective: SwitchDevice[], deviceId: string): UnreachableTraceResult | null {
  const target = effective.find((d) => d.id === deviceId);
  if (!target) return null;

  const byId = new Map(effective.map((d) => [d.id, d]));
  const parent = target.uplinkParentId ? byId.get(target.uplinkParentId) : undefined;

  const steps: TraceCheckStep[] = [];

  if (target.effectiveStatus === "maintenance") {
    steps.push({
      stepNumber: 1,
      title: "Ping",
      status: "info",
      summary: `Maintenance active (${target.maintenance?.durationLabel ?? "active"})`,
      detail: `Alerts suppressed (${target.maintenance?.reason ?? "scheduled maintenance"}).`,
    });
  } else if (target.ping.status === "down" || target.effectiveStatus === "unreachable") {
    steps.push({
      stepNumber: 1,
      title: "Ping",
      status: "fail",
      summary: `100% loss (${target.stateType === "soft" ? `Soft ${target.retryCount ?? "2/3"}` : "Hard 3/3"})`,
      detail: `Last echo to ${target.ip} timed out at ${target.ping.lastPolledAt}.`,
    });
  } else if (target.ping.status === "degraded") {
    steps.push({
      stepNumber: 1,
      title: "Ping",
      status: "warn",
      summary: `${target.ping.latencyMs ?? "—"} ms · ${target.ping.packetLossPct}% loss`,
      detail: `Above baseline (<10 ms, 0% loss). State: ${target.stateType}${target.isFlapping ? ", Flapping" : ""}.`,
    });
  } else {
    steps.push({
      stepNumber: 1,
      title: "Ping",
      status: "pass",
      summary: `Reachable · ${target.ping.latencyMs ?? 0} ms (0% loss)`,
      detail: `Last ping to ${target.ip} was fine.`,
    });
  }

  if (!parent) {
    steps.push({
      stepNumber: 2,
      title: "Upstream Parent",
      status: target.effectiveStatus === "down" ? "fail" : "info",
      summary: `${target.hostname} is at the top of the tree`,
      detail: "No uplink is recorded for it.",
    });
  } else if (parent.effectiveStatus === "down" || parent.effectiveStatus === "unreachable") {
    steps.push({
      stepNumber: 2,
      title: "Upstream Parent",
      status: "fail",
      summary: `${parent.hostname} is ${parent.effectiveStatus === "unreachable" ? "Unreachable" : "Down"}`,
      detail: `Child alerts for ${target.hostname} suppressed as Unreachable (Parent Down).`,
    });
  } else if (parent.effectiveStatus === "degraded") {
    steps.push({
      stepNumber: 2,
      title: "Upstream Parent",
      status: "warn",
      summary: `${parent.hostname} degraded (${parent.ping.latencyMs ?? "—"} ms)`,
      detail: `Upstream parent shows ${parent.ping.packetLossPct}% packet loss.`,
    });
  } else {
    steps.push({
      stepNumber: 2,
      title: "Upstream Parent",
      status: "pass",
      summary: `${parent.hostname} is Up (${parent.ping.latencyMs ?? "—"} ms)`,
      detail: `The uplink device answers, so any fault is on the link or on ${target.hostname}.`,
    });
  }

  const parentPortMatch = parent?.ssh.interfaces.find(
    (iface) =>
      iface.description?.toLowerCase().includes(target.hostname.toLowerCase()) ||
      parent.ssh.lldpNeighbors.some(
        (n) =>
          n.localPort === iface.name &&
          n.neighborName.toLowerCase() === target.hostname.toLowerCase(),
      ),
  );
  const localUplink = target.ssh.interfaces[0];
  const highestErrorIface = [...target.ssh.interfaces].sort(
    (a, b) => b.crcErrors + b.inputErrors - (a.crcErrors + a.inputErrors),
  )[0];

  let upstreamPortLabel: string | undefined;
  if (parent && parentPortMatch) {
    upstreamPortLabel = parentPortMatch.name;
    const portBad =
      parentPortMatch.status !== "up" ||
      parentPortMatch.crcErrors > 0 ||
      parentPortMatch.inputErrors > 0;
    steps.push({
      stepNumber: 3,
      title: "LLDP Port & Counters",
      status: parentPortMatch.status !== "up" ? "fail" : portBad ? "warn" : "pass",
      summary: `${parent.hostname} ${parentPortMatch.name}: ${parentPortMatch.status.toUpperCase()} (${parentPortMatch.speed})`,
      detail: `CRC: ${parentPortMatch.crcErrors} · Input err: ${parentPortMatch.inputErrors}.`,
    });
  } else if (highestErrorIface && (highestErrorIface.crcErrors > 0 || highestErrorIface.status !== "up")) {
    upstreamPortLabel = highestErrorIface.name;
    steps.push({
      stepNumber: 3,
      title: "Local Interface Counters",
      status: highestErrorIface.status !== "up" ? "fail" : "warn",
      summary: `${highestErrorIface.name}: ${highestErrorIface.status.toUpperCase()} · ${highestErrorIface.crcErrors} CRC`,
      detail: `Input err: ${highestErrorIface.inputErrors} · CPU: ${target.ssh.cpuPct ?? "—"}%.`,
    });
  } else {
    upstreamPortLabel = localUplink?.name;
    steps.push({
      stepNumber: 3,
      title: "LLDP & SSH State",
      status: target.ssh.reachable ? "pass" : "warn",
      summary: localUplink
        ? `${localUplink.name}: ${localUplink.status.toUpperCase()} (${localUplink.speed})`
        : "Cached snapshot",
      detail: `${target.ssh.lldpNeighbors.length} neighbors seen${target.ssh.configSummary ? ` · ${target.ssh.configSummary}` : ""}.`,
    });
  }

  let verdict: string;
  if (target.effectiveStatus === "unreachable" && target.unreachableParentHostname) {
    verdict = `Restore upstream parent ${target.unreachableParentHostname} first; alerts on ${target.hostname} stay suppressed.`;
  } else if (target.effectiveStatus === "down" && parent && parentPortMatch && parentPortMatch.status !== "up") {
    verdict = `Likely fiber/SFP fault or power loss between ${parent.hostname} ${parentPortMatch.name} and ${target.hostname}.`;
  } else if (target.effectiveStatus === "down" && !parent) {
    verdict = `${target.hostname} is at the top of the tree and does not answer. Check its power and management link.`;
  } else if (highestErrorIface && highestErrorIface.crcErrors >= 1000) {
    verdict = `Optical degradation on ${target.hostname} ${highestErrorIface.name} (${highestErrorIface.crcErrors.toLocaleString()} CRC). Inspect LC patch.`;
  } else if (highestErrorIface && highestErrorIface.crcErrors > 0) {
    verdict = `Duplex mismatch or loop-guard event on ${highestErrorIface.name} (${highestErrorIface.crcErrors} CRC, CPU ${target.ssh.cpuPct ?? "—"}%).`;
  } else if (target.effectiveStatus === "maintenance") {
    verdict = `Device is in scheduled maintenance (${target.maintenance?.durationLabel}).`;
  } else if (target.effectiveStatus === "down") {
    verdict = `${target.hostname} is down but ${parent?.hostname ?? "its uplink"} answers. Check power and the uplink cable.`;
  } else if (target.effectiveStatus === "degraded") {
    verdict = `${target.hostname} answers slowly. Check the uplink for errors or overload.`;
  } else {
    verdict = `${target.hostname} and its path to ${parent?.hostname ?? "WAN"} are healthy.`;
  }

  return {
    deviceId: target.id,
    hostname: target.hostname,
    ip: target.ip,
    effectiveStatus: target.effectiveStatus,
    tracedAt: new Date().toISOString(),
    steps,
    verdict,
    upstreamParentHostname: parent?.hostname,
    upstreamPort: upstreamPortLabel,
  };
}
