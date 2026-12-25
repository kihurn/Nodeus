import { readIdentity } from "../../src/shared/staging.js";
import type { SwitchVendor } from "../ssh-guard.js";
import type { ShellSession, SshConnection } from "./ssh.js";

export interface DeviceFacts {
  vendor: SwitchVendor;
  hostname: string;
  model: string | null;
  serial: string | null;
  osVersion: string | null;
  interfaces: Array<{ name: string; up: boolean; description: string; speed: string; errors: number }>;
  neighbors: Array<{ localPort: string; name: string; remotePort: string; ip: string | null }>;
}

/** Reads facts with read-only commands. Returns null when the device is not this vendor. */
type FactReader = (ssh: SshConnection) => Promise<DeviceFacts | null>;

function parseJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  try {
    return JSON.parse(text.slice(start)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const list = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? (v as Array<Record<string, unknown>>) : v ? [v as Record<string, unknown>] : [];
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export const readSrlFacts: FactReader = async (ssh) => {
  const version = parseJson((await ssh.exec("show version | as json")).output);
  const info = version?.["basic system info"] as Record<string, unknown> | undefined;
  if (!info) return null;
  const ifaces = parseJson(
    (await ssh.exec("info from state interface * | filter fields oper-state description ethernet/port-speed statistics/in-error-packets | as json"))
      .output,
  );
  const lldp = parseJson(
    (await ssh.exec("info from state system lldp interface * neighbor * | as json")).output,
  );
  const lldpRoot = ((lldp?.system as Record<string, unknown> | undefined)?.lldp ?? lldp ?? {}) as Record<
    string,
    unknown
  >;
  return {
    vendor: "nokia_srl",
    hostname: str(info["Hostname"]),
    model: str(info["Chassis Type"]) || null,
    serial: str(info["Serial Number"]) || null,
    osVersion: str(info["Software Version"]) || null,
    interfaces: list(ifaces?.interface).map((i) => ({
      name: str(i.name),
      up: i["oper-state"] === "up",
      description: str(i.description),
      speed: str((i.ethernet as Record<string, unknown> | undefined)?.["port-speed"]),
      errors: Number((i.statistics as Record<string, unknown> | undefined)?.["in-error-packets"] ?? 0),
    })),
    neighbors: list(lldpRoot.interface).flatMap((i) =>
      list(i.neighbor).map((n) => ({
        localPort: str(i.name),
        name: str(n["system-name"]),
        remotePort: str(n["port-id"]),
        ip: str(list(n["management-address"])[0]?.address) || null,
      })),
    ),
  };
};

/** Switches that run plain Linux with lldpd (the lab ones, Cumulus-style devices). */
export const readLinuxFacts: FactReader = async (ssh) => {
  const uname = (await ssh.exec("uname -sn")).output.trim();
  if (!uname.startsWith("Linux ")) return null;
  const release = (await ssh.exec("cat /etc/os-release")).output;
  const links = (await ssh.exec("ip -j -s link")).output;
  const lldp = parseJson((await ssh.exec("/usr/sbin/lldpcli show neighbors -f json")).output);
  let ports: Array<Record<string, unknown>> = [];
  try {
    ports = JSON.parse(links) as Array<Record<string, unknown>>;
  } catch {
    // no iproute2 JSON: leave the port list empty
  }
  return {
    vendor: "linux",
    hostname: uname.slice("Linux ".length),
    model: null,
    serial: null,
    osVersion: /^PRETTY_NAME="?([^"\n]+)/m.exec(release)?.[1] ?? null,
    interfaces: ports
      .filter((p) => /^(eth|swp|en)/.test(str(p.ifname)))
      .map((p) => ({
        name: str(p.ifname),
        up: p.operstate === "UP",
        description: str(p.ifalias),
        speed: "",
        errors: Number((p.stats64 as { rx?: { errors?: number } } | undefined)?.rx?.errors ?? 0),
      })),
    neighbors: list((lldp?.lldp as Record<string, unknown> | undefined)?.interface).flatMap((entry) =>
      Object.entries(entry).map(([localPort, raw]) => {
        const v = raw as { chassis?: Record<string, Record<string, unknown>>; port?: Record<string, unknown> };
        const [name, chassis] = Object.entries(v.chassis ?? {})[0] ?? ["", {}];
        const ip = chassis["mgmt-ip"];
        return {
          localPort,
          name,
          remotePort: str((v.port?.id as Record<string, unknown> | undefined)?.value),
          ip: str(Array.isArray(ip) ? ip[0] : ip) || null,
        };
      }),
    ),
  };
};

