#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createEncryptedBackup,
  exportKeyEscrow,
  verifyEncryptedBackup,
  verifyKeyEscrow,
} from "../server/ops/backup.js";
import type { ResetUserMfaResult } from "../server/ops/reset-mfa.js";

const DEFAULT_STATE_DIR = path.join(os.homedir(), ".nodeus");
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIN_SECRET_LENGTH = 32;
const MIN_FREE_DISK_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

export interface NodeusConfig {
  mode: "live" | "demo";
  port: number;
  withPresidio: boolean;
  withEgress: boolean;
  bindLanDomain: string | null;
  gatewayImage: string;
  workerImage: string;
}

export interface DoctorCheckResult {
  name: string;
  status: "ok" | "warn" | "fail";
  message: string;
  fix?: string;
}

export interface ComposeRuntime {
  bin: string;
  baseArgs: string[];
  label: string;
}

export interface InitOptions {
  mode?: "live" | "demo";
  dir?: string;
  port?: number;
  force?: boolean;
}

export interface InitResult {
  dir: string;
  envPath: string;
  configPath: string;
  dataDir: string;
  mode: "live" | "demo";
  port: number;
}

export function resolveStateDir(dir?: string): string {
  return path.resolve(dir || process.env.NODEUS_HOME || DEFAULT_STATE_DIR);
}

export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

export function loadEnvFile(envPath: string): Record<string, string> {
  if (!fs.existsSync(envPath)) return {};
  return parseEnvFile(fs.readFileSync(envPath, "utf8"));
}

/** Changes only the given keys; every other line, secrets included, stays as it is. */
export function updateEnvFile(envPath: string, values: Record<string, string>): void {
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const [key, value] of Object.entries(values)) {
    const at = lines.findIndex((line) => line.startsWith(`${key}=`));
    if (at >= 0) lines[at] = `${key}=${value}`;
    else lines.splice(lines.at(-1) === "" ? -1 : lines.length, 0, `${key}=${value}`);
  }
  const tmp = `${envPath}.tmp`;
  fs.writeFileSync(tmp, lines.join("\n"), { mode: 0o600 });
  fs.renameSync(tmp, envPath);
}

/** Moves an existing install to another port and keeps its secrets. */
export function changePort(dir: string, port: number): void {
  validatePort(port);
  const configPath = path.join(dir, "nodeus.config.json");
  updateEnvFile(path.join(dir, "nodeus.env"), {
    BETTER_AUTH_URL: `http://localhost:${port}`,
    NODEUS_PORT: String(port),
  });
  writeConfigFile(configPath, { ...loadConfigFile(configPath), port });
}

/** A flag that was not passed keeps its saved value; `--flag off` turns it off. */
export function savedSwitch(flag: string | boolean | undefined, saved: boolean): boolean {
  return flag === undefined ? saved : flag !== "off" && flag !== "false";
}

export function loadConfigFile(configPath: string): NodeusConfig {
  const defaults: NodeusConfig = {
    mode: "live",
    port: 3000,
    withPresidio: false,
    withEgress: false,
    bindLanDomain: null,
    gatewayImage: "nodeus-gateway:local",
    workerImage: "nodeus-worker:local",
  };
  if (!fs.existsSync(configPath)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as Partial<NodeusConfig>;
    return {
      ...defaults,
      ...parsed,
      mode: parsed.mode === "demo" ? "demo" : "live",
      port:
        typeof parsed.port === "number" && parsed.port >= 1 && parsed.port <= 65535
          ? parsed.port
          : 3000,
    };
  } catch {
    return defaults;
  }
}

export function writeConfigFile(configPath: string, config: NodeusConfig): void {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
}

function validatePort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port "${port}". Expected an integer between 1 and 65535.`);
  }
  return port;
}

/**
 * Validates --bind-lan --domain <fqdn> strictly.
 * Rejects missing values, http:// / https:// prefixes, raw IP literals, and localhost.
 */
export function validateBindLanDomain(rawDomain?: string): {
  ok: true;
  domain: string;
  authUrl: string;
  passkeyRpId: string;
} | {
  ok: false;
  error: string;
} {
  const domain = (rawDomain || "").trim().toLowerCase();
  if (!domain) {
    return {
      ok: false,
      error:
        "--bind-lan requires --domain <fqdn> (e.g. nodeus.company.com) behind a TLS reverse proxy (see deploy/Caddyfile.example).",
    };
  }
  if (/^https?:\/\//i.test(domain) || domain.includes("/") || domain.includes(":")) {
    return {
      ok: false,
      error:
        "Pass a bare domain name without scheme or port (e.g. --domain nodeus.company.com).",
    };
  }
  if (net.isIP(domain) !== 0) {
    return {
      ok: false,
      error:
        "Raw IP addresses are blocked for --bind-lan. Use a company-managed FQDN with TLS so WebAuthn Passkeys and Secure cookies work properly.",
    };
  }
  if (domain === "localhost" || domain.endsWith(".localhost")) {
    return {
      ok: false,
      error:
        "localhost is not valid for --bind-lan. Omit --bind-lan for loopback-only access or provide an FQDN.",
    };
  }
  const fqdnRe = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  if (!fqdnRe.test(domain)) {
    return {
      ok: false,
      error: `"${domain}" is not a valid fully-qualified domain name (FQDN).`,
    };
  }
  return {
    ok: true,
    domain,
    authUrl: `https://${domain}`,
    passkeyRpId: domain,
  };
}

