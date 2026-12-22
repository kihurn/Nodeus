/**
 * First-time setup of a switch over its console port. Fixed templates, no AI: every switch of a
 * kind comes out the same, and it works with no network.
 *
 * Huawei VRP (S series, V200R) only for now. Tested against lab/sim/vrp.mjs, not yet on hardware.
 */
export interface StagingInput {
  hostname: string;
  building: string;
  floor: string;
  mgmtVlan: number;
  mgmtIp: string;
  mgmtMask: string;
  gateway: string;
  uplinkPort: string;
  /** First and last access port, e.g. 1 and 24 on GigabitEthernet0/0/ */
  accessFrom: number;
  accessTo: number;
  preset: string;
  accessVlan: number;
  adminUser: string;
  adminPassword: string;
}

export interface Preset {
  id: string;
  label: string;
  hint: string;
  vlan: number;
  /** Extra lines on every access port */
  portLines: string[];
}

export const PRESETS: Preset[] = [
  { id: "office", label: "Office", hint: "Staff PCs and phones", vlan: 10, portLines: ["stp edged-port enable"] },
  {
    id: "public",
    label: "Public area",
    hint: "Students and visitors; ports cannot talk to each other",
    vlan: 20,
    portLines: ["stp edged-port enable", "port-isolate enable group 1"],
  },
  { id: "ap", label: "Wi-Fi access points", hint: "Ports feed access points", vlan: 30, portLines: ["stp edged-port enable"] },
  { id: "lab", label: "Lab or test", hint: "Kept apart from everything else", vlan: 90, portLines: ["stp edged-port enable"] },
];

const NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{1,61}$/;
const PORT_RE = /^(?:GigabitEthernet|XGigabitEthernet|MultiGE)\d{1,2}\/\d{1,2}\/\d{1,3}$/;

export function ipToNumber(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.some((p) => p > 255) ? null : parts.reduce((n, p) => n * 256 + p, 0);
}

/** Every problem with the form, in plain words. Empty = good to go. */
export function checkStaging(s: StagingInput): string[] {
  const bad: string[] = [];
  const vlan = (v: number) => Number.isInteger(v) && v >= 2 && v <= 4094;
  if (!NAME_RE.test(s.hostname)) bad.push("Name: letters, digits, - and _ only, starting with a letter.");
  if (!vlan(s.mgmtVlan)) bad.push("Management VLAN must be 2 to 4094.");
  if (!vlan(s.accessVlan)) bad.push("Port VLAN must be 2 to 4094.");
  if (s.mgmtVlan === s.accessVlan) bad.push("Ports must not be in the management VLAN.");
  const [ip, mask, gw] = [s.mgmtIp, s.mgmtMask, s.gateway].map(ipToNumber);
  if (ip === null) bad.push("Management address is not a valid IPv4 address.");
  const size = mask === null ? 0 : 2 ** 32 - mask;
  if (mask === null || size < 4 || size > 2 ** 24 || Math.log2(size) % 1 !== 0) {
    bad.push("Subnet mask is not valid (example: 255.255.255.0).");
  } else if (ip !== null) {
    const net = Math.floor(ip / size);
    if (ip % size === 0 || ip % size === size - 1) bad.push("Management address is the network or broadcast address.");
    if (gw === null) bad.push("Gateway is not a valid IPv4 address.");
    else if (Math.floor(gw / size) !== net) bad.push("Gateway is not in the same subnet as the management address.");
    else if (gw === ip) bad.push("Gateway and management address are the same.");
  }
  if (!PORT_RE.test(s.uplinkPort)) bad.push("Uplink port: write it in full, for example GigabitEthernet0/0/24.");
  if (!(s.accessFrom >= 1 && s.accessTo >= s.accessFrom && s.accessTo <= 48)) bad.push("Access ports must be a range within 1 to 48.");
  const up = /^GigabitEthernet0\/0\/(\d+)$/.exec(s.uplinkPort);
  if (up && Number(up[1]) >= s.accessFrom && Number(up[1]) <= s.accessTo) bad.push("The uplink port is inside the access port range.");
  if (!PRESETS.some((p) => p.id === s.preset)) bad.push("Choose what the switch is for.");
  if (!NAME_RE.test(s.adminUser) || s.adminUser === "nodeus_ro") bad.push("Admin user name is not valid.");
  if (!passwordOk(s.adminPassword)) {
    bad.push("Admin password: 12 or more characters with upper case, lower case and a digit, no spaces or ?.");
  }
  return bad;
}

