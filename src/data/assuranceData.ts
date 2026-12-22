// Invented config history and drift findings for the sample sandbox.
import type { ConfigDiffLine, DriftFinding, SwitchConfigSnapshot, SwitchDevice } from "../types/nodeus";

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

export function buildMockConfigSnapshots(devices: SwitchDevice[]): SwitchConfigSnapshot[] {
  return devices
    .filter((d) => d.role !== "ap")
    .map((d, index) => {
      const head = [`sysname ${d.hostname}`, "vlan batch 10 20", "interface GE1/0/1"];
      const changed = index % 4 === 0;
      const before = " port default vlan 10";
      const after = changed ? " port default vlan 20" : before;
      const previousSnapshot = [...head, before, " lldp enable"];
      const currentSnapshot = [...head, after, " lldp enable"];
      const same = (text: string, n: number): ConfigDiffLine => ({
        kind: "context",
        lineNumberPrev: n,
        lineNumberCurr: n,
        text,
      });
      const diffLines: ConfigDiffLine[] = changed
        ? [
            ...head.map((t, i) => same(t, i + 1)),
            { kind: "removed", lineNumberPrev: 4, text: before },
            { kind: "added", lineNumberCurr: 4, text: after },
            same(" lldp enable", 5),
          ]
        : currentSnapshot.map((t, i) => same(t, i + 1));
      return {
        deviceId: d.id,
        hostname: d.hostname,
        ip: d.ip,
        building: d.location.building,
        floor: d.location.floor,
        vendor: d.vendor,
        osVersion: d.osVersion,
        collectedAt: hoursAgo(2),
        lastChangedAt: hoursAgo(changed ? 9 : 400),
        changedLinesCount: changed ? 2 : 0,
        sha256Short: (0xa1b2c3 + index * 7919).toString(16),
        baselineTag: "baseline-1",
        previousSnapshot,
        currentSnapshot,
        diffLines,
        proposedChange: changed
          ? {
              summary: "Put GE1/0/1 back in VLAN 10",
              cliPreview: ["interface GE1/0/1", before],
              rollbackPreview: ["interface GE1/0/1", after],
            }
          : undefined,
      };
    });
}

export const MOCK_DRIFT_FINDINGS: DriftFinding[] = [
  {
    id: "drift-1",
    deviceId: "sb-level_2-idf_02",
    hostname: "sb-level_2-idf_02",
    ip: "10.10.2.22",
    building: "South Building",
    floor: "2",
    category: "duplex_policy",
    severity: "warning",
    title: "Uplink is not set to full duplex",
    expectedBaseline: "duplex full",
    observedSsh: "duplex auto",
    detectedAt: hoursAgo(3),
    sourceCommand: "show interface status",
    proposedFixCli: ["interface ethernet1/1/49", " duplex full"],
  },
  {
    id: "drift-2",
    deviceId: "nb-level_1-idf_01",
    hostname: "nb-level_1-idf_01",
    ip: "10.10.1.11",
    building: "North Building",
    floor: "1",
    category: "vlan_mismatch",
    severity: "info",
    title: "GE1/0/1 is in VLAN 20, documented as VLAN 10",
    expectedBaseline: "VLAN 10",
    observedSsh: "VLAN 20",
    detectedAt: hoursAgo(9),
    sourceCommand: "display vlan summary",
    proposedFixCli: ["interface GE1/0/1", " port default vlan 10"],
  },
];