/**
 * Generates high-entropy secrets in nodeus.env (mode 0600) and nodeus.config.json.
 * Never prints secret values to stdout/stderr.
 */
export function runInit(options: InitOptions = {}): InitResult {
  const dir = resolveStateDir(options.dir);
  const mode: "live" | "demo" = options.mode === "demo" ? "demo" : "live";
  const port = validatePort(options.port ?? 3000);
  const force = Boolean(options.force);

  const dataDir = path.join(dir, "data");
  const envPath = path.join(dir, "nodeus.env");
  const configPath = path.join(dir, "nodeus.config.json");

  if (fs.existsSync(envPath) && !force) {
    throw new Error(
      `Refusing to overwrite existing ${envPath}. To change the port, use --port <n>. --force makes new secrets: saved switch logins and two-step login codes then stop working.`,
    );
  }

  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  // --force: without the old keys, the old database can never be read again
  if (fs.existsSync(envPath)) {
    fs.copyFileSync(envPath, `${envPath}.replaced-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  }

  const betterAuthSecret = crypto.randomBytes(32).toString("base64");
  const masterKey = crypto.randomBytes(32).toString("base64");
  const workerToken = crypto.randomBytes(32).toString("base64");

  const envLines = [
    "# Nodeus generated secrets — KEEP PRIVATE (mode 0600). Never commit or bundle into .nbak backups.",
    `BETTER_AUTH_SECRET=${betterAuthSecret}`,
    `NODEUS_MASTER_KEY=${masterKey}`,
    `NODEUS_WORKER_TOKEN=${workerToken}`,
    `BETTER_AUTH_URL=http://localhost:${port}`,
    `PASSKEY_RP_ID=localhost`,
    `PASSKEY_RP_NAME=Nodeus`,
    `NODEUS_DATA_MODE=${mode}`,
    `NODEUS_PORT=${port}`,
    `NODEUS_DB_PATH=/app/data/nodeus.db`,
    `TRUSTED_PROXY_IP_HEADER=`,
    "",
  ];

  fs.writeFileSync(envPath, envLines.join("\n"), { mode: 0o600 });
  try {
    fs.chmodSync(envPath, 0o600);
  } catch {
    // Non-POSIX filesystems ignore chmod
  }

  const config: NodeusConfig = {
    mode,
    port,
    withPresidio: false,
    withEgress: false,
    bindLanDomain: null,
    gatewayImage: "nodeus-gateway:local",
    workerImage: "nodeus-worker:local",
  };
  writeConfigFile(configPath, config);

  return { dir, envPath, configPath, dataDir, mode, port };
}

export function detectComposeRuntime(): ComposeRuntime | null {
  const dockerCheck = spawnSync("docker", ["compose", "version"], {
    stdio: "ignore",
  });
  if (dockerCheck.status === 0) {
    return { bin: "docker", baseArgs: ["compose"], label: "Docker Compose v2" };
  }

  const podmanCompose = spawnSync("podman", ["compose", "version"], {
    stdio: "ignore",
  });
  if (podmanCompose.status === 0) {
    return { bin: "podman", baseArgs: ["compose"], label: "Podman Compose" };
  }

  const legacyPodman = spawnSync("podman-compose", ["--version"], {
    stdio: "ignore",
  });
  if (legacyPodman.status === 0) {
    return { bin: "podman-compose", baseArgs: [], label: "podman-compose" };
  }

  return null;
}

function checkPortAvailable(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

function getFreeDiskBytes(targetPath: string): number | null {
  try {
    const checkDir = fs.existsSync(targetPath) ? targetPath : path.dirname(targetPath);
    if (typeof fs.statfsSync === "function") {
      const stat = fs.statfsSync(checkDir);
      return Number(stat.bavail) * Number(stat.bsize);
    }
    return null;
  } catch {
    return null;
  }
}

export async function runDoctorChecks(dir?: string): Promise<DoctorCheckResult[]> {
  const stateDir = resolveStateDir(dir);
  const envPath = path.join(stateDir, "nodeus.env");
  const configPath = path.join(stateDir, "nodeus.config.json");
  const config = loadConfigFile(configPath);
  const env = loadEnvFile(envPath);
  const checks: DoctorCheckResult[] = [];

  // 1. Container runtime check
  const runtime = detectComposeRuntime();
  if (!runtime) {
    checks.push({
      name: "Container runtime",
      status: "fail",
      message: "Neither Docker Compose v2 nor Podman Compose was found.",
      fix: "Install Linux Docker Engine + Compose v2 (or Podman Compose) and ensure the daemon is running.",
    });
  } else {
    const daemonCheck =
      runtime.bin === "docker"
        ? spawnSync("docker", ["info"], { stdio: "ignore" })
        : spawnSync("podman", ["info"], { stdio: "ignore" });
    if (daemonCheck.status === 0) {
      checks.push({
        name: "Container runtime",
        status: "ok",
        message: `${runtime.label} is available and responsive.`,
      });
    } else {
      checks.push({
        name: "Container runtime",
        status: "fail",
        message: `${runtime.label} CLI is installed, but the engine daemon is not running.`,
        fix: `Start the ${runtime.bin} service (e.g. sudo systemctl start ${runtime.bin}) and re-run nodeus doctor.`,
      });
    }
  }

  // 2. Host OS check (Docker Desktop / NAT caveat)
  const platform = os.platform();
  if (platform === "linux") {
    checks.push({
      name: "Host OS",
      status: "ok",
      message: "Linux host detected (recommended production target for Docker Engine / Podman).",
    });
  } else {
    checks.push({
      name: "Host OS",
      status: "warn",
      message: `Detected ${platform}. Container NAT on macOS/Windows/WSL2 limits Layer-2 ARP/CDP/ICMP discovery.`,
      fix: "Use routed L3 seed crawling for evaluation, and deploy on a Linux VM/host for 24/7 production. Check Docker Desktop licensing for larger organizations.",
    });
  }

  // 3. Port availability check
  const portFree = await checkPortAvailable(config.port);
  checks.push(
    portFree
      ? {
          name: `Loopback port ${config.port}`,
          status: "ok",
          message: `127.0.0.1:${config.port} is available.`,
        }
      : {
          name: `Loopback port ${config.port}`,
          status: "warn",
          message: `127.0.0.1:${config.port} is already in use (may already be running Nodeus).`,
          fix: "Run nodeus status to inspect, or choose another port with nodeus init --port <n> (keeps your secrets).",
        },
  );

  // 4. Disk space check
  const freeBytes = getFreeDiskBytes(stateDir);
  if (freeBytes === null) {
    checks.push({
      name: "Disk space",
      status: "warn",
      message: "Could not determine available disk space automatically.",
      fix: "Verify at least 2 GB of free disk space for SQLite, WAL files, and encrypted backups.",
    });
  } else if (freeBytes < MIN_FREE_DISK_BYTES) {
    const gb = (freeBytes / (1024 * 1024 * 1024)).toFixed(2);
    checks.push({
      name: "Disk space",
      status: "warn",
      message: `Only ${gb} GB free near ${stateDir} (2 GB+ recommended).`,
      fix: "Free up disk space before launching discovery or backups.",
    });
  } else {
    const gb = (freeBytes / (1024 * 1024 * 1024)).toFixed(1);
    checks.push({
      name: "Disk space",
      status: "ok",
      message: `${gb} GB free space available.`,
    });
  }

  // 5. Clock skew sanity hint for TOTP 2FA
  const year = new Date().getUTCFullYear();
  if (year < 2025) {
    checks.push({
      name: "System clock (TOTP)",
      status: "fail",
      message: `System clock appears invalid (UTC year ${year}), which will break TOTP 2FA codes.`,
      fix: "Enable NTP synchronization (e.g. timedatectl set-ntp true).",
    });
  } else {
    checks.push({
      name: "System clock (TOTP)",
      status: "ok",
      message: `System clock valid (${new Date().toISOString()}). Keep NTP synced so TOTP codes stay accurate.`,
    });
  }

  // 6. Secrets file check
  if (!fs.existsSync(envPath)) {
    checks.push({
      name: "Secrets file",
      status: "fail",
      message: `Missing ${envPath}.`,
      fix: "Run nodeus init to generate fresh secrets with 0600 permissions.",
    });
  } else {
    const missingOrShort: string[] = [];
    for (const key of ["BETTER_AUTH_SECRET", "NODEUS_MASTER_KEY", "NODEUS_WORKER_TOKEN"]) {
      const val = (env[key] || "").trim();
      if (!val || val.length < MIN_SECRET_LENGTH || /changeme|placeholder|example/i.test(val)) {
        missingOrShort.push(key);
      }
    }
    let permWarn: string | null = null;
    if (platform !== "win32") {
      const mode = fs.statSync(envPath).mode & 0o777;
      if ((mode & 0o077) !== 0) {
        permWarn = `Permissions are ${mode.toString(8)} (expected 600).`;
      }
    }
    if (missingOrShort.length > 0) {
      checks.push({
        name: "Secrets file",
        status: "fail",
        message: `Invalid or placeholder secrets: ${missingOrShort.join(", ")}.`,
        fix: "Run nodeus init --force (only on a fresh install) or rotate the missing keys safely.",
      });
    } else if (permWarn) {
      checks.push({
        name: "Secrets file",
        status: "warn",
        message: `${envPath} exists with strong keys, but ${permWarn}`,
        fix: `Run chmod 600 "${envPath}".`,
      });
    } else {
      checks.push({
        name: "Secrets file",
        status: "ok",
        message: `${envPath} verified (strong entropy, strict permissions).`,
      });
    }
  }

  // 7. Linux ping_group_range check
  if (platform === "linux") {
    const pingPath = "/proc/sys/net/ipv4/ping_group_range";
    if (fs.existsSync(pingPath)) {
      const range = fs.readFileSync(pingPath, "utf8").trim();
      checks.push({
        name: "Unprivileged ICMP sysctl",
        status: "ok",
        message: `net.ipv4.ping_group_range = "${range}" (worker uses container-scoped sysctl).`,
      });
    } else {
      checks.push({
        name: "Unprivileged ICMP sysctl",
        status: "warn",
        message: "Could not read /proc/sys/net/ipv4/ping_group_range.",
        fix: "If container startup rejects ping_group_range, remove that sysctl from docker-compose.yml and use TCP/SSH probes.",
      });
    }
  } else {
    checks.push({
      name: "Unprivileged ICMP sysctl",
      status: "warn",
      message: "Skipped host sysctl check on non-Linux OS.",
    });
  }

  // 8. Mode clarity
  checks.push({
    name: "Data mode",
    status: "ok",
    message:
      config.mode === "live"
        ? "live (blank client workspace, zero mock campus data, 3D campus map gated)."
        : "demo (Sample Sandbox fixture dataset enabled).",
  });

  return checks;
}

function findComposeDir(): string {
  // The compiled CLI sits one level deeper (dist-cli/cli) than the source
  const candidates = [REPO_ROOT, path.dirname(REPO_ROOT)];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "docker-compose.yml"))) {
      return dir;
    }
  }
  throw new Error(
    `Could not find docker-compose.yml in ${REPO_ROOT}. Run npm link again from the Nodeus folder.`,
  );
}

