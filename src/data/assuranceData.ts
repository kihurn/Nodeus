import type {
  DriftFinding,
  SwitchConfigSnapshot,
  SwitchDevice,
} from "../types/nodeus";

const NOW_MS = Date.now();
function hoursAgo(h: number, m = 0): string {
  return new Date(NOW_MS - (h * 3600 + m * 60) * 1000).toISOString();
}
function minsAgo(m: number): string {
  return new Date(NOW_MS - m * 60 * 1000).toISOString();
}

export function buildMockConfigSnapshots(devices: SwitchDevice[]): SwitchConfigSnapshot[] {
  const customByDevice: Record<
    string,
    Pick<
      SwitchConfigSnapshot,
      | "lastChangedAt"
      | "changedLinesCount"
      | "sha256Short"
      | "baselineTag"
      | "previousSnapshot"
      | "currentSnapshot"
      | "diffLines"
      | "proposedChange"
    >
  > = {
    "sw-nb-1-01": {
      lastChangedAt: hoursAgo(3, 15),
      changedLinesCount: 4,
      sha256Short: "8c41d9a2",
      baselineTag: "sunway-access-iosxe-17.9",
      previousSnapshot: [
        "hostname nb-1-acc-01",
        "!",
        "interface Te1/1/1",
        " description Uplink nb-g-dist-01",
        " switchport mode trunk",
        "!",
        "interface Gi1/0/1",
        " description Lecture Hall 1A AP-01",
        " switchport access vlan 20",
        "!",
        "interface Gi1/0/24",
        " description Unused Port",
        " switchport access vlan 999",
        " shutdown",
      ],
      currentSnapshot: [
        "hostname nb-1-acc-01",
        "!",
        "interface Te1/1/1",
        " description Uplink nb-g-dist-01 (10G-LR)",
        " switchport mode trunk",
        "!",
        "interface Gi1/0/1",
        " description Lecture Hall 1A AP-01",
        " switchport access vlan 20",
        "!",
        "interface Gi1/0/24",
        " description Spare Patch Port",
        " switchport access vlan 999",
        " shutdown",
      ],
      diffLines: [
        { kind: "context", lineNumberPrev: 3, lineNumberCurr: 3, text: "interface Te1/1/1" },
        { kind: "removed", lineNumberPrev: 4, text: " description Uplink nb-g-dist-01" },
        { kind: "added", lineNumberCurr: 4, text: " description Uplink nb-g-dist-01 (10G-LR)" },
        { kind: "context", lineNumberPrev: 5, lineNumberCurr: 5, text: " switchport mode trunk" },
        { kind: "context", lineNumberPrev: 11, lineNumberCurr: 11, text: "interface Gi1/0/24" },
        { kind: "removed", lineNumberPrev: 12, text: " description Unused Port" },
        { kind: "added", lineNumberCurr: 12, text: " description Spare Patch Port" },
        { kind: "context", lineNumberPrev: 13, lineNumberCurr: 13, text: " switchport access vlan 999" },
      ],
      proposedChange: {
        summary: "Standardize trunk allowed VLAN list on Te1/1/1 and prune unused VLAN 999",
        cliPreview: [
          "interface Te1/1/1",
          " switchport trunk allowed vlan 10,20,99",
          " description Uplink nb-g-dist-01 (10G-LR)",
        ],
        rollbackPreview: [
          "interface Te1/1/1",
          " no switchport trunk allowed vlan",
        ],
      },
    },
    "sw-eb-lg-02": {
      lastChangedAt: minsAgo(28),
      changedLinesCount: 6,
      sha256Short: "e72b09c4",
      baselineTag: "sunway-aruba-aoscx-10.13",
      previousSnapshot: [
        "hostname eb-lg-acc-02",
        "vlan 10,70,99",
        "!",
        "interface 1/1/8",
        " description AV Control Rack LG",
        " no shutdown",
        " vlan access 70",
        " speed auto",
        "!",
        "interface 1/1/9",
        " description AV Stage Feed",
        " vlan access 70",
        " loop-protect",
      ],
      currentSnapshot: [
        "hostname eb-lg-acc-02",
        "vlan 10,70,99",
        "!",
        "interface 1/1/8",
        " description AV Control Rack LG",
        " no shutdown",
        " vlan access 10",
        " speed 100-half",
        "!",
        "interface 1/1/9",
        " description Loop-guard tripped port",
        " vlan access 70",
        " loop-protect",
      ],
      diffLines: [
        { kind: "context", lineNumberPrev: 4, lineNumberCurr: 4, text: "interface 1/1/8" },
        { kind: "context", lineNumberPrev: 5, lineNumberCurr: 5, text: " description AV Control Rack LG" },
        { kind: "removed", lineNumberPrev: 7, text: " vlan access 70" },
        { kind: "removed", lineNumberPrev: 8, text: " speed auto" },
        { kind: "added", lineNumberCurr: 7, text: " vlan access 10" },
        { kind: "added", lineNumberCurr: 8, text: " speed 100-half" },
        { kind: "context", lineNumberPrev: 10, lineNumberCurr: 10, text: "interface 1/1/9" },
        { kind: "removed", lineNumberPrev: 11, text: " description AV Stage Feed" },
        { kind: "added", lineNumberCurr: 11, text: " description Loop-guard tripped port" },
      ],
      proposedChange: {
        summary: "Restore AV Control Rack LG port 1/1/8 to VLAN 70 and auto-negotiation",
        cliPreview: [
          "interface 1/1/8",
          " vlan access 70",
          " no speed 100-half",
          " speed auto",
        ],
        rollbackPreview: [
          "interface 1/1/8",
          " vlan access 10",
          " speed 100-half",
        ],
      },
    },
    "sw-sb-2-01": {
      lastChangedAt: hoursAgo(2, 5),
      changedLinesCount: 2,
      sha256Short: "3a91f410",
      baselineTag: "sunway-aruba-dist-10.13",
      previousSnapshot: [
        "hostname sb-l2-dist-01",
        "vlan 10,20,40",
        "interface 1/1/1",
        " description Uplink sb-g-core-01",
        " no shutdown",
        " vlan trunk allowed 10,20,40",
      ],
      currentSnapshot: [
        "hostname sb-l2-dist-01",
        "vlan 10,20,40",
        "interface 1/1/1",
        " description Uplink sb-g-core-01",
        " no shutdown",
        " flow-control rxtx",
        " vlan trunk allowed 10,20,40",
      ],
      diffLines: [
        { kind: "context", lineNumberPrev: 3, lineNumberCurr: 3, text: "interface 1/1/1" },
        { kind: "context", lineNumberPrev: 4, lineNumberCurr: 4, text: " description Uplink sb-g-core-01" },
        { kind: "added", lineNumberCurr: 6, text: " flow-control rxtx" },
        { kind: "context", lineNumberPrev: 6, lineNumberCurr: 7, text: " vlan trunk allowed 10,20,40" },
      ],
      proposedChange: {
        summary: "Disable pause frames on degraded 10G-LR uplink 1/1/1 after optical inspection",
        cliPreview: [
          "interface 1/1/1",
          " no flow-control rxtx",
        ],
        rollbackPreview: [
          "interface 1/1/1",
          " flow-control rxtx",
        ],
      },
    },
    "sw-nb-lg-01": {
      lastChangedAt: hoursAgo(14, 0),
      changedLinesCount: 0,
      sha256Short: "1108ab4f",
      baselineTag: "sunway-huawei-core-8.210",
      previousSnapshot: [
        "sysname nb-lg-core-01",
        "stp mode mstp",
        "stp root primary",
        "interface 10GE1/0/1",
        " description Uplink to sb-g-core-01",
        " port link-type trunk",
        "interface 10GE1/0/2",
        " description Downlink nb-g-dist-01",
      ],
      currentSnapshot: [
        "sysname nb-lg-core-01",
        "stp mode mstp",
        "stp root primary",
        "interface 10GE1/0/1",
        " description Uplink to sb-g-core-01",
        " port link-type trunk",
        "interface 10GE1/0/2",
        " description Downlink nb-g-dist-01",
      ],
      diffLines: [
        { kind: "context", lineNumberPrev: 1, lineNumberCurr: 1, text: "sysname nb-lg-core-01" },
        { kind: "context", lineNumberPrev: 2, lineNumberCurr: 2, text: "stp mode mstp" },
        { kind: "context", lineNumberPrev: 3, lineNumberCurr: 3, text: "stp root primary" },
        { kind: "context", lineNumberPrev: 4, lineNumberCurr: 4, text: "interface 10GE1/0/1" },
      ],
      proposedChange: {
        summary: "Tag management loopback description with rack ID NB-LGMDF-01",
        cliPreview: [
          "interface LoopBack0",
          " description NOC-MGMT-CORE-01 (NB-LGMDF-01)",
        ],
        rollbackPreview: [
          "interface LoopBack0",
          " description NOC-MGMT-CORE-01",
        ],
      },
    },
  };

  return devices.map((d, idx) => {
    const custom = customByDevice[d.id];
    if (custom) {
      return {
        deviceId: d.id,
        hostname: d.hostname,
        ip: d.ip,
        building: d.location.building,
        floor: d.location.floor,
        vendor: d.vendor,
        osVersion: d.osVersion,
        collectedAt: d.ssh.lastInventoryPollAt,
        ...custom,
      };
    }

    const baseLines = [
      `! Read-only SSH snapshot for ${d.hostname} (${d.ip})`,
      `! ${d.vendor} ${d.model} · ${d.osVersion}`,
      `! ${d.ssh.configSummary}`,
      ...d.ssh.interfaces.flatMap((i) => [
        `interface ${i.name}`,
        ` description ${i.description || "Campus Link"}`,
        ` speed ${i.speed}`,
      ]),
    ];

    return {
      deviceId: d.id,
      hostname: d.hostname,
      ip: d.ip,
      building: d.location.building,
      floor: d.location.floor,
      vendor: d.vendor,
      osVersion: d.osVersion,
      collectedAt: d.ssh.lastInventoryPollAt,
      lastChangedAt: hoursAgo(18 + idx * 3, 15),
      changedLinesCount: 0,
      sha256Short: `${(0x4a10 + idx * 137).toString(16)}f2c9`,
      baselineTag: `sunway-${d.vendor.toLowerCase()}-${d.role}`,
      previousSnapshot: baseLines,
      currentSnapshot: baseLines,
      diffLines: baseLines.slice(0, 6).map((text, lineIdx) => ({
        kind: "context" as const,
        lineNumberPrev: lineIdx + 1,
        lineNumberCurr: lineIdx + 1,
        text,
      })),
      proposedChange: {
        summary: `Verify NTP & read-only SSH banner standardization on ${d.hostname}`,
        cliPreview: [
          `ntp server 10.10.99.10 prefer`,
          `logging buffered 65536 informational`,
        ],
        rollbackPreview: [
          `no ntp server 10.10.99.10`,
        ],
      },
    };
  });
}

