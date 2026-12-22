import net from "node:net";

export type SwitchVendor = "cisco_iosxe" | "huawei_vrp" | "aruba_aoscx" | "dell_os10" | "nokia_srl" | "linux";

export type ReadOnlyActionId =
  | "show_version"
  | "show_interfaces_status"
  | "show_interface_detail"
  | "show_interface_counters"
  | "show_lldp_neighbors"
  | "show_vlan_brief"
  | "show_mac_table"
  | "show_running_config"
  | "show_bgp_summary"
  | "show_recent_logs";

export interface ReadOnlyActionSpec {
  id: ReadOnlyActionId;
  label: string;
  description: string;
  params: Array<{
    name: "iface" | "vlanId" | "lines" | "ip";
    label: string;
    required: boolean;
    placeholder: string;
  }>;
  templates: Record<SwitchVendor, string>;
}

const IFACE_RE = /^[A-Za-z][A-Za-z0-9\-/\.]{0,31}$/;
const DANGEROUS_CHAR_RE = /[;|&$`<>'"\\\r\n\0]/;
const FORBIDDEN_KEYWORD_RE = /\b(?:conf(?:ig(?:ure)?)?|reload|reboot|write|erase|delete|copy|format|shutdown|no\s+shutdown|reset|system-view|save|commit)\b/i;

export const READ_ONLY_ACTION_CATALOG: ReadOnlyActionSpec[] = [
  {
    id: "show_version",
    label: "System Version",
    description: "Read OS version, uptime, and hardware chassis summary.",
    params: [],
    templates: {
      cisco_iosxe: "show version",
      huawei_vrp: "display version",
      aruba_aoscx: "show version",
      dell_os10: "show version",
      nokia_srl: "show version",
      linux: "cat /etc/os-release",
    },
  },
  {
    id: "show_interfaces_status",
    label: "Interfaces Status",
    description: "List link state, speed, duplex, and VLAN summary across all ports.",
    params: [],
    templates: {
      cisco_iosxe: "show interfaces status",
      huawei_vrp: "display interface brief",
      aruba_aoscx: "show interface brief",
      dell_os10: "show interface status",
      nokia_srl: "show interface brief",
      linux: "ip -br link",
    },
  },
  {
    id: "show_interface_detail",
    label: "Interface Detail",
    description: "Inspect full operational state and optics/MTU for a single interface.",
    params: [
      {
        name: "iface",
        label: "Interface",
        required: true,
        placeholder: "Gi1/0/1",
      },
    ],
    templates: {
      cisco_iosxe: "show interfaces {iface}",
      huawei_vrp: "display interface {iface}",
      aruba_aoscx: "show interface {iface}",
      dell_os10: "show interface {iface}",
      nokia_srl: "show interface {iface}",
      linux: "ip -s link show {iface}",
    },
  },
  {
    id: "show_interface_counters",
    label: "Interface Error Counters",
    description: "Read CRC, input/output errors, drops, and runts on a port.",
    params: [
      {
        name: "iface",
        label: "Interface",
        required: true,
        placeholder: "Te1/1/4",
      },
    ],
    templates: {
      cisco_iosxe: "show interfaces {iface} counters errors",
      huawei_vrp: "display interface {iface}",
      aruba_aoscx: "show interface {iface} error-statistics",
      dell_os10: "show interface {iface}",
      nokia_srl: "info from state interface {iface} statistics",
      linux: "ip -s link show {iface}",
    },
  },
  {
    id: "show_lldp_neighbors",
    label: "LLDP Neighbors",
    description: "Discover adjacent switches, routers, and access points.",
    params: [],
    templates: {
      cisco_iosxe: "show lldp neighbors detail",
      huawei_vrp: "display lldp neighbor",
      aruba_aoscx: "show lldp neighbor-info",
      dell_os10: "show lldp neighbors detail",
      nokia_srl: "show system lldp neighbor",
      linux: "lldpcli show neighbors",
    },
  },
  {
    id: "show_vlan_brief",
    label: "VLAN Brief",
    description: "Read VLAN IDs, names, and assigned ports.",
    params: [
      {
        name: "vlanId",
        label: "VLAN ID (optional)",
        required: false,
        placeholder: "100",
      },
    ],
    templates: {
      cisco_iosxe: "show vlan brief",
      huawei_vrp: "display vlan summary",
      aruba_aoscx: "show vlan",
      dell_os10: "show vlan",
      nokia_srl: "show network-instance summary",
      linux: "bridge vlan show",
    },
  },
  {
    id: "show_mac_table",
    label: "MAC Address Table",
    description: "Inspect learned MAC entries (optionally scoped to a VLAN).",
    params: [
      {
        name: "vlanId",
        label: "VLAN ID (optional)",
        required: false,
        placeholder: "20",
      },
    ],
    templates: {
      cisco_iosxe: "show mac address-table",
      huawei_vrp: "display mac-address",
      aruba_aoscx: "show mac-address-table",
      dell_os10: "show mac address-table",
      nokia_srl: "show network-instance * bridge-table mac-table all",
      linux: "bridge fdb show",
    },
  },
  {
    id: "show_running_config",
    label: "Running Config (Sanitized Before AI)",
    description: "Retrieve active running configuration strictly in read-only mode.",
    params: [],
    templates: {
      cisco_iosxe: "show running-config",
      huawei_vrp: "display current-configuration",
      aruba_aoscx: "show running-config",
      dell_os10: "show running-configuration",
      nokia_srl: "info",
      linux: "ip -d link",
    },
  },
  {
    id: "show_bgp_summary",
    label: "BGP Neighbor Summary",
    description: "Check BGP peer states and prefix counts (optionally for one peer IP).",
    params: [
      {
        name: "ip",
        label: "Peer IP (optional)",
        required: false,
        placeholder: "10.10.0.1",
      },
    ],
    templates: {
      cisco_iosxe: "show ip bgp summary",
      huawei_vrp: "display bgp peer",
      aruba_aoscx: "show bgp ipv4 unicast summary",
      dell_os10: "show ip bgp summary",
      nokia_srl: "show network-instance * protocols bgp neighbor",
      linux: "ip route",
    },
  },
  {
    id: "show_recent_logs",
    label: "Recent Device Logs",
    description: "Read the most recent buffered syslog lines (10–200 lines).",
    params: [
      {
        name: "lines",
        label: "Line Count (10–200)",
        required: false,
        placeholder: "50",
      },
    ],
    templates: {
      cisco_iosxe: "show logging last {lines}",
      huawei_vrp: "display logbuffer size {lines}",
      aruba_aoscx: "show logging -n {lines}",
      dell_os10: "show logging log-file",
      nokia_srl: "show system logging buffer messages",
      linux: "lldpcli show statistics",
    },
  },
];

const ACTION_MAP = new Map<string, ReadOnlyActionSpec>(
  READ_ONLY_ACTION_CATALOG.map((spec) => [spec.id, spec]),
);

// Commands come from the catalog above; this only catches a bad catalog edit
const READ_PREFIX_RE = /^(?:(?:show|display|info|lldpcli show|ip|bridge) |info$|cat \/etc\/os-release$)/;

const VENDORS = new Set<SwitchVendor>(["cisco_iosxe", "huawei_vrp", "aruba_aoscx", "dell_os10", "nokia_srl", "linux"]);

export function asVendor(raw: unknown): SwitchVendor {
  return VENDORS.has(raw as SwitchVendor) ? (raw as SwitchVendor) : "cisco_iosxe";
}

export type CommandBuildResult =
  | { ok: true; command: string; readOnly: true; vendor: SwitchVendor; action: ReadOnlyActionId }
  | { ok: false; error: string };

export function validateIfaceParam(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "Interface name must be a string." };
  }
  const value = raw.trim();
  if (!value) return { ok: false, error: "Interface name is required." };
  if (DANGEROUS_CHAR_RE.test(value) || value.includes("..") || /\s/.test(value)) {
    return { ok: false, error: "Interface contains disallowed characters." };
  }
  if (FORBIDDEN_KEYWORD_RE.test(value)) {
    return { ok: false, error: "Interface contains a forbidden CLI keyword." };
  }
  if (!IFACE_RE.test(value)) {
    return {
      ok: false,
      error: "Interface must match ^[A-Za-z][A-Za-z0-9-/\\.]{0,31}$ (e.g. Gi1/0/1 or Te1/1/4).",
    };
  }
  return { ok: true, value };
}

export function validateVlanParam(raw: unknown): { ok: true; value: number } | { ok: false; error: string } {
  const n = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isInteger(n) || String(n) !== String(raw ?? "").trim().replace(/^0+(?=\d)/, "")) {
    if (!Number.isInteger(n)) {
      return { ok: false, error: "VLAN ID must be an integer between 1 and 4094." };
    }
  }
  if (n < 1 || n > 4094) {
    return { ok: false, error: "VLAN ID must be between 1 and 4094." };
  }
  return { ok: true, value: n };
}

export function validateLinesParam(raw: unknown): { ok: true; value: number } | { ok: false; error: string } {
  const n = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isInteger(n) || n < 10 || n > 200) {
    return { ok: false, error: "Line count must be an integer between 10 and 200." };
  }
  return { ok: true, value: n };
}

export function validateIpParam(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== "string") {
    return { ok: false, error: "IP address must be a string." };
  }
  const value = raw.trim();
  if (DANGEROUS_CHAR_RE.test(value) || /\s/.test(value)) {
    return { ok: false, error: "IP address contains disallowed characters." };
  }
  if (net.isIP(value) === 0) {
    return { ok: false, error: "IP address must be a valid IPv4 or IPv6 literal." };
  }
  return { ok: true, value };
}

export function buildReadOnlyCommand(
  vendor: string,
  action: string,
  params: Record<string, unknown> = {},
): CommandBuildResult {
  if (!VENDORS.has(vendor as SwitchVendor)) {
    return { ok: false, error: "Unsupported switch vendor." };
  }
  const spec = ACTION_MAP.get(action);
  if (!spec) {
    return { ok: false, error: "Unknown or disallowed diagnostic action." };
  }

  // Reject any unexpected keys that might attempt injection
  const allowedParamNames = new Set(spec.params.map((p) => p.name));
  for (const k of Object.keys(params)) {
    if (!allowedParamNames.has(k as "iface" | "vlanId" | "lines" | "ip")) {
      return { ok: false, error: `Unexpected parameter "${k}".` };
    }
  }

  const v = vendor as SwitchVendor;
  let command = spec.templates[v];

  // Action-specific vetted parameter handling
  if (action === "show_interface_detail" || action === "show_interface_counters") {
    const check = validateIfaceParam(params.iface);
    if (!check.ok) return { ok: false, error: check.error };
    command = command.replace("{iface}", check.value);
  } else if (action === "show_vlan_brief") {
    if (v !== "nokia_srl" && v !== "linux" && params.vlanId !== undefined && String(params.vlanId).trim() !== "") {
      const check = validateVlanParam(params.vlanId);
      if (!check.ok) return { ok: false, error: check.error };
      command =
        v === "cisco_iosxe"
          ? `show vlan id ${check.value}`
          : v === "huawei_vrp"
            ? `display vlan ${check.value}`
            : `show vlan ${check.value}`;
    }
  } else if (action === "show_mac_table") {
    if (v !== "nokia_srl" && v !== "linux" && params.vlanId !== undefined && String(params.vlanId).trim() !== "") {
      const check = validateVlanParam(params.vlanId);
      if (!check.ok) return { ok: false, error: check.error };
      command =
        v === "cisco_iosxe" || v === "dell_os10"
          ? `show mac address-table vlan ${check.value}`
          : v === "huawei_vrp"
            ? `display mac-address vlan ${check.value}`
            : `show mac-address-table vlan ${check.value}`;
    }
  } else if (action === "show_bgp_summary") {
    if (v !== "nokia_srl" && v !== "linux" && params.ip !== undefined && String(params.ip).trim() !== "") {
      const check = validateIpParam(params.ip);
      if (!check.ok) return { ok: false, error: check.error };
      command =
        v === "cisco_iosxe" || v === "dell_os10"
          ? `show ip bgp neighbors ${check.value}`
          : v === "huawei_vrp"
            ? `display bgp peer ${check.value} verbose`
            : `show bgp ipv4 unicast neighbors ${check.value}`;
    }
  } else if (action === "show_recent_logs") {
    const rawLines =
      params.lines !== undefined && String(params.lines).trim() !== "" ? params.lines : 50;
    const check = validateLinesParam(rawLines);
    if (!check.ok) return { ok: false, error: check.error };
    command = command.replace("{lines}", String(check.value));
  }

  // Final defense-in-depth verification on the assembled command string
  // ("running-config" is a read; its "config" part must not trip the keyword check)
  if (
    !READ_PREFIX_RE.test(command) ||
    DANGEROUS_CHAR_RE.test(command) ||
    FORBIDDEN_KEYWORD_RE.test(command.replace("running-config", ""))
  ) {
    return { ok: false, error: "Generated command failed safety validation." };
  }

  return {
    ok: true,
    command,
    readOnly: true,
    vendor: v,
    action: spec.id,
  };
}