/** Ends with <name> or [name-view]; also matches the questions VRP asks. */
export const VRP_PROMPT = /(?:^|\n)\s*(?:<[\w.-]+>|\[[~*]?[\w./-]+\]|.*\[Y\/N\]:?|.*default = \d+\]:)\s*$/i;

/** Output between the echoed command and the next prompt */
export function vrpOutput(raw: string): string {
  return raw.split("\n").slice(1, -1).join("\n");
}

/** The value after "Name :" on one line of a block */
const field = (block: string, name: string) =>
  new RegExp(`^\\s*${name}\\s*:[ \\t]*(\\S.*?)\\s*$`, "im").exec(block)?.[1] ?? "";

/** "display lldp neighbor": a block per port, in it a block per neighbour */
export function parseVrpNeighbors(text: string): DeviceFacts["neighbors"] {
  return text.split(/^(?=\S+ has \d+ neighbors?(?:\(s\))?)/im).flatMap((port) => {
    const localPort = /^(\S+) has \d+ neighbor/i.exec(port)?.[1];
    if (!localPort) return [];
    return port.split(/^\s*Neighbor index\s*:/im).slice(1).flatMap((block) => {
      const name = field(block, "System name");
      const ip = /^\s*Management address(?: value)?\s*:\s*(\d+\.\d+\.\d+\.\d+)/im.exec(block)?.[1] ?? null;
      return name || ip ? [{ localPort, name, remotePort: field(block, "Port ID"), ip }] : [];
    });
  });
}

async function readVrpFacts(sh: ShellSession, hostname: string): Promise<DeviceFacts | null> {
  await sh.run("screen-length 0 temporary");
  const version = vrpOutput(await sh.run("display version"));
  if (!/Versatile Routing Platform/i.test(version)) return null;
  const id = readIdentity(version, vrpOutput(await sh.run("display esn")));
  const brief = vrpOutput(await sh.run("display interface brief"));
  // The full list gives whole names and addresses; the short one is the fallback
  let neighbors = parseVrpNeighbors(vrpOutput(await sh.run("display lldp neighbor", 60_000)));
  if (!neighbors.length) {
    neighbors = [...vrpOutput(await sh.run("display lldp neighbor brief")).matchAll(/^(\S+\d)\s+(\S+)\s+(\S+)\s+\d+\s*$/gm)].map(
      (m) => ({ localPort: m[1], name: m[2], remotePort: m[3], ip: null }),
    );
  }
  return {
    vendor: "huawei_vrp",
    hostname,
    model: id.model,
    serial: id.serial,
    osVersion: id.osVersion,
    interfaces: [...brief.matchAll(/^\s*((?:\w*GigabitEthernet|MultiGE|\w*GE|Vlanif|Eth-Trunk|MEth)[\d/]+)\s+(\*?\w+)\s+\S+\s+\S+\s+\S+\s+(\d+)/gm)].map(
      (m) => ({ name: m[1], up: m[2] === "up", description: "", speed: "", errors: Number(m[3]) }),
    ),
    neighbors,
  };
}