export const MOCK_DRIFT_FINDINGS: DriftFinding[] = [
  {
    id: "drift-001",
    deviceId: "sw-eb-lg-02",
    hostname: "eb-lg-acc-02",
    ip: "10.10.4.10",
    building: "East Building",
    floor: "LG",
    category: "vlan_mismatch",
    severity: "critical",
    title: "Untagged VLAN & Speed Mismatch on AV Port 1/1/8",
    expectedBaseline: "vlan access 70 (AV-MULTIMEDIA), speed auto, duplex auto",
    observedSsh: "vlan access 10 (CORP-STAFF), speed 100-half (486 CRC errors)",
    detectedAt: minsAgo(28),
    sourceCommand: "show interface 1/1/8",
    proposedFixCli: [
      "interface 1/1/8",
      " vlan access 70",
      " no speed 100-half",
      " speed auto",
    ],
  },
  {
    id: "drift-002",
    deviceId: "sw-eb-lg-02",
    hostname: "eb-lg-acc-02",
    ip: "10.10.4.10",
    building: "East Building",
    floor: "LG",
    category: "stp_root",
    severity: "warning",
    title: "Loop-Guard Tripped Port 1/1/9 (err-disabled)",
    expectedBaseline: "1/1/9 operational up on VLAN 70",
    observedSsh: "1/1/9 state err-disabled (loop-guard tripped)",
    detectedAt: minsAgo(22),
    sourceCommand: "show interface brief",
    proposedFixCli: [
      "interface 1/1/9",
      " shutdown",
      " no shutdown",
    ],
  },
  {
    id: "drift-003",
    deviceId: "sw-nb-3-01",
    hostname: "nb-3-acc-01",
    ip: "10.10.1.13",
    building: "North Building",
    floor: "3",
    category: "lldp_undocumented",
    severity: "warning",
    title: "Undocumented LLDP Neighbor on Gi1/0/2 (Research Lab 304)",
    expectedBaseline: "Endpoint workstation only (no downstream switch LLDP)",
    observedSsh: "Unmanaged lab mini-switch advertising LLDP chassis 44:d9:e7:19:0a:12",
    detectedAt: hoursAgo(2, 45),
    sourceCommand: "show lldp neighbors",
    proposedFixCli: [
      "interface Gi1/0/2",
      " spanning-tree bpduguard enable",
    ],
  },
  {
    id: "drift-004",
    deviceId: "sw-sb-2-01",
    hostname: "sb-l2-dist-01",
    ip: "10.10.2.1",
    building: "South Building",
    floor: "2",
    category: "os_version",
    severity: "info",
    title: "OS Minor Release Ahead of Golden Baseline",
    expectedBaseline: "AOS-CX 10.13.0005 (campus distribution standard)",
    observedSsh: "AOS-CX 10.13.1000 (patched during last change window)",
    detectedAt: hoursAgo(2, 5),
    sourceCommand: "show version",
    proposedFixCli: [
      "! Update golden inventory baseline to AOS-CX 10.13.1000",
    ],
  },
  {
    id: "drift-005",
    deviceId: "sw-nb-1-01",
    hostname: "nb-1-acc-01",
    ip: "10.10.1.11",
    building: "North Building",
    floor: "1",
    category: "vlan_mismatch",
    severity: "info",
    title: "Unused VLAN 999 Trunk Pruning Pending on Te1/1/1",
    expectedBaseline: "switchport trunk allowed vlan 10,20,99",
    observedSsh: "switchport mode trunk (all VLANs permitted including VLAN 999)",
    detectedAt: hoursAgo(3, 15),
    sourceCommand: "show interfaces trunk",
    proposedFixCli: [
      "interface Te1/1/1",
      " switchport trunk allowed vlan 10,20,99",
    ],
  },
];
