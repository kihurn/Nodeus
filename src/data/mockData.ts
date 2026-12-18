import type {
  AiGatewayConfig,
  AiIncident,
  CollectorComponent,
  DeviceStatus,
  NotificationRule,
  PingSamplePoint,
  SnmpTelemetry,
  StateChangeEvent,
  SwitchDevice,
} from "../types/nodeus";

const BASE_NOW_MS = Date.now();

function secondsAgo(sec: number): string {
  return new Date(BASE_NOW_MS - sec * 1000).toISOString();
}

function minutesAgo(min: number, extraSec = 0): string {
  return new Date(BASE_NOW_MS - (min * 60 + extraSec) * 1000).toISOString();
}

function hoursAgo(hours: number, extraMin = 0): string {
  return new Date(BASE_NOW_MS - (hours * 3600 + extraMin * 60) * 1000).toISOString();
}

function makeSparkline(
  baseMs: number,
  status: DeviceStatus,
  seedOffset: number,
): PingSamplePoint[] {
  const points: PingSamplePoint[] = [];
  for (let i = 23; i >= 0; i--) {
    const ts = new Date(BASE_NOW_MS - i * 30_000).toISOString();
    const wave = Math.sin((i + seedOffset) * 0.7) * 0.6 + Math.cos((i + seedOffset) * 1.3) * 0.35;
    if (status === "down") {
      if (i >= 18) {
        points.push({ ts, latencyMs: Number((baseMs + wave).toFixed(1)), lossPct: 0, status: "up" });
      } else {
        points.push({ ts, latencyMs: null, lossPct: 100, status: "down" });
      }
    } else if (status === "degraded") {
      if (i >= 16) {
        points.push({ ts, latencyMs: Number((baseMs * 0.15 + Math.abs(wave)).toFixed(1)), lossPct: 0, status: "up" });
      } else {
        const spike = Math.max(25, baseMs + wave * 18);
        const loss = baseMs > 100 ? 12 : 4;
        points.push({ ts, latencyMs: Number(spike.toFixed(1)), lossPct: loss, status: "degraded" });
      }
    } else {
      const rtt = Math.max(0.8, baseMs + wave);
      points.push({ ts, latencyMs: Number(rtt.toFixed(1)), lossPct: 0, status: "up" });
    }
  }
  return points;
}

function makeBandwidthSeries(baseIn: number, baseOut: number, seed: number): {
  bandwidthInMbps: number[];
  bandwidthOutMbps: number[];
} {
  const bandwidthInMbps: number[] = [];
  const bandwidthOutMbps: number[] = [];
  for (let i = 0; i < 24; i++) {
    const wave = Math.sin((i + seed) * 0.55) * 0.18 + Math.cos((i + seed) * 1.1) * 0.1;
    const inVal = Math.max(4, Math.round(baseIn * (1 + wave)));
    const outVal = Math.max(3, Math.round(baseOut * (1 + wave * 0.85)));
    bandwidthInMbps.push(inVal);
    bandwidthOutMbps.push(outVal);
  }
  return { bandwidthInMbps, bandwidthOutMbps };
}

export const MOCK_SNMP_TELEMETRY: Record<string, SnmpTelemetry> = {
  "sw-nb-lg-01": {
    ...makeBandwidthSeries(4280, 3620, 1),
    sensors: { tempC: 37, fanRpm: 4200, psuStatus: "ok" },
    optics: [
      { port: "10GE1/0/1", rxDbm: -2.1, txDbm: -1.6 },
      { port: "10GE1/0/2", rxDbm: -2.8, txDbm: -1.9 },
      { port: "10GE1/0/3", rxDbm: -3.1, txDbm: -2.0 },
      { port: "10GE1/0/4", rxDbm: -2.9, txDbm: -1.8 },
    ],
  },
  "sw-nb-g-01": {
    ...makeBandwidthSeries(1840, 1490, 2),
    sensors: { tempC: 39, fanRpm: 3900, psuStatus: "ok" },
    optics: [
      { port: "XGigabitEthernet0/0/1", rxDbm: -2.7, txDbm: -2.0 },
      { port: "XGigabitEthernet0/0/2", rxDbm: -3.4, txDbm: -2.2 },
      { port: "XGigabitEthernet0/0/3", rxDbm: -3.6, txDbm: -2.1 },
      { port: "XGigabitEthernet0/0/4", rxDbm: -3.2, txDbm: -2.3 },
    ],
  },
  "sw-nb-1-01": {
    ...makeBandwidthSeries(640, 480, 3),
    sensors: { tempC: 41, fanRpm: 3450, psuStatus: "ok" },
    optics: [{ port: "Te1/1/1", rxDbm: -3.3, txDbm: -2.1 }],
  },
  "sw-nb-3-01": {
    ...makeBandwidthSeries(720, 510, 4),
    sensors: { tempC: 42, fanRpm: 3500, psuStatus: "ok" },
    optics: [{ port: "Te1/1/1", rxDbm: -3.5, txDbm: -2.2 }],
  },
  "sw-nb-5-01": {
    ...makeBandwidthSeries(410, 295, 5),
    sensors: { tempC: 38, fanRpm: 3320, psuStatus: "ok" },
    optics: [{ port: "Te1/1/1", rxDbm: -3.1, txDbm: -2.0 }],
  },
  "sw-sb-g-01": {
    ...makeBandwidthSeries(3910, 3340, 6),
    sensors: { tempC: 38, fanRpm: 4280, psuStatus: "ok" },
    optics: [
      { port: "10GE1/0/1", rxDbm: -2.2, txDbm: -1.7 },
      { port: "10GE1/0/2", rxDbm: -11.8, txDbm: -2.3 },
      { port: "10GE1/0/3", rxDbm: -2.9, txDbm: -1.9 },
    ],
  },
  "sw-sb-2-01": {
    ...makeBandwidthSeries(2140, 1780, 7),
    sensors: { tempC: 46, fanRpm: 5120, psuStatus: "ok" },
    optics: [
      { port: "1/1/1", rxDbm: -13.9, txDbm: -2.4 },
      { port: "1/1/2", rxDbm: -3.0, txDbm: -2.1 },
    ],
  },
  "sw-sb-4-01": {
    ...makeBandwidthSeries(580, 420, 8),
    sensors: { tempC: 40, fanRpm: 3400, psuStatus: "ok" },
    optics: [{ port: "1/1/49", rxDbm: -2.9, txDbm: -2.0 }],
  },
  "sw-nub-g-01": {
    ...makeBandwidthSeries(1920, 1510, 9),
    sensors: { tempC: 41, fanRpm: 4050, psuStatus: "ok" },
    optics: [
      { port: "XGigabitEthernet0/0/1", rxDbm: -3.0, txDbm: -2.1 },
      { port: "XGigabitEthernet0/0/2", rxDbm: -40.0, txDbm: -2.2 },
      { port: "XGigabitEthernet0/0/3", rxDbm: -3.2, txDbm: -2.0 },
    ],
  },
  "sw-nub-1-01": {
    ...makeBandwidthSeries(890, 630, 10),
    sensors: { tempC: 42, fanRpm: 3610, psuStatus: "ok" },
    optics: [{ port: "Te1/1/1", rxDbm: -3.1, txDbm: -2.1 }],
  },
  "sw-nub-4-01": {
    bandwidthInMbps: new Array(24).fill(0),
    bandwidthOutMbps: new Array(24).fill(0),
    sensors: { tempC: 49, fanRpm: 0, psuStatus: "degraded" },
    optics: [{ port: "Te1/1/1", rxDbm: -40.0, txDbm: -40.0 }],
  },
  "sw-eb-g-01": {
    ...makeBandwidthSeries(1650, 1320, 12),
    sensors: { tempC: 36, fanRpm: 3820, psuStatus: "ok" },
    optics: [
      { port: "ethernet-1/1", rxDbm: -2.8, txDbm: -1.9 },
      { port: "ethernet-1/2", rxDbm: -3.3, txDbm: -2.1 },
      { port: "ethernet-1/3", rxDbm: -3.0, txDbm: -2.0 },
    ],
  },
  "sw-eb-lg-02": {
    ...makeBandwidthSeries(980, 910, 13),
    sensors: { tempC: 54, fanRpm: 6240, psuStatus: "degraded" },
    optics: [{ port: "1/1/49", rxDbm: -3.4, txDbm: -2.1 }],
  },
  "sw-gc-g-01": {
    ...makeBandwidthSeries(390, 270, 14),
    sensors: { tempC: 35, fanRpm: 3180, psuStatus: "ok" },
    optics: [{ port: "XGigabitEthernet0/0/1", rxDbm: -2.8, txDbm: -1.9 }],
  },
};

