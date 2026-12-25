/**
 * Lab only: a small imitation of a Huawei VRP switch, enough to practise console setup and changes.
 * It is NOT real VRP. It proves the Nodeus flow; the commands still need a test on a real switch.
 * No Node imports here, so tests can run it in a browser as a fake serial port too.
 */
export const factoryState = () => ({
  name: "HUAWEI",
  serial: "SIM21980107123",
  sections: { "": ["vlan batch 1"] },
  saved: null,
});

const CONFIG_WORDS =
  /^(vlan|ip|stelnet|ssh|lldp|local-user|port|description|stp|authentication-mode|protocol|user-interface|interface|aaa|shutdown|group-member|port-group|idle-timeout|rsa|undo|info-center|snmp-agent|ntp-service|header|telnet|port-isolate|command-privilege)\b/;

/** "20 21 22 40" becomes "20 to 22 40" */
function shorten(run) {
  const out = [];
  for (const v of run.split(" ").map(Number)) {
    const last = out.at(-1);
    if (last && last[1] === v - 1) last[1] = v;
    else out.push([v, v]);
  }
  return out.map(([a, b]) => (a === b ? a : b === a + 1 ? `${a} ${b}` : `${a} to ${b}`)).join(" ");
}

export class VrpSession {
  /** @param state shared switch state  @param login null on the console, "ok" after an SSH login */
  constructor(state) {
    this.state = state;
    this.view = []; // [] user view, [""] system view, ["", "interface X"] section
    this.ask = null;
    this.group = null;
  }

  prompt() {
    const n = this.state.name;
    if (!this.view.length) return `<${n}>`;
    const sec = this.view[1];
    return sec ? `[${n}-${sec.replace("interface ", "").replace("user-interface ", "ui-").replace(/ /g, "")}]` : `[${n}]`;
  }

  current() {
    const out = ["#", `sysname ${this.state.name}`, "#"];
    for (const [sec, lines] of Object.entries(this.state.sections)) {
      if (sec) out.push(sec);
      out.push(...lines.map((l) => (sec ? ` ${l}` : l)), "#");
    }
    return [...out, "return"];
  }

  /** Feeds one line; returns what the switch prints, ending with the next prompt. */
  line(raw) {
    const cmd = raw.trim();
    if (this.ask) {
      const then = this.ask;
      this.ask = null;
      return then(cmd) + this.prompt();
    }
    const out = this.run(cmd);
    return this.ask ? out : (out ? `${out}\n` : "") + this.prompt();
  }

  error(cmd) {
    return `${" ".repeat(this.prompt().length)}^\nError: Unrecognized command found at '^' position.${cmd ? "" : ""}`;
  }

  run(cmd) {
    const s = this.state;
    if (!cmd || cmd === "#") return "";
    if (/^screen-length 0 temporary$/.test(cmd)) return "Info: The configuration takes effect on the current user terminal interface only.";
    if (/^display /.test(cmd)) return this.display(cmd.slice(8));
    if (cmd === "return") return (this.view = []), "";
    if (cmd === "quit") return this.view.pop(), (this.group = null), "";
    if (!this.view.length) {
      if (cmd === "system-view") return (this.view = [""]), "Enter system view, return user view with Ctrl+Z.";
      if (cmd === "save") {
        this.ask = (a) => (/^y/i.test(a) ? ((s.saved = this.current().join("\n")), "Info: Save the configuration successfully.\n") : "");
        return "The current configuration will be written to the device.\nAre you sure to continue?[Y/N]";
      }
      return this.error(cmd);
    }
    if (/^(undo )?port /.test(cmd) && !/^(undo )?port (link-type|default vlan|trunk (allow-pass|pvid) vlan|hybrid)/.test(cmd)) return this.error(cmd);
    if (!CONFIG_WORDS.test(cmd) && !/^sysname /.test(cmd)) return this.error(cmd);
    if (/^sysname /.test(cmd)) return (s.name = cmd.slice(8)), "";
    if (/^rsa local-key-pair create$/.test(cmd)) {
      this.ask = () => "Generating keys...\n";
      return "The key name will be: Host\nThe range of public key size is (2048 ~ 4096).\nInput the bits in the modulus[default = 2048]:";
    }
    if (/^(interface|user-interface|aaa|port-group)\b/.test(cmd)) {
      const name = cmd.replace(/^interface (GE|GigabitEthernet) ?/, "interface GigabitEthernet").replace(/^interface XGigabitEthernet ?/, "interface XGigabitEthernet");
      this.view = ["", name];
      if (/^port-group group-member /.test(cmd)) return (this.group = []), this.run(cmd.slice(11));
      if (/^port-group/.test(cmd)) this.group = [];
      else s.sections[name] ??= [];
      return "";
    }
    if (/^group-member /.test(cmd) && this.group) {
      const m = /^group-member (\w+?)(\d+\/\d+\/)(\d+) to \w+?\d+\/\d+\/(\d+)$/.exec(cmd.replace(/(Ethernet) /g, "$1"));
      if (!m) return "Error: Wrong parameter.";
      for (let i = Number(m[3]); i <= Number(m[4]); i++) this.group.push(`interface ${m[1]}${m[2]}${i}`);
      return "";
    }
    const vlans = /^(undo )?vlan batch (.+)$/.exec(cmd);
    if (vlans) return this.vlans(vlans[2], Boolean(vlans[1]));
    if (/^vlan \d+$/.test(cmd)) {
      this.vlans(cmd.slice(5), false);
      this.view = ["", cmd];
      s.sections[cmd] ??= [];
      return "";
    }
    const targets = this.group ?? [this.view[1] ?? ""];
    for (const t of targets) this.apply((s.sections[t] ??= []), cmd);
    return /irreversible-cipher|cipher/.test(cmd) ? "Info: Add a new user." : "";
  }