export function buildComposeArgs(options: {
  composeDir: string;
  envPath: string;
  withPresidio?: boolean;
  withEgress?: boolean;
  demo?: boolean;
  subcommandArgs: string[];
}): string[] {
  const args: string[] = [
    "--env-file",
    options.envPath,
    "-f",
    path.join(options.composeDir, "docker-compose.yml"),
  ];
  if (options.withPresidio) {
    args.push("-f", path.join(options.composeDir, "docker-compose.presidio.yml"));
  }
  if (options.withEgress) {
    args.push("-f", path.join(options.composeDir, "docker-compose.egress.yml"));
  }
  if (options.demo) {
    args.push("-f", path.join(options.composeDir, "docker-compose.demo.yml"));
  }
  args.push(...options.subcommandArgs);
  return args;
}

function runCompose(
  runtime: ComposeRuntime,
  composeArgs: string[],
  envOverrides?: NodeJS.ProcessEnv,
  inheritStdio = true,
): number {
  const fullArgs = [...runtime.baseArgs, ...composeArgs];
  const res = spawnSync(runtime.bin, fullArgs, {
    stdio: inheritStdio ? "inherit" : "pipe",
    env: envOverrides ? { ...process.env, ...envOverrides } : process.env,
    encoding: "utf8",
  });
  if (!inheritStdio && res.status !== 0 && res.stderr) {
    console.error(res.stderr.trim());
  }
  return res.status ?? 1;
}