export const MOCK_SWITCHES: SwitchDevice[] = [
  {
    id: "sw-nb-lg-01",
    hostname: "nb-lg-core-01",
    ip: "10.10.0.1",
    role: "core",
    vendor: "Huawei",
    model: "CloudEngine S6730-H48X6C",
    osVersion: "VRP 8.210",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "North Building",
      buildingCode: "nb",
      floor: "LG",
      room: "NB-LGMDF-01",
      mapNodeId: "nb:LG",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 1.4,
      packetLossPct: 0,
      history24: makeSparkline(1.4, "up", 1),
      lastPolledAt: secondsAgo(8),
    },
    ssh: {
      cpuPct: 18,
      memoryPct: 41,
      uptime: "142d 06h 18m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(10, 18),
      lastInventoryPollAt: hoursAgo(1, 20),
      lastTriggerType: "routine",
      interfaces: [
        { name: "10GE1/0/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink to sb-g-core-01" },
        { name: "10GE1/0/2", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink nb-g-dist-01" },
        { name: "10GE1/0/3", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink nub-g-dist-01" },
        { name: "10GE1/0/4", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink eb-g-dist-01" },
      ],
      lldpNeighbors: [
        { localPort: "10GE1/0/1", neighborName: "sb-g-core-01", remotePort: "10GE1/0/1", managementIp: "10.10.0.2" },
        { localPort: "10GE1/0/2", neighborName: "nb-g-dist-01", remotePort: "XGigabitEthernet0/0/1", managementIp: "10.10.1.1" },
        { localPort: "10GE1/0/3", neighborName: "nub-g-dist-01", remotePort: "XGigabitEthernet0/0/1", managementIp: "10.10.3.1" },
        { localPort: "10GE1/0/4", neighborName: "eb-g-dist-01", remotePort: "ethernet-1/1", managementIp: "10.10.4.1" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 16 },
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 12 },
        { vlanId: 99, name: "MGMT-NOC", portCount: 4 },
      ],
      configSummary: "VRP 8.210 · MSTP root primary · OSPF Area 0 · 4x 10G uplinks",
      recentLogs: [
        { timestamp: "2026-12-18 09:20:14", severity: "info", facility: "LLDP", message: "Neighbor chassis update confirmed on 10GE1/0/3 (nub-g-dist-01)" },
        { timestamp: "2026-12-18 08:42:01", severity: "info", facility: "SSH", message: "Read-only telemetry poll completed in 420ms" },
      ],
      rawCliOutputs: [
        {
          command: "display interface brief",
          collectedAt: minutesAgo(10, 18),
          output: `Interface                   PHY   Protocol InUti OutUti   inErrors  outErrors
10GE1/0/1                   up    up         14%    11%          0          0
10GE1/0/2                   up    up          9%     8%          0          0
10GE1/0/3                   up    up          6%     5%          0          0
10GE1/0/4                   up    up          7%     6%          0          0`,
        },
        {
          command: "display lldp neighbor brief",
          collectedAt: hoursAgo(1, 20),
          output: `Local Intf     Neighbor Dev          Neighbor Intf             Exptime(s)
10GE1/0/1      sb-g-core-01          10GE1/0/1                 108
10GE1/0/2      nb-g-dist-01          XGigabitEthernet0/0/1     114
10GE1/0/3      nub-g-dist-01         XGigabitEthernet0/0/1     112
10GE1/0/4      eb-g-dist-01          ethernet-1/1              109`,
        },
      ],
    },
  },
  {
    id: "sw-nb-g-01",
    hostname: "nb-g-dist-01",
    ip: "10.10.1.1",
    role: "distribution",
    vendor: "Huawei",
    model: "S5735-L24T4X-A1",
    osVersion: "VRP 8.210",
    uplinkParentId: "sw-nb-lg-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "North Building",
      buildingCode: "nb",
      floor: "G",
      room: "NB-GIDF-01",
      mapNodeId: "nb:G",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 1.9,
      packetLossPct: 0,
      history24: makeSparkline(1.9, "up", 2),
      lastPolledAt: secondsAgo(14),
    },
    ssh: {
      cpuPct: 22,
      memoryPct: 48,
      uptime: "88d 14h 05m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(11, 42),
      lastInventoryPollAt: hoursAgo(2, 10),
      lastTriggerType: "routine",
      interfaces: [
        { name: "XGigabitEthernet0/0/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink nb-lg-core-01" },
        { name: "XGigabitEthernet0/0/2", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink nb-1-acc-01" },
        { name: "XGigabitEthernet0/0/3", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink nb-3-acc-01" },
        { name: "XGigabitEthernet0/0/4", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink nb-5-acc-01" },
      ],
      lldpNeighbors: [
        { localPort: "XGigabitEthernet0/0/1", neighborName: "nb-lg-core-01", remotePort: "10GE1/0/2", managementIp: "10.10.0.1" },
        { localPort: "XGigabitEthernet0/0/2", neighborName: "nb-1-acc-01", remotePort: "Te1/1/1", managementIp: "10.10.1.11" },
        { localPort: "XGigabitEthernet0/0/3", neighborName: "nb-3-acc-01", remotePort: "Te1/1/1", managementIp: "10.10.1.13" },
        { localPort: "XGigabitEthernet0/0/4", neighborName: "nb-5-acc-01", remotePort: "Te1/1/1", managementIp: "10.10.1.15" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 12 },
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 10 },
        { vlanId: 99, name: "MGMT-NOC", portCount: 2 },
      ],
      configSummary: "VRP 8.210 · Distribution L2/L3 · 4x SFP+ trunk links",
      recentLogs: [
        { timestamp: "2026-12-18 09:15:00", severity: "info", facility: "STP", message: "Topology stable on MSTI 0, root port XGigabitEthernet0/0/1" },
      ],
      rawCliOutputs: [
        {
          command: "display interface brief",
          collectedAt: minutesAgo(11, 42),
          output: `Interface                   PHY   Protocol InUti OutUti   inErrors  outErrors
XGigabitEthernet0/0/1       up    up         11%     9%          0          0
XGigabitEthernet0/0/2       up    up          4%     3%          0          0
XGigabitEthernet0/0/3       up    up          5%     4%          0          0
XGigabitEthernet0/0/4       up    up          3%     2%          0          0`,
        },
      ],
    },
  },
  {
    id: "sw-nb-1-01",
    hostname: "nb-1-acc-01",
    ip: "10.10.1.11",
    role: "access",
    vendor: "Cisco",
    model: "Catalyst 9200L-48P-4X",
    osVersion: "IOS-XE 17.9.4a",
    uplinkParentId: "sw-nb-g-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "North Building",
      buildingCode: "nb",
      floor: "1",
      room: "NB-1IDF-01",
      mapNodeId: "nb:1",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 2.3,
      packetLossPct: 0,
      history24: makeSparkline(2.3, "up", 3),
      lastPolledAt: secondsAgo(18),
    },
    ssh: {
      cpuPct: 16,
      memoryPct: 52,
      uptime: "64d 03h 11m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(12, 9),
      lastInventoryPollAt: hoursAgo(3, 15),
      lastTriggerType: "routine",
      interfaces: [
        { name: "Te1/1/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink nb-g-dist-01" },
        { name: "Gi1/0/1", status: "up", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Lecture Hall 1A AP-01" },
        { name: "Gi1/0/2", status: "up", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Lecture Hall 1B AP-02" },
        { name: "Gi1/0/24", status: "down", speed: "auto", crcErrors: 0, inputErrors: 0, description: "Spare Patch Port" },
      ],
      lldpNeighbors: [
        { localPort: "Te1/1/1", neighborName: "nb-g-dist-01", remotePort: "XGigabitEthernet0/0/2", managementIp: "10.10.1.1" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 22 },
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 16 },
        { vlanId: 999, name: "PARKING-UNUSED", portCount: 10 },
      ],
      configSummary: "IOS-XE 17.9.4a · 802.1X access · PoE+ enabled (182W / 740W)",
      recentLogs: [
        { timestamp: "2026-12-18 07:50:11", severity: "info", facility: "LINEPROTO", message: "Interface Gi1/0/14 changed state to up (staff desk)" },
      ],
      rawCliOutputs: [
        {
          command: "show interfaces status",
          collectedAt: minutesAgo(12, 9),
          output: `Port      Name               Status       Vlan       Duplex  Speed Type
Te1/1/1   Uplink nb-g-dist   connected    trunk      full    10G   SFP-10GBase-LR
Gi1/0/1   LH-1A AP-01        connected    20         a-full  a-1000 10/100/1000BaseTX
Gi1/0/2   LH-1B AP-02        connected    20         a-full  a-1000 10/100/1000BaseTX
Gi1/0/24  Spare Patch Port   notconnect   999        auto    auto  10/100/1000BaseTX`,
        },
      ],
    },
  },
  {
    id: "sw-nb-3-01",
    hostname: "nb-3-acc-01",
    ip: "10.10.1.13",
    role: "access",
    vendor: "Cisco",
    model: "Catalyst 9200L-48P-4X",
    osVersion: "IOS-XE 17.9.4a",
    uplinkParentId: "sw-nb-g-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "North Building",
      buildingCode: "nb",
      floor: "3",
      room: "NB-3IDF-01",
      mapNodeId: "nb:3",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 2.5,
      packetLossPct: 0,
      history24: makeSparkline(2.5, "up", 4),
      lastPolledAt: secondsAgo(24),
    },
    ssh: {
      cpuPct: 19,
      memoryPct: 49,
      uptime: "64d 03h 09m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(14, 3),
      lastInventoryPollAt: hoursAgo(2, 45),
      lastTriggerType: "routine",
      interfaces: [
        { name: "Te1/1/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink nb-g-dist-01" },
        { name: "Gi1/0/1", status: "up", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Research Lab 302" },
        { name: "Gi1/0/2", status: "up", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Research Lab 304" },
      ],
      lldpNeighbors: [
        { localPort: "Te1/1/1", neighborName: "nb-g-dist-01", remotePort: "XGigabitEthernet0/0/3", managementIp: "10.10.1.1" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 28 },
        { vlanId: 35, name: "RESEARCH-LAB", portCount: 16 },
        { vlanId: 99, name: "MGMT-NOC", portCount: 4 },
      ],
      configSummary: "IOS-XE 17.9.4a · Lab VLAN 35 isolation ACL · PoE+ 210W",
      recentLogs: [
        { timestamp: "2026-12-18 09:05:44", severity: "info", facility: "SSH", message: "Read-only session closed cleanly" },
      ],
      rawCliOutputs: [
        {
          command: "show interfaces status",
          collectedAt: minutesAgo(14, 3),
          output: `Port      Name               Status       Vlan       Duplex  Speed Type
Te1/1/1   Uplink nb-g-dist   connected    trunk      full    10G   SFP-10GBase-LR
Gi1/0/1   Research Lab 302   connected    10         a-full  a-1000 10/100/1000BaseTX
Gi1/0/2   Research Lab 304   connected    10         a-full  a-1000 10/100/1000BaseTX`,
        },
      ],
    },
  },
  {
    id: "sw-nb-5-01",
    hostname: "nb-5-acc-01",
    ip: "10.10.1.15",
    role: "access",
    vendor: "Cisco",
    model: "Catalyst 9200L-24P-4X",
    osVersion: "IOS-XE 17.9.4a",
    uplinkParentId: "sw-nb-g-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "North Building",
      buildingCode: "nb",
      floor: "5",
      room: "NB-5IDF-01",
      mapNodeId: "nb:5",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 2.7,
      packetLossPct: 0,
      history24: makeSparkline(2.7, "up", 5),
      lastPolledAt: secondsAgo(29),
    },
    ssh: {
      cpuPct: 14,
      memoryPct: 44,
      uptime: "64d 03h 08m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(13, 25),
      lastInventoryPollAt: hoursAgo(4, 10),
      lastTriggerType: "inventory",
      interfaces: [
        { name: "Te1/1/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink nb-g-dist-01" },
        { name: "Gi1/0/1", status: "up", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Studio 5B Workstation" },
      ],
      lldpNeighbors: [
        { localPort: "Te1/1/1", neighborName: "nb-g-dist-01", remotePort: "XGigabitEthernet0/0/4", managementIp: "10.10.1.1" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 18 },
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 6 },
      ],
      configSummary: "IOS-XE 17.9.4a · Studio 5B PoE budget 34% (126W / 370W)",
      recentLogs: [
        { timestamp: "2026-12-18 08:30:02", severity: "info", facility: "SYS", message: "PoE budget utilization 34% (126W / 370W)" },
      ],
      rawCliOutputs: [
        {
          command: "show interfaces status",
          collectedAt: minutesAgo(13, 25),
          output: `Port      Name               Status       Vlan       Duplex  Speed Type
Te1/1/1   Uplink nb-g-dist   connected    trunk      full    10G   SFP-10GBase-LR
Gi1/0/1   Studio 5B WS       connected    10         a-full  a-1000 10/100/1000BaseTX`,
        },
      ],
    },
  },
  {
    id: "sw-sb-g-01",
    hostname: "sb-g-core-01",
    ip: "10.10.0.2",
    role: "core",
    vendor: "Huawei",
    model: "CloudEngine S6730-H48X6C",
    osVersion: "VRP 8.210",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "South Building",
      buildingCode: "sb",
      floor: "G",
      room: "SB-GMDF-01",
      mapNodeId: "sb:G",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 1.6,
      packetLossPct: 0,
      history24: makeSparkline(1.6, "up", 6),
      lastPolledAt: secondsAgo(11),
    },
    ssh: {
      cpuPct: 21,
      memoryPct: 43,
      uptime: "142d 06h 16m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(10, 48),
      lastInventoryPollAt: hoursAgo(1, 50),
      lastTriggerType: "routine",
      interfaces: [
        { name: "10GE1/0/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Peer nb-lg-core-01" },
        { name: "10GE1/0/2", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink sb-l2-dist-01" },
        { name: "10GE1/0/3", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink gc-g-acc-01" },
      ],
      lldpNeighbors: [
        { localPort: "10GE1/0/1", neighborName: "nb-lg-core-01", remotePort: "10GE1/0/1", managementIp: "10.10.0.1" },
        { localPort: "10GE1/0/2", neighborName: "sb-l2-dist-01", remotePort: "1/1/1", managementIp: "10.10.2.1" },
        { localPort: "10GE1/0/3", neighborName: "gc-g-acc-01", remotePort: "XGigabitEthernet0/0/1", managementIp: "10.10.5.1" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 14 },
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 12 },
        { vlanId: 50, name: "GRAD-CENTER", portCount: 6 },
        { vlanId: 99, name: "MGMT-NOC", portCount: 4 },
      ],
      configSummary: "VRP 8.210 · Secondary Core · VRRP standby · 10GE1/0/2 Rx monitor",
      recentLogs: [
        { timestamp: "2026-12-18 09:18:45", severity: "warning", facility: "IFNET", message: "10GE1/0/2 minor optical Rx power variance (-11.8 dBm) to sb-l2-dist-01" },
      ],
      rawCliOutputs: [
        {
          command: "display interface brief",
          collectedAt: minutesAgo(10, 48),
          output: `Interface                   PHY   Protocol InUti OutUti   inErrors  outErrors
10GE1/0/1                   up    up         14%    13%          0          0
10GE1/0/2                   up    up         28%    22%          4          0
10GE1/0/3                   up    up          5%     4%          0          0`,
        },
      ],
    },
  },
  {
    id: "sw-sb-2-01",
    hostname: "sb-l2-dist-01",
    ip: "10.10.2.1",
    role: "distribution",
    vendor: "Aruba",
    model: "CX 6300M 24SR5",
    osVersion: "AOS-CX 10.13.1000",
    uplinkParentId: "sw-sb-g-01",
    stateType: "hard",
    retryCount: "3/3",
    isFlapping: false,
    effectiveStatus: "degraded",
    location: {
      building: "South Building",
      buildingCode: "sb",
      floor: "2",
      room: "SB-2IDF-01",
      mapNodeId: "sb:2",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "degraded",
      intervalSeconds: 30,
      latencyMs: 148.4,
      packetLossPct: 12,
      history24: makeSparkline(148.4, "degraded", 7),
      lastPolledAt: secondsAgo(6),
    },
    ssh: {
      cpuPct: 49,
      memoryPct: 62,
      uptime: "39d 11h 42m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(11, 2),
      lastInventoryPollAt: hoursAgo(2, 5),
      lastTriggerType: "event_ping_fail",
      interfaces: [
        { name: "1/1/1", status: "up", speed: "10G", crcErrors: 1428, inputErrors: 1690, description: "Uplink sb-g-core-01" },
        { name: "1/1/2", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink sb-4-acc-01" },
        { name: "1/1/3", status: "up", speed: "1G", crcErrors: 0, inputErrors: 2, description: "South Wing Classroom 2C" },
      ],
      lldpNeighbors: [
        { localPort: "1/1/1", neighborName: "sb-g-core-01", remotePort: "10GE1/0/2", managementIp: "10.10.0.2" },
        { localPort: "1/1/2", neighborName: "sb-4-acc-01", remotePort: "1/1/49", managementIp: "10.10.2.14" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 10 },
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 8 },
        { vlanId: 40, name: "SOUTH-CLASSROOMS", portCount: 6 },
      ],
      configSummary: "AOS-CX 10.13.1000 · Distribution 10G-LR · CRC burst active on 1/1/1",
      recentLogs: [
        { timestamp: "2026-12-18 09:24:11", severity: "warning", facility: "PORT", message: "Interface 1/1/1 CRC error counter exceeded threshold (1428 frames / 10m)" },
        { timestamp: "2026-12-18 09:21:03", severity: "warning", facility: "XCVR", message: "1/1/1 SFP+ optical Rx power -13.9 dBm (low warning)" },
      ],
      rawCliOutputs: [
        {
          command: "show interface 1/1/1",
          collectedAt: minutesAgo(11, 2),
          output: `Interface 1/1/1 is up
 Admin state is up
 Hardware: Ethernet, MAC Address: 94:f1:28:06:01:01
 Description: Uplink sb-g-core-01
 Speed 10000 Mb/s, full-duplex
 Rx: 18429011 packets, 1690 input errors, 1428 CRC/FCS errors
 Tx: 16210944 packets, 0 output errors`,
        },
        {
          command: "show lldp neighbor-info",
          collectedAt: hoursAgo(2, 5),
          output: `Port   Neighbor-Name   Neighbor-Port   Mgmt-Address
1/1/1  sb-g-core-01    10GE1/0/2       10.10.0.2
1/1/2  sb-4-acc-01     1/1/49          10.10.2.14`,
        },
      ],
    },
  },
  {
    id: "sw-sb-4-01",
    hostname: "sb-4-acc-01",
    ip: "10.10.2.14",
    role: "access",
    vendor: "Aruba",
    model: "CX 6200F 48G",
    osVersion: "AOS-CX 10.13.1000",
    uplinkParentId: "sw-sb-2-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "South Building",
      buildingCode: "sb",
      floor: "4",
      room: "SB-4IDF-01",
      mapNodeId: "sb:4",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 3.1,
      packetLossPct: 0,
      history24: makeSparkline(3.1, "up", 8),
      lastPolledAt: secondsAgo(21),
    },
    ssh: {
      cpuPct: 17,
      memoryPct: 45,
      uptime: "39d 11h 40m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(13, 55),
      lastInventoryPollAt: hoursAgo(3, 40),
      lastTriggerType: "routine",
      interfaces: [
        { name: "1/1/49", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink sb-l2-dist-01" },
        { name: "1/1/1", status: "up", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Design Studio 401" },
      ],
      lldpNeighbors: [
        { localPort: "1/1/49", neighborName: "sb-l2-dist-01", remotePort: "1/1/2", managementIp: "10.10.2.1" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 16 },
        { vlanId: 40, name: "SOUTH-CLASSROOMS", portCount: 28 },
      ],
      configSummary: "AOS-CX 10.13.1000 · Design Studio L4 access · STP edge ports",
      recentLogs: [
        { timestamp: "2026-12-18 09:00:00", severity: "info", facility: "SSH", message: "Telemetry snapshot collected" },
      ],
      rawCliOutputs: [
        {
          command: "show interface brief",
          collectedAt: minutesAgo(13, 55),
          output: `Port     Native  Mode    Type           Enabled Status  Reason  Speed   Description
1/1/49   1       trunk   10G-LR         yes     up              10000   Uplink sb-l2-dist-01
1/1/1    10      access  1GbT           yes     up              1000    Design Studio 401`,
        },
      ],
    },
  },
  {
    id: "sw-nub-g-01",
    hostname: "nub-g-dist-01",
    ip: "10.10.3.1",
    role: "distribution",
    vendor: "Huawei",
    model: "S5735-L24T4X-A1",
    osVersion: "VRP 8.210",
    uplinkParentId: "sw-nb-lg-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "University Building",
      buildingCode: "nub",
      floor: "G",
      room: "NUB-GMDF-01",
      mapNodeId: "nub:G",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 2.1,
      packetLossPct: 0,
      history24: makeSparkline(2.1, "up", 9),
      lastPolledAt: secondsAgo(16),
    },
    ssh: {
      cpuPct: 24,
      memoryPct: 50,
      uptime: "115d 09h 33m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(10, 31),
      lastInventoryPollAt: hoursAgo(1, 35),
      lastTriggerType: "routine",
      interfaces: [
        { name: "XGigabitEthernet0/0/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink nb-lg-core-01" },
        { name: "XGigabitEthernet0/0/2", status: "down", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink nub-l4-acc-01" },
        { name: "XGigabitEthernet0/0/3", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink nub-1-acc-01" },
      ],
      lldpNeighbors: [
        { localPort: "XGigabitEthernet0/0/1", neighborName: "nb-lg-core-01", remotePort: "10GE1/0/3", managementIp: "10.10.0.1" },
        { localPort: "XGigabitEthernet0/0/3", neighborName: "nub-1-acc-01", remotePort: "Te1/1/1", managementIp: "10.10.3.11" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 10 },
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 10 },
        { vlanId: 60, name: "LECTURE-SUITES", portCount: 4 },
      ],
      configSummary: "VRP 8.210 · NUB Distribution · XGigabitEthernet0/0/2 PHY DOWN",
      recentLogs: [
        { timestamp: "2026-12-18 09:22:10", severity: "critical", facility: "IFNET", message: "XGigabitEthernet0/0/2 PHY changed to DOWN (loss of signal)" },
        { timestamp: "2026-12-18 09:22:12", severity: "warning", facility: "LLDP", message: "LLDP neighbor nub-l4-acc-01 aged out on XGigabitEthernet0/0/2" },
      ],
      rawCliOutputs: [
        {
          command: "display interface brief",
          collectedAt: minutesAgo(10, 31),
          output: `Interface                   PHY   Protocol InUti OutUti   inErrors  outErrors
XGigabitEthernet0/0/1       up    up         13%    10%          0          0
XGigabitEthernet0/0/2       down  down        0%     0%          0          0
XGigabitEthernet0/0/3       up    up          8%     7%          0          0`,
        },
        {
          command: "display lldp neighbor brief",
          collectedAt: hoursAgo(1, 35),
          output: `Local Intf     Neighbor Dev          Neighbor Intf             Exptime(s)
XGigabitEthernet0/0/1 nb-lg-core-01  10GE1/0/3                 112
XGigabitEthernet0/0/3 nub-1-acc-01   Te1/1/1                   104`,
        },
      ],
    },
  },
  {
    id: "sw-nub-1-01",
    hostname: "nub-1-acc-01",
    ip: "10.10.3.11",
    role: "access",
    vendor: "Cisco",
    model: "Catalyst 9200L-48P-4X",
    osVersion: "IOS-XE 17.9.4a",
    uplinkParentId: "sw-nub-g-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "University Building",
      buildingCode: "nub",
      floor: "1",
      room: "NUB-1IDF-01",
      mapNodeId: "nub:1",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 2.8,
      packetLossPct: 0,
      history24: makeSparkline(2.8, "up", 10),
      lastPolledAt: secondsAgo(34),
    },
    ssh: {
      cpuPct: 15,
      memoryPct: 46,
      uptime: "77d 18h 21m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(12, 47),
      lastInventoryPollAt: hoursAgo(5, 12),
      lastTriggerType: "routine",
      interfaces: [
        { name: "Te1/1/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink nub-g-dist-01" },
        { name: "Gi1/0/1", status: "up", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Library East Wing AP" },
      ],
      lldpNeighbors: [
        { localPort: "Te1/1/1", neighborName: "nub-g-dist-01", remotePort: "XGigabitEthernet0/0/3", managementIp: "10.10.3.1" },
      ],
      vlanSummary: [
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 32 },
        { vlanId: 60, name: "LECTURE-SUITES", portCount: 16 },
      ],
      configSummary: "IOS-XE 17.9.4a · Library East Wing AP PoE+ · 10G uplink healthy",
      recentLogs: [
        { timestamp: "2026-12-18 09:10:00", severity: "info", facility: "SSH", message: "Read-only CLI poll succeeded" },
      ],
      rawCliOutputs: [
        {
          command: "show interfaces status",
          collectedAt: minutesAgo(12, 47),
          output: `Port      Name               Status       Vlan       Duplex  Speed Type
Te1/1/1   Uplink nub-g-dist  connected    trunk      full    10G   SFP-10GBase-LR
Gi1/0/1   Library East AP    connected    20         a-full  a-1000 10/100/1000BaseTX`,
        },
      ],
    },
  },
  {
    id: "sw-nub-4-01",
    hostname: "nub-l4-acc-01",
    ip: "10.10.3.14",
    role: "access",
    vendor: "Cisco",
    model: "Catalyst 9200L-48P-4X",
    osVersion: "IOS-XE 17.9.4a",
    uplinkParentId: "sw-nub-g-01",
    stateType: "hard",
    retryCount: "3/3",
    isFlapping: false,
    effectiveStatus: "down",
    location: {
      building: "University Building",
      buildingCode: "nub",
      floor: "4",
      room: "NUB-4MDF-01",
      mapNodeId: "nub:4",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "down",
      intervalSeconds: 30,
      latencyMs: null,
      packetLossPct: 100,
      history24: makeSparkline(2.9, "down", 11),
      lastPolledAt: secondsAgo(4),
    },
    ssh: {
      cpuPct: null,
      memoryPct: null,
      uptime: "Unreachable (last known 77d 18h)",
      reachable: false,
      lastRoutinePollAt: minutesAgo(3, 15),
      lastInventoryPollAt: hoursAgo(4, 30),
      lastTriggerType: "event_ping_fail",
      interfaces: [
        { name: "Te1/1/1", status: "down", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink nub-g-dist-01" },
        { name: "Gi1/0/1", status: "down", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Lecture Suites 4A-4D" },
      ],
      lldpNeighbors: [],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 12 },
        { vlanId: 60, name: "LECTURE-SUITES", portCount: 36 },
      ],
      configSummary: "IOS-XE 17.9.4a · Cached snapshot prior to 100% ICMP outage",
      recentLogs: [
        { timestamp: "2026-12-18 09:22:15", severity: "critical", facility: "ICMP", message: "3 consecutive ICMP echo timeouts (100% packet loss)" },
        { timestamp: "2026-12-18 09:22:20", severity: "critical", facility: "SSH", message: "SSH connection timed out on 10.10.3.14:22" },
      ],
      rawCliOutputs: [
        {
          command: "show interfaces status (cached prior to outage)",
          collectedAt: minutesAgo(14, 50),
          output: `Port      Name               Status       Vlan       Duplex  Speed Type
Te1/1/1   Uplink nub-g-dist  connected    trunk      full    10G   SFP-10GBase-LR
Gi1/0/1   Lecture Suites 4A  connected    10         a-full  a-1000 10/100/1000BaseTX`,
        },
      ],
    },
  },
  {
    id: "sw-eb-g-01",
    hostname: "eb-g-dist-01",
    ip: "10.10.4.1",
    role: "distribution",
    vendor: "Nokia",
    model: "7220 IXR-D2L",
    osVersion: "SR Linux 24.3.2",
    uplinkParentId: "sw-nb-lg-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "East Building",
      buildingCode: "eb",
      floor: "G",
      room: "EB-GMDF-01",
      mapNodeId: "eb:G",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 1.8,
      packetLossPct: 0,
      history24: makeSparkline(1.8, "up", 12),
      lastPolledAt: secondsAgo(27),
    },
    ssh: {
      cpuPct: 26,
      memoryPct: 54,
      uptime: "51d 22h 14m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(11, 56),
      lastInventoryPollAt: hoursAgo(3, 5),
      lastTriggerType: "routine",
      interfaces: [
        { name: "ethernet-1/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink nb-lg-core-01" },
        { name: "ethernet-1/2", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink eb-lg-acc-02" },
        { name: "ethernet-1/3", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Downlink eb-2-acc-01" },
      ],
      lldpNeighbors: [
        { localPort: "ethernet-1/1", neighborName: "nb-lg-core-01", remotePort: "10GE1/0/4", managementIp: "10.10.0.1" },
        { localPort: "ethernet-1/2", neighborName: "eb-lg-acc-02", remotePort: "1/1/49", managementIp: "10.10.4.10" },
        { localPort: "ethernet-1/3", neighborName: "eb-2-acc-01", remotePort: "1/1/49", managementIp: "10.10.4.12" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 14 },
        { vlanId: 70, name: "AV-MULTIMEDIA", portCount: 8 },
        { vlanId: 99, name: "MGMT-NOC", portCount: 4 },
      ],
      configSummary: "SR Linux 24.3.2 · East Wing Distribution · EVPN/IRB nominal",
      recentLogs: [
        { timestamp: "2026-12-18 09:20:05", severity: "info", facility: "LLDP", message: "All 3 fabric uplinks/downlinks nominal" },
      ],
      rawCliOutputs: [
        {
          command: "show interface ethernet-1/* brief",
          collectedAt: minutesAgo(11, 56),
          output: `Port           Admin   Oper    Speed    Description
ethernet-1/1   up      up      10G      Uplink nb-lg-core-01
ethernet-1/2   up      up      10G      Downlink eb-lg-acc-02
ethernet-1/3   up      up      10G      Downlink eb-2-acc-01`,
        },
      ],
    },
  },
  {
    id: "sw-eb-lg-02",
    hostname: "eb-lg-acc-02",
    ip: "10.10.4.10",
    role: "access",
    vendor: "Aruba",
    model: "CX 6200F 48G",
    osVersion: "AOS-CX 10.13.1000",
    uplinkParentId: "sw-eb-g-01",
    stateType: "soft",
    retryCount: "2/3",
    isFlapping: true,
    effectiveStatus: "degraded",
    location: {
      building: "East Building",
      buildingCode: "eb",
      floor: "LG",
      room: "EB-LGIDF-02",
      mapNodeId: "eb:LG",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "degraded",
      intervalSeconds: 30,
      latencyMs: 68.2,
      packetLossPct: 4,
      history24: makeSparkline(68.2, "degraded", 13),
      lastPolledAt: secondsAgo(9),
    },
    ssh: {
      cpuPct: 78,
      memoryPct: 68,
      uptime: "19d 04h 51m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(10, 5),
      lastInventoryPollAt: hoursAgo(2, 30),
      lastTriggerType: "event_ping_fail",
      interfaces: [
        { name: "1/1/49", status: "up", speed: "10G", crcErrors: 0, inputErrors: 12, description: "Uplink eb-g-dist-01" },
        { name: "1/1/8", status: "up", speed: "100M", crcErrors: 486, inputErrors: 912, description: "AV Control Rack LG" },
        { name: "1/1/9", status: "err-disabled", speed: "auto", crcErrors: 0, inputErrors: 0, description: "Loop-guard tripped port" },
      ],
      lldpNeighbors: [
        { localPort: "1/1/49", neighborName: "eb-g-dist-01", remotePort: "ethernet-1/2", managementIp: "10.10.4.1" },
      ],
      vlanSummary: [
        { vlanId: 10, name: "CORP-STAFF", portCount: 14 },
        { vlanId: 70, name: "AV-MULTIMEDIA", portCount: 30 },
        { vlanId: 99, name: "MGMT-NOC", portCount: 4 },
      ],
      configSummary: "AOS-CX 10.13.1000 · Loop-guard active · High CPU warning (78%)",
      recentLogs: [
        { timestamp: "2026-12-18 09:23:44", severity: "warning", facility: "CPU", message: "Control-plane CPU sustained at 78% (broadcast packet punting)" },
        { timestamp: "2026-12-18 09:22:50", severity: "warning", facility: "PORT", message: "1/1/8 half-duplex / CRC error burst detected" },
      ],
      rawCliOutputs: [
        {
          command: "show interface 1/1/8",
          collectedAt: minutesAgo(10, 5),
          output: `Interface 1/1/8 is up
 Description: AV Control Rack LG
 Speed 100 Mb/s, half-duplex (mismatch suspected)
 Rx: 941120 packets, 912 input errors, 486 CRC errors`,
        },
      ],
    },
  },
  {
    id: "sw-gc-g-01",
    hostname: "gc-g-acc-01",
    ip: "10.10.5.1",
    role: "access",
    vendor: "Huawei",
    model: "S5735-L24P4X-A1",
    osVersion: "VRP 8.210",
    uplinkParentId: "sw-sb-g-01",
    stateType: "hard",
    isFlapping: false,
    effectiveStatus: "up",
    location: {
      building: "Graduate Center",
      buildingCode: "gc",
      floor: "G",
      room: "GC-GMDF-01",
      mapNodeId: "gc:G",
    },
    capabilities: { snmpEnabled: false },
    ping: {
      status: "up",
      intervalSeconds: 30,
      latencyMs: 2.0,
      packetLossPct: 0,
      history24: makeSparkline(2.0, "up", 14),
      lastPolledAt: secondsAgo(41),
    },
    ssh: {
      cpuPct: 12,
      memoryPct: 39,
      uptime: "102d 15h 44m",
      reachable: true,
      lastRoutinePollAt: minutesAgo(14, 41),
      lastInventoryPollAt: hoursAgo(5, 45),
      lastTriggerType: "routine",
      interfaces: [
        { name: "XGigabitEthernet0/0/1", status: "up", speed: "10G", crcErrors: 0, inputErrors: 0, description: "Uplink sb-g-core-01" },
        { name: "GigabitEthernet0/0/1", status: "up", speed: "1G", crcErrors: 0, inputErrors: 0, description: "Graduate Lounge AP-01" },
      ],
      lldpNeighbors: [
        { localPort: "XGigabitEthernet0/0/1", neighborName: "sb-g-core-01", remotePort: "10GE1/0/3", managementIp: "10.10.0.2" },
      ],
      vlanSummary: [
        { vlanId: 20, name: "CAMPUS-WLAN", portCount: 16 },
        { vlanId: 50, name: "GRAD-CENTER", portCount: 8 },
      ],
      configSummary: "VRP 8.210 · Graduate Lounge PoE+ · Nominal",
      recentLogs: [
        { timestamp: "2026-12-18 09:01:12", severity: "info", facility: "SSH", message: "Read-only poll completed cleanly" },
      ],
      rawCliOutputs: [
        {
          command: "display interface brief",
          collectedAt: minutesAgo(14, 41),
          output: `Interface                   PHY   Protocol InUti OutUti   inErrors  outErrors
XGigabitEthernet0/0/1       up    up          5%     4%          0          0
GigabitEthernet0/0/1        up    up          2%     2%          0          0`,
        },
      ],
    },
  },
];

export const DEFAULT_AI_GATEWAY: AiGatewayConfig = {
  enabled: false,
  target: "none",
  status: "disabled",
  endpointUrl: "http://10.10.99.20:8080/v1",
};

export const MOCK_NOTIFICATION_RULES: NotificationRule[] = [
  {
    id: "rule-degraded-rtt",
    label: "High Latency Threshold",
    condition: "RTT > 100ms or packet loss >= 4%",
    action: "Mark Degraded (Soft 1/3 → Hard 3/3)",
  },
  {
    id: "rule-hard-down",
    label: "Hard Outage Escalation",
    condition: "3 consecutive ICMP misses (100% loss)",
    action: "Mark Hard Down & fire incident alert",
  },
  {
    id: "rule-suppression",
    label: "Reachability & Downtime Mute",
    condition: "Maintenance active OR parent switch Down",
    action: "Suppress duplicate child alerts",
  },
  {
    id: "rule-flapping",
    label: "Flapping Detection",
    condition: "> 3 Up/Degraded transitions in 10m",
    action: "Tag Flapping & hold repeated notifications",
  },
];

export const MOCK_INCIDENTS: AiIncident[] = [
  {
    id: "inc-2026-001",
    title: "University Building L4 Access Switch Hard Down",
    severity: "critical",
    status: "active",
    createdAt: minutesAgo(3, 15),
    rootCauseDeviceId: "sw-nub-4-01",
    rootCauseHostname: "nub-l4-acc-01",
    affectedDeviceIds: ["sw-nub-4-01", "sw-nub-g-01"],
    affectedHostnames: ["nub-l4-acc-01", "nub-g-dist-01"],
    affectedBuildingCodes: ["nub"],
    suppressedChildIds: [],
    suppressedChildHostnames: [],
    deterministicSummary:
      "ICMP 100% loss (3/3 misses, Hard Down) on nub-l4-acc-01 (10.10.3.14). Upstream port XGigabitEthernet0/0/2 on nub-g-dist-01 reports PHY DOWN (loss of signal) and LLDP neighbor aged out.",
    interfaceErrorsSummary: "nub-g-dist-01 XGigabitEthernet0/0/2 PHY DOWN · 0 CRC before signal drop",
    aiHypothesis:
      "Physical fiber uplink interruption or SFP+ transceiver failure on the NUB-GMDF-01 to NUB-4MDF-01 riser link (or local power loss in NUB Level 4 closet).",
    confidence: 94,
    suggestedChecks: [
      {
        command: "display interface XGigabitEthernet0/0/2",
        purpose: "Inspect optical Rx/Tx dBm and last physical down reason on upstream distribution switch",
        targetHostname: "nub-g-dist-01",
      },
      {
        command: "display transceiver diagnosis interface XGigabitEthernet0/0/2",
        purpose: "Verify SFP+ DOM power levels and temperature for fiber cut vs module fault",
        targetHostname: "nub-g-dist-01",
      },
      {
        command: "display logbuffer | include 0/0/2",
        purpose: "Confirm exact timestamp and hardware alarm sequence prior to link drop",
        targetHostname: "nub-g-dist-01",
      },
    ],
    remediationPlaceholder: {
      command: "interface XGigabitEthernet0/0/2 ; shutdown ; undo shutdown",
      undoCommand: "undo shutdown",
      description: "Bounce upstream fiber port after physical patch / UPS inspection",
      phase3Locked: true,
    },
  },
  {
    id: "inc-2026-002",
    title: "South Building L2 Distribution Uplink Jitter & CRC Burst",
    severity: "warning",
    status: "investigating",
    createdAt: minutesAgo(6, 40),
    rootCauseDeviceId: "sw-sb-2-01",
    rootCauseHostname: "sb-l2-dist-01",
    affectedDeviceIds: ["sw-sb-2-01", "sw-sb-g-01"],
    affectedHostnames: ["sb-l2-dist-01", "sb-g-core-01"],
    affectedBuildingCodes: ["sb"],
    suppressedChildIds: [],
    suppressedChildHostnames: [],
    deterministicSummary:
      "ICMP RTT on sb-l2-dist-01 rose to 148.4 ms (12% loss, Hard 3/3). Read-only SSH `show interface 1/1/1` logged 1,428 CRC/FCS errors and 1,690 input errors on the 10G-LR uplink.",
    interfaceErrorsSummary: "sb-l2-dist-01 1/1/1: 1,428 CRC errors, 1,690 input errors · Rx -13.9 dBm",
    aiHypothesis:
      "Degraded 10G-LR fiber patch cord or contaminated LC connector on SB-2IDF-01 uplink 1/1/1 causing frame retransmissions and control-plane ICMP drops.",
    confidence: 89,
    suggestedChecks: [
      {
        command: "show interface 1/1/1 transceiver",
        purpose: "Check DOM Rx optical power and bias current against SFP+ thresholds",
        targetHostname: "sb-l2-dist-01",
      },
      {
        command: "display transceiver interface 10GE1/0/2 verbose",
        purpose: "Compare remote core optical Tx/Rx levels on sb-g-core-01",
        targetHostname: "sb-g-core-01",
      },
    ],
    remediationPlaceholder: {
      command: "interface 1/1/1 ; flow-control off",
      undoCommand: "interface 1/1/1 ; flow-control rxtx",
      description: "Disable asymmetric pause frames if optical cleaning restores link margin",
      phase3Locked: true,
    },
  },
  {
    id: "inc-2026-003",
    title: "East Building LG Access Switch Flapping & Duplex Errors",
    severity: "warning",
    status: "active",
    createdAt: minutesAgo(9, 10),
    rootCauseDeviceId: "sw-eb-lg-02",
    rootCauseHostname: "eb-lg-acc-02",
    affectedDeviceIds: ["sw-eb-lg-02"],
    affectedHostnames: ["eb-lg-acc-02"],
    affectedBuildingCodes: ["eb"],
    suppressedChildIds: [],
    suppressedChildHostnames: [],
    deterministicSummary:
      "eb-lg-acc-02 is in Soft Degraded (2/3) & Flapping state (68.2 ms RTT, 4% loss). SSH CLI shows 78% control-plane CPU, 486 CRC errors on half-duplex 100M port 1/1/8, and loop-guard trip on 1/1/9.",
    interfaceErrorsSummary: "eb-lg-acc-02 1/1/8: 486 CRC / 912 input errors (100M-half) · 1/1/9 err-disabled",
    aiHypothesis:
      "Speed/duplex mismatch on AV rack endpoint combined with broadcast punting from port 1/1/8 saturating the switch management CPU.",
    confidence: 86,
    suggestedChecks: [
      {
        command: "show interface 1/1/8",
        purpose: "Confirm late collisions, runts, and duplex negotiation state",
        targetHostname: "eb-lg-acc-02",
      },
      {
        command: "show cpu-utilization",
        purpose: "Identify top control-plane processes driving 78% CPU load",
        targetHostname: "eb-lg-acc-02",
      },
    ],
    remediationPlaceholder: {
      command: "interface 1/1/8 ; speed auto ; duplex auto",
      undoCommand: "interface 1/1/8 ; speed 100-half",
      description: "Reset port 1/1/8 negotiation after coordinating with AV rack owner",
      phase3Locked: true,
    },
  },
];

export const MOCK_STATE_CHANGES: StateChangeEvent[] = [
  {
    id: "ev-01",
    timestamp: minutesAgo(1, 10),
    deviceId: "sw-sb-2-01",
    hostname: "sb-l2-dist-01",
    buildingCode: "sb",
    building: "South Building",
    floor: "2",
    previousStatus: "degraded",
    newStatus: "degraded",
    stateType: "hard",
    retryCount: "3/3",
    isFlapping: false,
    latencyMs: 148.4,
    packetLossPct: 12,
    message: "ICMP RTT 148.4 ms (12% loss) · CRC burst +310 frames on 1/1/1",
  },
  {
    id: "ev-02",
    timestamp: minutesAgo(3, 15),
    deviceId: "sw-nub-4-01",
    hostname: "nub-l4-acc-01",
    buildingCode: "nub",
    building: "University Building",
    floor: "4",
    previousStatus: "up",
    newStatus: "down",
    stateType: "hard",
    retryCount: "3/3",
    isFlapping: false,
    latencyMs: null,
    packetLossPct: 100,
    message: "Hard Down (3/3 ICMP misses) · Event SSH triggered on upstream XGigabitEthernet0/0/2 PHY DOWN",
  },
  {
    id: "ev-03",
    timestamp: minutesAgo(9, 10),
    deviceId: "sw-eb-lg-02",
    hostname: "eb-lg-acc-02",
    buildingCode: "eb",
    building: "East Building",
    floor: "LG",
    previousStatus: "up",
    newStatus: "degraded",
    stateType: "soft",
    retryCount: "2/3",
    isFlapping: true,
    latencyMs: 68.2,
    packetLossPct: 4,
    message: "Soft Degraded (2/3) & Flapping · 68.2 ms (4% loss), CPU 78%, 1/1/8 duplex errors",
  },
  {
    id: "ev-04",
    timestamp: minutesAgo(11, 2),
    deviceId: "sw-sb-2-01",
    hostname: "sb-l2-dist-01",
    buildingCode: "sb",
    building: "South Building",
    floor: "2",
    previousStatus: "up",
    newStatus: "degraded",
    stateType: "soft",
    retryCount: "1/3",
    isFlapping: false,
    latencyMs: 129.0,
    packetLossPct: 8,
    message: "State transition UP → SOFT DEGRADED (1/3) · Low optical Rx (-13.9 dBm) on 1/1/1",
  },
  {
    id: "ev-05",
    timestamp: minutesAgo(42, 0),
    deviceId: "sw-nb-1-01",
    hostname: "nb-1-acc-01",
    buildingCode: "nb",
    building: "North Building",
    floor: "1",
    previousStatus: "degraded",
    newStatus: "up",
    stateType: "hard",
    isFlapping: false,
    latencyMs: 2.3,
    packetLossPct: 0,
    message: "Recovered to UP · RTT normalized to 2.3 ms (0% loss)",
  },
];

export const MOCK_COLLECTORS: CollectorComponent[] = [
  {
    id: "col-gateway",
    name: "Optional AI Gateway",
    hardwareOrMode: "Offline (Standalone Mode)",
    phase: "gateway",
    state: "disabled",
    detail: "Optional local inference (Mac Studio M5 Max or Desktop PC); standalone monitoring runs deterministically",
  },
  {
    id: "col-phase1",
    name: "Phase 1: ICMP + Read-Only SSH",
    hardwareOrMode: "ICMP 30s · SSH 10–15m (staggered)",
    phase: "phase1",
    state: "active",
    intervalLabel: "30s / 10–15m",
    detail: "30–60s ICMP reachability + staggered read-only show/display CLI & 1–6h inventory",
  },
  {
    id: "col-phase2",
    name: "Phase 2: Passive Syslog / Trap Feed",
    hardwareOrMode: "Disabled / Placeholder",
    phase: "phase2",
    state: "disabled",
    detail: "Awaiting central syslog and passive trap forwarder activation",
  },
  {
    id: "col-phase3",
    name: "Phase 3: Human-in-the-Loop Remediation",
    hardwareOrMode: "Locked / Placeholder",
    phase: "phase3",
    state: "locked",
    detail: "Write-back execution disabled; requires explicit engineer approval",
  },
];