/** Ends with name# or name>, or asks for a key to show the next page */
const DELL_PROMPT = /(?:^|\n)[\w.-]+[>#]\s*$|--More--[^\n]*$/i;

/** OS9 and OS10: "show lldp neighbors detail" */
export function parseDellNeighbors(text: string): DeviceFacts["neighbors"] {
  const known = (v: string) => (/^not advertised$/i.test(v) ? "" : v);
  return text.split(/^\s*Remote Chassis ID Subtype\s*:/im).slice(1).flatMap((block) => {
    const name = known(field(block, "Remote System Name"));
    const ip = /^\s*Remote Management Address(?: \(IPv4\))?\s*:\s*(\d+\.\d+\.\d+\.\d+)/im.exec(block)?.[1] ?? null;
    return name || ip ? [{ localPort: field(block, "Local Port ID"), name, remotePort: field(block, "Remote Port ID"), ip }] : [];
  });
}

/** OS6 (N-series): "show lldp remote-device detail <port>" */
export function parseDellOs6Neighbors(text: string): DeviceFacts["neighbors"] {
  const localPort = field(text, "Local Interface");
  return text.split(/^\s*Remote Identifier\s*:/im).slice(1).flatMap((block) => {
    const name = field(block, "System Name");
    const ip = /Type:\s*IPv4\s+Address:\s*(\d+\.\d+\.\d+\.\d+)/i.exec(block)?.[1] ?? null;
    return name || ip ? [{ localPort, name, remotePort: field(block, "Port ID"), ip }] : [];
  });
}

async function readDellFacts(sh: ShellSession, hostname: string): Promise<DeviceFacts | null> {
  const ask = async (command: string) => {
    let page = await sh.run(command, 60_000);
    let all = page;
    while (/--More--[^\n]*$/i.test(page)) {
      page = await sh.press(" ", 60_000);
      all = all.replace(/--More--[^\n]*$/i, "") + page;
    }
    // Backspaces wipe the "More" line on a real terminal
    // eslint-disable-next-line no-control-regex
    return vrpOutput(all.replace(/\x08+ *\x08*/g, ""));
  };
  await ask("terminal length 0");
  const version = await ask("show version");
  if (!/\bDell\b/i.test(version)) return null;
  const pick = (re: RegExp) => re.exec(version)?.[1].trim() ?? null;
  const facts = {
    vendor: "dell_os10" as const, // stands for every Dell
    hostname,
    interfaces: [], // shortcut: ports are not read, add when the port list of a Dell is needed
  };
  const os6Model = pick(/^System Model ID\.+\s*(.+)$/m);
  if (!os6Model) {
    return {
      ...facts,
      model: pick(/^System Type:\s*(.+)$/m),
      serial: null,
      osVersion: pick(/^(?:OS Version|Dell Application Software Version):\s*(.+)$/m),
      neighbors: parseDellNeighbors(await ask("show lldp neighbors detail")),
    };
  }
  // OS6 cuts names off in the overview, and shows whole ones per port only
  const neighbors: DeviceFacts["neighbors"] = [];
  const ports = new Set([...(await ask("show lldp remote-device all")).matchAll(/^(\w+(?:\/\d+)+)\s+\d+\s+\S/gm)].map((m) => m[1]));
  for (const port of ports) neighbors.push(...parseDellOs6Neighbors(await ask(`show lldp remote-device detail ${port}`)));
  return {
    ...facts,
    model: os6Model,
    serial: pick(/^Serial Number\.+\s*(.+)$/m),
    osVersion: pick(/^1\s+(\d\S*)/m),
    neighbors,
  };
}

/** Huawei and Dell only offer a prompt, and its shape tells them apart. */
export const readPromptFacts: FactReader = async (ssh) => {
  const sh = await ssh.shell(new RegExp(`${VRP_PROMPT.source}|${DELL_PROMPT.source}`, "i"));
  const banner = await sh.read(8_000).catch(() => "");
  const vrp = /<([\w.-]+)>\s*$/.exec(banner)?.[1];
  if (vrp) {
    sh.prompt = VRP_PROMPT;
    return readVrpFacts(sh, vrp);
  }
  const dell = /(?:^|\n)([\w.-]+)[>#]\s*$/.exec(banner)?.[1];
  if (!dell) return null;
  sh.prompt = DELL_PROMPT;
  return readDellFacts(sh, dell);
};

/** The running config, one setting per line, with the read-only login. */
export async function readConfig(ssh: SshConnection, vendor: SwitchVendor): Promise<string[]> {
  if (vendor === "nokia_srl") return (await ssh.exec("info flat")).output.trimEnd().split("\n");
  if (vendor !== "huawei_vrp") throw new Error("Nodeus cannot read the config of this brand yet.");
  const sh = await ssh.shell(VRP_PROMPT);
  await sh.read();
  await sh.run("screen-length 0 temporary");
  const lines = vrpOutput(await sh.run("display current-configuration", 60_000)).split("\n");
  const error = lines.find((l) => /^\s*Error:/.test(l));
  if (error) throw new Error(`The switch does not let the collector's login read its config (${error.trim()}).`);
  return lines;
}

const READERS: Partial<Record<SwitchVendor, FactReader>> = {
  // First: the others run a command at login, which some of these switches answer by hanging up
  huawei_vrp: readPromptFacts,
  dell_os10: readPromptFacts,
  nokia_srl: readSrlFacts,
  linux: readLinuxFacts,
};

export async function readFacts(ssh: SshConnection, vendor?: SwitchVendor): Promise<DeviceFacts> {
  const known = vendor && READERS[vendor];
  for (const read of known ? [known] : new Set(Object.values(READERS))) {
    const facts = await read(ssh).catch((err: unknown) => {
      if (known) throw err;
      return null; // this brand does not understand that brand's way of asking
    });
    if (facts?.hostname) return facts;
  }
  throw new Error("Logged in, but Nodeus cannot read this switch brand yet. It is watched by ping only.");
}