function printDoctorChecks(checks: DoctorCheckResult[]): { hasFailure: boolean } {
  let hasFailure = false;
  for (const c of checks) {
    const tag = c.status === "ok" ? "[OK]  " : c.status === "warn" ? "[WARN]" : "[FAIL]";
    console.log(`${tag} ${c.name}: ${c.message}`);
    if (c.fix) {
      console.log(`       Fix: ${c.fix}`);
    }
    if (c.status === "fail") hasFailure = true;
  }
  return { hasFailure };
}

function promptMasked(promptText: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(
        new Error(
          "Interactive TTY required for passphrase prompt. For scripts, pass --passphrase-env <ENV_VAR_NAME>.",
        ),
      );
      return;
    }
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const stdout = process.stdout;
    const write = stdout.write.bind(stdout);
    stdout.write(promptText);
    const mutable = rl as unknown as { _writeToOutput: (str: string) => void };
    mutable._writeToOutput = () => {
      // Mask characters completely
    };
    rl.question("", (answer) => {
      rl.close();
      write("\n");
      resolve(answer);
    });
  });
}

async function resolvePassphrase(
  passphraseEnvName?: string,
  confirm = false,
): Promise<string> {
  if (passphraseEnvName) {
    const envName = passphraseEnvName.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) {
      throw new Error(`Invalid environment variable name: "${envName}".`);
    }
    const val = process.env[envName];
    if (!val) {
      throw new Error(`Environment variable "${envName}" is unset or empty.`);
    }
    return val;
  }
  const first = await promptMasked("Enter passphrase (min 12 chars): ");
  if (confirm) {
    const second = await promptMasked("Confirm passphrase: ");
    if (first !== second) {
      throw new Error("Passphrases do not match.");
    }
  }
  return first;
}

async function confirmYes(promptText: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(promptText, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === "yes");
    });
  });
}

