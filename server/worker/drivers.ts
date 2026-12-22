import { readIdentity } from "../../src/shared/staging.js";
import type { SwitchVendor } from "../ssh-guard.js";
import type { SshConnection } from "./ssh.js";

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

export const readVrpFacts: FactReader = async (ssh) => {
  const sh = await ssh.shell(VRP_PROMPT);
  const banner = await sh.read(8_000).catch(() => "");
  const hostname = /<([\w.-]+)>\s*$/.exec(banner)?.[1];
  if (!hostname) return null;
  await sh.run("screen-length 0 temporary");
  const version = vrpOutput(await sh.run("display version"));
  if (!/Versatile Routing Platform/i.test(version)) return null;
  const id = readIdentity(version, vrpOutput(await sh.run("display esn")));
  const brief = vrpOutput(await sh.run("display interface brief"));
  const lldp = vrpOutput(await sh.run("display lldp neighbor brief"));
  return {
    vendor: "huawei_vrp",
    hostname,
    model: id.model,
    serial: id.serial,
    osVersion: id.osVersion,
    interfaces: [...brief.matchAll(/^\s*((?:\w*GigabitEthernet|MultiGE|\w*GE|Vlanif|Eth-Trunk|MEth)[\d/]+)\s+(\*?\w+)\s+\S+\s+\S+\s+\S+\s+(\d+)/gm)].map(
      (m) => ({ name: m[1], up: m[2] === "up", description: "", speed: "", errors: Number(m[3]) }),
    ),
    neighbors: [...lldp.matchAll(/^(\S+\d)\s+(\S+)\s+(\S+)\s+\d+\s*$/gm)].map((m) => ({
      localPort: m[1],
      name: m[2],
      remotePort: m[3],
      ip: null,
    })),
  };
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
  nokia_srl: readSrlFacts,
  linux: readLinuxFacts,
  huawei_vrp: readVrpFacts,
};

export async function readFacts(ssh: SshConnection, vendor?: SwitchVendor): Promise<DeviceFacts> {
  const known = vendor && READERS[vendor];
  for (const read of known ? [known] : Object.values(READERS)) {
    const facts = await read(ssh).catch((err: unknown) => {
      if (known) throw err;
      return null; // this brand does not understand that brand's way of asking
    });
    if (facts?.hostname) return facts;
  }
  throw new Error("Logged in, but Nodeus cannot read this switch brand yet. It is watched by ping only.");
}