/** What VRP itself accepts: 8+ characters of two kinds. It reads "?" as help and a space as the end. */
export const vrpAcceptsPassword = (p: string) =>
  p.length >= 8 && p.length <= 64 && /^[\x21-\x7e]+$/.test(p) && !p.includes("?") &&
  [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) => kind.test(p)).length >= 2;

/** Stricter for the account that may change the switch */
export const passwordOk = (p: string) =>
  p.length >= 12 && vrpAcceptsPassword(p) && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);

export interface StagingPlan {
  commands: string[];
  /** Lines that must appear in the running config afterwards */
  verify: string[];
}

export function buildStagingPlan(
  s: StagingInput,
  reader: { username: string; password: string } | null,
): StagingPlan {
  const preset = PRESETS.find((p) => p.id === s.preset)!;
  const users = [{ name: s.adminUser, password: s.adminPassword, level: 15 }];
  // The collector's account may look, not change: level 1, plus reading the config for backups
  if (reader) users.push({ name: reader.username, password: reader.password, level: 1 });
  const commands = [
    "system-view",
    `sysname ${s.hostname}`,
    `vlan batch ${s.mgmtVlan} ${s.accessVlan}`,
    `interface Vlanif${s.mgmtVlan}`,
    "description management",
    `ip address ${s.mgmtIp} ${s.mgmtMask}`,
    "quit",
    `ip route-static 0.0.0.0 0.0.0.0 ${s.gateway}`,
    `interface ${s.uplinkPort}`,
    "description uplink",
    "port link-type trunk",
    `port trunk allow-pass vlan ${s.mgmtVlan} ${s.accessVlan}`,
    "undo port trunk allow-pass vlan 1",
    "quit",
    "port-group access",
    `group-member GigabitEthernet0/0/${s.accessFrom} to GigabitEthernet0/0/${s.accessTo}`,
    "port link-type access",
    `port default vlan ${s.accessVlan}`,
    ...preset.portLines,
    "quit",
    "lldp enable",
    ...(reader ? ["command-privilege level 1 view shell display current-configuration"] : []),
    "aaa",
    ...users.flatMap((u) => [
      `local-user ${u.name} password irreversible-cipher ${u.password}`,
      `local-user ${u.name} privilege level ${u.level}`,
      `local-user ${u.name} service-type ssh${u.level === 15 ? " terminal" : ""}`,
    ]),
    "quit",
    "rsa local-key-pair create",
    "stelnet server enable",
    ...users.flatMap((u) => [
      `ssh user ${u.name} authentication-type password`,
      `ssh user ${u.name} service-type stelnet`,
    ]),
    "user-interface vty 0 4",
    "authentication-mode aaa",
    "protocol inbound ssh",
    "quit",
    "user-interface console 0",
    "authentication-mode aaa",
    "quit",
    "return",
  ];
  return {
    commands,
    verify: [
      `sysname ${s.hostname}`,
      `ip address ${s.mgmtIp} ${s.mgmtMask}`,
      `ip route-static 0.0.0.0 0.0.0.0 ${s.gateway}`,
      `port trunk allow-pass vlan ${s.mgmtVlan} ${s.accessVlan}`,
      `port default vlan ${s.accessVlan}`,
      "stelnet server enable",
      "lldp enable",
    ],
  };
}

export const maskSecrets = (line: string) => line.replace(/(irreversible-cipher) \S+/, "$1 ********");

/** What a new switch says about itself */
export function readIdentity(version: string, esn: string) {
  return {
    model: /HUAWEI (\S+)(?: Routing Switch)? uptime/i.exec(version)?.[1] ?? null,
    osVersion: /\((\S+ )?(V\d+R\d+\w*)\)/.exec(version)?.[2] ?? null,
    serial: /ESN[^:]*:\s*(\S+)/i.exec(esn)?.[1] ?? null,
  };
}