async function waitForHealth(url: string, timeoutMs = 45_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3_000) });
      if (res.ok) return true;
    } catch {
      // retry until timeout
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseCliArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--passphrase" || arg.startsWith("--passphrase=")) {
      throw new Error(
        "Refusing --passphrase CLI flag (leaks into shell history and process listings). Omit it for a masked prompt or use --passphrase-env <VAR>.",
      );
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

/** Everything Compose needs, so start, stop, upgrade and exec all see the same stack. */
function composeCall(
  config: NodeusConfig,
  envPath: string,
  subcommandArgs: string[],
): { args: string[]; env: NodeJS.ProcessEnv } {
  const env: NodeJS.ProcessEnv = {
    NODEUS_ENV_FILE: envPath,
    NODEUS_PORT: String(config.port),
    NODEUS_DATA_MODE: config.mode,
    NODEUS_GATEWAY_IMAGE: config.gatewayImage,
    NODEUS_WORKER_IMAGE: config.workerImage,
  };
  if (config.bindLanDomain) {
    env.BETTER_AUTH_URL = `https://${config.bindLanDomain}`;
    env.PASSKEY_RP_ID = config.bindLanDomain;
    env.TRUSTED_PROXY_IP_HEADER = "x-forwarded-for";
  }
  const args = buildComposeArgs({
    composeDir: findComposeDir(),
    envPath,
    withPresidio: config.withPresidio,
    withEgress: config.withEgress,
    subcommandArgs,
  });
  return { args, env };
}

function requireRuntime(): ComposeRuntime {
  const runtime = detectComposeRuntime();
  if (!runtime) throw new Error("No container runtime found.");
  return runtime;
}

/**
 * Runs a script inside the gateway container. The database lives in a container volume,
 * so the host cannot open it directly.
 */
function execInGateway(
  config: NodeusConfig,
  envPath: string,
  script: string,
  options: { input?: string; stdoutFd?: number } = {},
): string {
  const runtime = requireRuntime();
  const { args, env } = composeCall(config, envPath, [
    "exec",
    "-T",
    "nodeus-gateway",
    "node",
    "--input-type=module",
    "-e",
    script,
  ]);
  const res = spawnSync(runtime.bin, [...runtime.baseArgs, ...args], {
    stdio: ["pipe", options.stdoutFd ?? "pipe", "pipe"],
    input: options.input ?? "",
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(
      `Could not reach the database in the running gateway. Is Nodeus started? ${(res.stderr || "").trim().split("\n").pop() ?? ""}`,
    );
  }
  return res.stdout ?? "";
}

/** Encrypts a consistent copy of the live database. The plain copy never outlives this call. */
async function backupLiveDb(
  config: NodeusConfig,
  envPath: string,
  outPath: string,
  passphrase: string,
) {
  const env = loadEnvFile(envPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-backup-"));
  const snapshot = path.join(tmpDir, "snapshot.db");
  try {
    const fd = fs.openSync(snapshot, "w", 0o600);
    try {
      execInGateway(
        config,
        envPath,
        `import fs from "node:fs";
import Database from "better-sqlite3";
const copy = "/app/data/.snapshot.db";
fs.rmSync(copy, { force: true });
const db = new Database("/app/data/nodeus.db", { fileMustExist: true });
db.exec("VACUUM INTO '" + copy + "'");
db.close();
fs.createReadStream(copy).pipe(process.stdout).on("finish", () => {});
process.on("exit", () => fs.rmSync(copy, { force: true }));`,
        { stdoutFd: fd },
      );
    } finally {
      fs.closeSync(fd);
    }
    return await createEncryptedBackup({
      dbPath: snapshot,
      outPath,
      passphrase,
      excludeKeys: [
        env.NODEUS_MASTER_KEY || "",
        env.BETTER_AUTH_SECRET || "",
        env.NODEUS_WORKER_TOKEN || "",
      ],
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function backupPath(stateDir: string, prefix: string): string {
  return path.join(
    stateDir,
    "backups",
    `${prefix}-${new Date().toISOString().replace(/[:.]/g, "-")}.nbak`,
  );
}

function printUsage(): void {
  console.log(`Nodeus CLI

Usage:
  nodeus init [--mode live|demo] [--dir <path>] [--port <n>] [--force]
  nodeus doctor [--dir <path>]
  nodeus start [--dir <path>] [--bind-lan --domain <fqdn>] [--with-presidio] [--with-egress] [--foreground]
      (options are remembered; turn one off with e.g. --with-egress off)
  nodeus stop [--dir <path>]
  nodeus status [--dir <path>]
  nodeus backup [--dir <path>] [--out <path>] [--passphrase-env <VAR>]
  nodeus key-escrow [--dir <path>] [--out <path>] [--passphrase-env <VAR>]
  nodeus restore-verify <archive> [--passphrase-env <VAR>]
  nodeus restore <archive.nbak> [--escrow <file.escrow>] [--dir <path>] [--passphrase-env <VAR>] [--escrow-passphrase-env <VAR>] [--yes]
  nodeus upgrade [--dir <path>] [--passphrase-env <VAR>]
  nodeus demo [--port <n>] [--stop] [--dir <path>]
  nodeus admin create [--dir <path>]
  nodeus admin reset-mfa --email <addr> [--dir <path>] [--confirm-host-recovery] [--reason <text>]
`);
}

async function main(): Promise<void> {
  const { positionals, flags } = parseCliArgs(process.argv.slice(2));
  const cmd = positionals[0];
  const sub = positionals[1];

  if (!cmd || cmd === "help" || flags.help) {
    printUsage();
    return;
  }

  const stateDir = resolveStateDir(getStringFlag(flags, "dir"));
  const envPath = path.join(stateDir, "nodeus.env");
  const configPath = path.join(stateDir, "nodeus.config.json");

  if (cmd === "init") {
    const modeArg = getStringFlag(flags, "mode");
    if (modeArg && modeArg !== "live" && modeArg !== "demo") {
      throw new Error(`Invalid --mode "${modeArg}". Expected "live" or "demo".`);
    }
    const portArg = getStringFlag(flags, "port");
    if (portArg && !flags.force && !modeArg && fs.existsSync(envPath)) {
      changePort(stateDir, Number(portArg));
      console.log(`Port changed to ${portArg}; secrets kept. Run nodeus start to apply it.`);
      return;
    }
    const result = runInit({
      dir: stateDir,
      mode: modeArg === "demo" ? "demo" : "live",
      port: portArg ? Number.parseInt(portArg, 10) : 3000,
      force: Boolean(flags.force),
    });
    console.log(`Initialized Nodeus state at ${result.dir}`);
    console.log(`  Mode:   ${result.mode}`);
    console.log(`  Port:   127.0.0.1:${result.port}`);
    console.log(`  Env:    ${result.envPath} (mode 0600, secrets generated — not printed)`);
    console.log(`  Next:   nodeus doctor --dir "${result.dir}"`);
    return;
  }

  if (cmd === "doctor") {
    const checks = await runDoctorChecks(stateDir);
    const { hasFailure } = printDoctorChecks(checks);
    if (hasFailure) process.exitCode = 1;
    return;
  }

  if (cmd === "start") {
    if (!fs.existsSync(envPath)) {
      runInit({ dir: stateDir });
      console.log(`First start: created ${stateDir} with fresh secrets.`);
    }
    const checks = await runDoctorChecks(stateDir);
    const { hasFailure } = printDoctorChecks(checks);
    if (hasFailure) {
      throw new Error("Preflight checks failed. Fix [FAIL] items above before starting.");
    }

    const config = loadConfigFile(configPath);
    const bindLan = savedSwitch(flags["bind-lan"], config.bindLanDomain !== null);
    const domainCheck = bindLan
      ? validateBindLanDomain(getStringFlag(flags, "domain") ?? config.bindLanDomain ?? undefined)
      : null;
    if (domainCheck && !domainCheck.ok) {
      throw new Error(domainCheck.error);
    }

    config.withPresidio = savedSwitch(flags["with-presidio"], config.withPresidio);
    config.withEgress = savedSwitch(flags["with-egress"], config.withEgress);
    config.bindLanDomain = domainCheck?.ok ? domainCheck.domain : null;
    writeConfigFile(configPath, config);

    const runtime = requireRuntime();
    const { args, env } = composeCall(
      config,
      envPath,
      flags.foreground ? ["up", "--build"] : ["up", "-d", "--build"],
    );
    console.log(`Starting Nodeus (${config.mode} mode) via ${runtime.label}...`);
    const code = runCompose(runtime, args, env, true);
    if (code !== 0) {
      throw new Error(`Compose exited with code ${code}.`);
    }

    const boundUrl = domainCheck?.ok
      ? domainCheck.authUrl
      : `http://localhost:${config.port}`;
    console.log(`Nodeus started.`);
    console.log(`  URL:    ${boundUrl}`);
    if (domainCheck?.ok) {
      console.log(
        `  TLS:    Forward ${domainCheck.domain} -> 127.0.0.1:${config.port} using deploy/Caddyfile.example.`,
      );
    }
    console.log(`  Status: nodeus status --dir "${stateDir}"`);
    return;
  }

  if (cmd === "stop") {
    const { args, env } = composeCall(loadConfigFile(configPath), envPath, ["stop"]);
    const code = runCompose(requireRuntime(), args, env, true);
    if (code !== 0) throw new Error(`Compose stop exited with code ${code}.`);
    console.log("Nodeus stopped (persistent volumes preserved).");
    return;
  }

  if (cmd === "status") {
    const config = loadConfigFile(configPath);
    const boundUrl = config.bindLanDomain
      ? `https://${config.bindLanDomain}`
      : `http://localhost:${config.port}`;
    console.log(`Nodeus Status (${stateDir})`);
    console.log(`  URL:      ${boundUrl}`);
    console.log(`  Mode:     ${config.mode}`);
    console.log(
      `  Profiles: presidio=${config.withPresidio ? "on" : "off"}, egress=${config.withEgress ? "on" : "off"}`,
    );

    try {
      const res = await fetch(`http://127.0.0.1:${config.port}/api/health`, {
        signal: AbortSignal.timeout(2_500),
      });
      const body = (await res.json()) as { status?: string; db?: string; aiMode?: string };
      console.log(
        `  Health:   HTTP ${res.status} (status=${body.status ?? "unknown"}, db=${body.db ?? "unknown"}, aiMode=${body.aiMode ?? "unknown"})`,
      );
    } catch {
      console.log(`  Health:   unreachable at http://127.0.0.1:${config.port}/api/health`);
    }

    const runtime = detectComposeRuntime();
    if (runtime && fs.existsSync(envPath)) {
      const { args, env } = composeCall(config, envPath, ["ps"]);
      runCompose(runtime, args, env, true);
    }
    return;
  }

  if (cmd === "backup") {
    const outPath = path.resolve(getStringFlag(flags, "out") || backupPath(stateDir, "nodeus"));
    const passphrase = await resolvePassphrase(getStringFlag(flags, "passphrase-env"), true);
    const result = await backupLiveDb(loadConfigFile(configPath), envPath, outPath, passphrase);
    console.log(`Encrypted backup written: ${result.outPath}`);
    console.log(`  Size:   ${result.sizeBytes} bytes (DB snapshot ${result.dbSizeBytes} bytes)`);
    console.log(`  SHA256: ${result.sha256}`);
    console.log(
      "  Custody reminder: run `nodeus key-escrow` separately and store the .escrow file in a different location.",
    );
    return;
  }

  if (cmd === "key-escrow") {
    const env = loadEnvFile(envPath);
    const masterKey = (env.NODEUS_MASTER_KEY || "").trim();
    const defaultOut = path.join(
      stateDir,
      `nodeus-master-key-${new Date().toISOString().replace(/[:.]/g, "-")}.escrow`,
    );
    const outPath = path.resolve(getStringFlag(flags, "out") || defaultOut);
    const passphrase = await resolvePassphrase(getStringFlag(flags, "passphrase-env"), true);
    const result = exportKeyEscrow({
      masterKey,
      authSecret: env.BETTER_AUTH_SECRET,
      outPath,
      passphrase,
    });
    console.log(`Key escrow archive written: ${result.outPath}`);
    console.log(`  SHA256: ${result.sha256}`);
    console.log(
      "  Dual-custody rule: store this .escrow file SEPARATELY from your .nbak database backups.",
    );
    return;
  }

  if (cmd === "restore-verify") {
    const archive = sub;
    if (!archive) {
      throw new Error("Usage: nodeus restore-verify <archive.nbak|archive.escrow> [--passphrase-env <VAR>]");
    }
    const passphrase = await resolvePassphrase(getStringFlag(flags, "passphrase-env"), false);
    if (archive.endsWith(".escrow")) {
      const res = verifyKeyEscrow({ escrowPath: archive, passphrase });
      console.log(`Key escrow verified OK (${res.metadata.createdAt})`);
      console.log(`  SHA256: ${res.metadata.sha256} (master key verified in memory — not printed)`);
      return;
    }
    const res = verifyEncryptedBackup({ archivePath: archive, passphrase });
    console.log(`Backup archive verified OK (${res.metadata.createdAt})`);
    console.log(`  SQLite integrity_check: ${res.integrityCheck}`);
    console.log(`  SHA256:                 ${res.sha256}`);
    return;
  }

  if (cmd === "restore") {
    if (!sub) throw new Error("Usage: nodeus restore <archive.nbak> [--escrow <file.escrow>]");
    if (!fs.existsSync(envPath)) {
      throw new Error("Nodeus is not set up here yet. Run nodeus start once, then restore.");
    }
    // Open both files before anything is stopped or changed
    console.log("Backup file:");
    const backup = verifyEncryptedBackup({
      archivePath: sub,
      passphrase: await resolvePassphrase(getStringFlag(flags, "passphrase-env"), false),
    });
    const escrowPath = getStringFlag(flags, "escrow");
    if (flags.escrow && !escrowPath) throw new Error("--escrow needs the path of the .escrow file.");
    if (escrowPath) console.log("Key escrow file:");
    const escrow = escrowPath
      ? verifyKeyEscrow({
          escrowPath,
          passphrase: await resolvePassphrase(
            getStringFlag(flags, "escrow-passphrase-env") ?? getStringFlag(flags, "passphrase-env"),
            false,
          ),
        })
      : null;

    if (
      !flags.yes &&
      !(await confirmYes(
        `Replace the current database with the backup from ${backup.metadata.createdAt}? Everything recorded since then goes. Type "yes": `,
      ))
    ) {
      throw new Error("Nothing was restored (type yes, or pass --yes in a script).");
    }

    const runtime = requireRuntime();
    const config = loadConfigFile(configPath);
    const compose = (...subcommand: string[]) => {
      const { args, env } = composeCall(config, envPath, subcommand);
      return { args: [...runtime.baseArgs, ...args], env: { ...process.env, ...env } };
    };
    const start = () => {
      const up = compose("up", "-d");
      return spawnSync(runtime.bin, up.args, { stdio: "inherit", env: up.env }).status === 0;
    };

    const stop = compose("stop", "nodeus-gateway");
    if (spawnSync(runtime.bin, stop.args, { stdio: "inherit", env: stop.env }).status !== 0) {
      throw new Error("Could not stop Nodeus. Nothing was restored.");
    }
    const swap = compose("run", "--rm", "--no-deps", "-T", "nodeus-gateway", "node", "dist-server/server/ops/restore-db.js");
    const swapped = spawnSync(runtime.bin, swap.args, {
      input: backup.db,
      stdio: ["pipe", "pipe", "inherit"],
      env: swap.env,
    });
    if (swapped.status !== 0) {
      start();
      throw new Error("The backup could not be put in place. Nodeus was started again as it was.");
    }
    if (escrow) {
      fs.copyFileSync(envPath, `${envPath}.before-restore`);
      updateEnvFile(envPath, {
        NODEUS_MASTER_KEY: escrow.masterKey,
        ...(escrow.authSecret ? { BETTER_AUTH_SECRET: escrow.authSecret } : {}),
      });
    }
    if (!start() || !(await waitForHealth(`http://127.0.0.1:${config.port}/api/health`))) {
      throw new Error("The backup is in place, but Nodeus did not start. See nodeus status.");
    }
    console.log(`Restored the backup from ${backup.metadata.createdAt}. Nodeus is running.`);
    console.log("  The database it replaced is kept in the data volume as nodeus.db.before-restore.");
    if (escrow) console.log(`  The keys it replaced are in ${envPath}.before-restore.`);
    if (escrow && !escrow.authSecret) {
      console.log("  This escrow file is an old one without the login secret: two-step login may need a reset.");
    }
    return;
  }

  if (cmd === "upgrade") {
    const runtime = requireRuntime();
    const config = loadConfigFile(configPath);
    const engine = runtime.bin === "docker" ? "docker" : "podman";
    const images = [config.gatewayImage, config.workerImage];
    const previous = (image: string) => `${image.replace(/:[^:/]+$/, "")}:previous`;
    const tag = (from: string, to: string) => {
      if (spawnSync(engine, ["tag", from, to], { stdio: "inherit" }).status !== 0) {
        throw new Error(`Could not tag ${from} as ${to}. Nothing was changed.`);
      }
    };

    // No backup, no upgrade
    const passphrase = await resolvePassphrase(getStringFlag(flags, "passphrase-env"), true);
    const bak = await backupLiveDb(
      config,
      envPath,
      backupPath(stateDir, "pre-upgrade"),
      passphrase,
    );
    console.log(`Backup written: ${bak.outPath} (${bak.sha256})`);

    for (const image of images) tag(image, previous(image));
    const up = composeCall(config, envPath, ["up", "-d", "--build", "--force-recreate"]);
    const healthUrl = `http://127.0.0.1:${config.port}/api/health`;
    if (runCompose(runtime, up.args, up.env, true) === 0 && (await waitForHealth(healthUrl))) {
      console.log("Upgrade succeeded and /api/health is green.");
      return;
    }

    console.error("Upgrade failed its health check. Going back to the previous images...");
    for (const image of images) tag(previous(image), image);
    const back = composeCall(config, envPath, ["up", "-d", "--no-build", "--force-recreate"]);
    runCompose(runtime, back.args, back.env, true);
    throw new Error(
      `Upgrade rolled back. The database was not restored; if it was changed, run: nodeus restore "${bak.outPath}"`,
    );
  }

  if (cmd === "demo") {
    const runtime = detectComposeRuntime();
    if (!runtime) throw new Error("No container runtime found.");
    if (flags.stop) {
      const demoEnv = path.join(stateDir, "demo-env", "nodeus.env");
      const args = buildComposeArgs({
        composeDir: findComposeDir(),
        envPath: demoEnv,
        demo: true,
        subcommandArgs: ["-p", "nodeus-demo", "down"],
      });
      if (runCompose(runtime, args, { NODEUS_ENV_FILE: demoEnv }) !== 0) {
        throw new Error("The demo could not be stopped.");
      }
      return;
    }
    const portArg = getStringFlag(flags, "port");
    const demoPort = validatePort(portArg ? Number.parseInt(portArg, 10) : 3001);
    const demoDir = path.join(stateDir, "demo-env");
    if (!fs.existsSync(path.join(demoDir, "nodeus.env"))) {
      runInit({ dir: demoDir, mode: "demo", port: demoPort, force: true });
    }
    const demoEnvPath = path.join(demoDir, "nodeus.env");
    const composeDir = findComposeDir();
    const composeArgs = buildComposeArgs({
      composeDir,
      envPath: demoEnvPath,
      demo: true,
      subcommandArgs: ["-p", "nodeus-demo", "up", "-d", "--build"],
    });
    const code = runCompose(
      runtime,
      composeArgs,
      {
        NODEUS_ENV_FILE: demoEnvPath,
        NODEUS_DEMO_PORT: String(demoPort),
        NODEUS_DATA_MODE: "demo",
      },
      true,
    );
    if (code !== 0) throw new Error(`Demo compose exited with code ${code}.`);
    console.log(`Isolated Nodeus demo running at http://localhost:${demoPort} (ephemeral tmpfs, live volume untouched).`);
    return;
  }

  if (cmd === "admin" && sub === "create") {
    const { args, env } = composeCall(loadConfigFile(configPath), envPath, [
      "exec",
      "nodeus-gateway",
      "node",
      "dist-server/server/ops/create-admin.js",
    ]);
    if (runCompose(requireRuntime(), args, env) !== 0) {
      throw new Error("No administrator was created. Is Nodeus started?");
    }
    return;
  }

  if (cmd === "admin" && sub === "reset-mfa") {
    const email = getStringFlag(flags, "email");
    if (!email) {
      throw new Error("Usage: nodeus admin reset-mfa --email <addr> [--dir <path>] [--confirm-host-recovery]");
    }
    const confirmed =
      Boolean(flags["confirm-host-recovery"]) ||
      (await confirmYes(
        `Emergency recovery: clear TOTP/passkeys and revoke ALL sessions for ${email}? Type "yes" to confirm: `,
      ));
    if (!confirmed) {
      throw new Error("MFA reset cancelled (pass --confirm-host-recovery for non-interactive recovery).");
    }

    const result = JSON.parse(
      execInGateway(
        loadConfigFile(configPath),
        envPath,
        `import fs from "node:fs";
import { resetUserMfa } from "/app/dist-server/server/ops/reset-mfa.js";
const input = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(JSON.stringify(resetUserMfa({ ...input, dbPath: "/app/data/nodeus.db" })));`,
        {
          input: JSON.stringify({
            email,
            reason: getStringFlag(flags, "reason") || "physical host emergency recovery",
            actorLabel: os.userInfo().username || "local-cli-operator",
          }),
        },
      ),
    ) as ResetUserMfaResult;
    console.log(`MFA reset completed for ${result.email}`);
    console.log(`  TOTP rows removed:  ${result.twoFactorRowsRemoved}`);
    console.log(`  Passkeys removed:   ${result.passkeysRemoved}`);
    console.log(`  Sessions revoked:   ${result.sessionsRevoked}`);
    console.log(`  Audit event ID:     ${result.auditId}`);
    console.log("  Reminder: the user must sign in fresh and re-enroll MFA before mutating settings.");
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "nodeus help" for usage.`);
}

export function run(): void {
  main().catch((err) => {
    console.error(`[nodeus] Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