  /** VLANs live on one line, like on a real switch: "vlan batch 1 20 to 22". */
  vlans(text, remove) {
    const list = (t) => [...t.matchAll(/(\d+)(?: to (\d+))?/g)].flatMap(([, a, b]) => Array.from({ length: (b ?? a) - a + 1 }, (_, i) => Number(a) + i));
    const top = this.state.sections[""];
    const at = top.findIndex((l) => l.startsWith("vlan batch"));
    const now = new Set(at < 0 ? [] : list(top[at].slice(10)));
    for (const v of list(text)) {
      now[remove ? "delete" : "add"](v);
      if (remove) delete this.state.sections[`vlan ${v}`];
    }
    const line = `vlan batch ${[...now].sort((a, b) => a - b).join(" ").replace(/(\d+)(?: \d+)+/g, (run) => shorten(run))}`;
    if (at < 0) top.unshift(line);
    else top[at] = line;
    return "";
  }

  apply(lines, cmd) {
    // Lab fault: this description cuts the uplink until it is removed, to practise the automatic undo
    if (cmd === "description simulate-fault") [this.state.neighbor, this.state.lost] = [null, this.state.neighbor];
    if (cmd === "undo description" && this.state.lost) [this.state.neighbor, this.state.lost] = [this.state.lost, null];
    const undo = /^undo (.+)$/.exec(cmd);
    if (undo) {
      const i = lines.findIndex((l) => l === undo[1] || l.startsWith(`${undo[1]} `));
      if (i >= 0) lines.splice(i, 1);
      return;
    }
    const stored = cmd.replace(/((?:irreversible-)?cipher) \S+/, "$1 $$1a$$SIMULATED$$HASHHASHHASHHASH$$");
    // Settings that hold one value replace the old one
    const single = /^(description|port link-type|port default vlan|ip address|ip route-static 0\.0\.0\.0|shutdown)/.exec(cmd)?.[1];
    const i = single ? lines.findIndex((l) => l.startsWith(single)) : lines.indexOf(stored);
    if (i >= 0) lines[i] = stored;
    else lines.push(stored);
  }

  display(what) {
    const s = this.state;
    if (what === "version") {
      return "Huawei Versatile Routing Platform Software\nVRP (R) software, Version 5.170 (S5735 V200R022C00SPC500)\nCopyright (C) 2000-2024 HUAWEI TECH Co., Ltd.\nHUAWEI S5735-L24T4X-A1 Routing Switch uptime is 0 week, 0 day, 0 hour, 4 minutes";
    }
    if (/^(esn|device esn)$/.test(what)) return `ESN of slot 0: ${s.serial}`;
    if (what === "current-configuration") return this.current().join("\n");
    if (what === "interface brief") {
      const up = (n) => (s.sections[`interface ${n}`]?.includes("shutdown") ? "*down" : /0\/0\/(1|24)$|Vlanif/.test(n) ? "up" : "down");
      const names = [
        ...Array.from({ length: 24 }, (_, i) => `GigabitEthernet0/0/${i + 1}`),
        ...Object.keys(s.sections).filter((k) => k.startsWith("interface Vlanif")).map((k) => k.slice(10)),
      ];
      return ["PHY: Physical", "*down: administratively down", "Interface                   PHY   Protocol  InUti OutUti   inErrors  outErrors",
        ...names.map((n) => `${n.padEnd(27)} ${up(n).padEnd(5)} ${up(n).padEnd(9)}    0%     0%          0          0`)].join("\n");
    }
    if (what === "lldp neighbor brief") return s.neighbor ? `Local Intf       Neighbor Dev             Neighbor Intf             Exptime\n${s.neighbor.join("            ")}             101` : "";
    return this.error("");
  }
}
