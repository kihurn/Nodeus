#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createEncryptedBackup, exportKeyEscrow, verifyEncryptedBackup, verifyKeyEscrow, } from "../server/ops/backup.js";
import { resetUserMfa } from "../server/ops/reset-mfa.js";
const DEFAULT_STATE_DIR = path.join(os.homedir(), ".nodeus");
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIN_SECRET_LENGTH = 32;
const MIN_FREE_DISK_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export function resolveStateDir(dir) {
    return path.resolve(dir || process.env.NODEUS_HOME || DEFAULT_STATE_DIR);
}
export function parseEnvFile(content) {
    const result = {};
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#"))
            continue;
        const eq = line.indexOf("=");
        if (eq <= 0)
            continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        result[key] = val;
    }
    return result;
}
export function loadEnvFile(envPath) {
    if (!fs.existsSync(envPath))
        return {};
    return parseEnvFile(fs.readFileSync(envPath, "utf8"));
}
export function loadConfigFile(configPath) {
    const defaults = {
        mode: "live",
        port: 3000,
        withPresidio: false,
        withEgress: false,
        bindLanDomain: null,
        gatewayImage: "nodeus-gateway:local",
        workerImage: "nodeus-worker:local",
        previousGatewayImage: null,
        previousWorkerImage: null,
    };
    if (!fs.existsSync(configPath))
        return defaults;
    try {
        const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
        return {
            ...defaults,
            ...parsed,
            mode: parsed.mode === "demo" ? "demo" : "live",
            port: typeof parsed.port === "number" && parsed.port >= 1 && parsed.port <= 65535
                ? parsed.port
                : 3000,
        };
    }
    catch {
        return defaults;
    }
}
export function writeConfigFile(configPath, config) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
}
function validatePort(port) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`Invalid port "${port}". Expected an integer between 1 and 65535.`);
    }
    return port;
}
/**
 * Validates --bind-lan --domain <fqdn> strictly.
 * Rejects missing values, http:// / https:// prefixes, raw IP literals, and localhost.
 */
export function validateBindLanDomain(rawDomain) {
    const domain = (rawDomain || "").trim().toLowerCase();
    if (!domain) {
        return {
            ok: false,
            error: "--bind-lan requires --domain <fqdn> (e.g. nodeus.company.com) behind a TLS reverse proxy (see deploy/Caddyfile.example).",
        };
    }
    if (/^https?:\/\//i.test(domain) || domain.includes("/") || domain.includes(":")) {
        return {
            ok: false,
            error: "Pass a bare domain name without scheme or port (e.g. --domain nodeus.company.com).",
        };
    }
    if (net.isIP(domain) !== 0) {
        return {
            ok: false,
            error: "Raw IP addresses are blocked for --bind-lan. Use a company-managed FQDN with TLS so WebAuthn Passkeys and Secure cookies work properly.",
        };
    }
    if (domain === "localhost" || domain.endsWith(".localhost")) {
        return {
            ok: false,
            error: "localhost is not valid for --bind-lan. Omit --bind-lan for loopback-only access or provide an FQDN.",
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
export function runInit(options = {}) {
    const dir = resolveStateDir(options.dir);
    const mode = options.mode === "demo" ? "demo" : "live";
    const port = validatePort(options.port ?? 3000);
    const force = Boolean(options.force);
    const dataDir = path.join(dir, "data");
    const envPath = path.join(dir, "nodeus.env");
    const configPath = path.join(dir, "nodeus.config.json");
    if (fs.existsSync(envPath) && !force) {
        throw new Error(`Refusing to overwrite existing ${envPath}. Re-run with --force to regenerate secrets.`);
    }
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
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
    }
    catch {
        // Non-POSIX filesystems ignore chmod
    }
    const config = {
        mode,
        port,
        withPresidio: false,
        withEgress: false,
        bindLanDomain: null,
        gatewayImage: "nodeus-gateway:local",
        workerImage: "nodeus-worker:local",
        previousGatewayImage: null,
        previousWorkerImage: null,
    };
    writeConfigFile(configPath, config);
    return { dir, envPath, configPath, dataDir, mode, port };
}
export function detectComposeRuntime() {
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
function checkPortAvailable(port, host = "127.0.0.1") {
    return new Promise((resolve) => {
        const server = net.createServer();
        server.once("error", () => resolve(false));
        server.once("listening", () => {
            server.close(() => resolve(true));
        });
        server.listen(port, host);
    });
}
function getFreeDiskBytes(targetPath) {
    try {
        const checkDir = fs.existsSync(targetPath) ? targetPath : path.dirname(targetPath);
        if (typeof fs.statfsSync === "function") {
            const stat = fs.statfsSync(checkDir);
            return Number(stat.bavail) * Number(stat.bsize);
        }
        return null;
    }
    catch {
        return null;
    }
}
export async function runDoctorChecks(dir) {
    const stateDir = resolveStateDir(dir);
    const envPath = path.join(stateDir, "nodeus.env");
    const configPath = path.join(stateDir, "nodeus.config.json");
    const config = loadConfigFile(configPath);
    const env = loadEnvFile(envPath);
    const checks = [];
    // 1. Container runtime check
    const runtime = detectComposeRuntime();
    if (!runtime) {
        checks.push({
            name: "Container runtime",
            status: "fail",
            message: "Neither Docker Compose v2 nor Podman Compose was found.",
            fix: "Install Linux Docker Engine + Compose v2 (or Podman Compose) and ensure the daemon is running.",
        });
    }
    else {
        const daemonCheck = runtime.bin === "docker"
            ? spawnSync("docker", ["info"], { stdio: "ignore" })
            : spawnSync("podman", ["info"], { stdio: "ignore" });
        if (daemonCheck.status === 0) {
            checks.push({
                name: "Container runtime",
                status: "ok",
                message: `${runtime.label} is available and responsive.`,
            });
        }
        else {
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
    }
    else {
        checks.push({
            name: "Host OS",
            status: "warn",
            message: `Detected ${platform}. Container NAT on macOS/Windows/WSL2 limits Layer-2 ARP/CDP/ICMP discovery.`,
            fix: "Use routed L3 seed crawling for evaluation, and deploy on a Linux VM/host for 24/7 production. Check Docker Desktop licensing for larger organizations.",
        });
    }
    // 3. Port availability check
    const portFree = await checkPortAvailable(config.port);
    checks.push(portFree
        ? {
            name: `Loopback port ${config.port}`,
            status: "ok",
            message: `127.0.0.1:${config.port} is available.`,
        }
        : {
            name: `Loopback port ${config.port}`,
            status: "warn",
            message: `127.0.0.1:${config.port} is already in use (may already be running Nodeus).`,
            fix: "Run nodeus status to inspect, or choose another port with nodeus init --port <n>.",
        });
    // 4. Disk space check
    const freeBytes = getFreeDiskBytes(stateDir);
    if (freeBytes === null) {
        checks.push({
            name: "Disk space",
            status: "warn",
            message: "Could not determine available disk space automatically.",
            fix: "Verify at least 2 GB of free disk space for SQLite, WAL files, and encrypted backups.",
        });
    }
    else if (freeBytes < MIN_FREE_DISK_BYTES) {
        const gb = (freeBytes / (1024 * 1024 * 1024)).toFixed(2);
        checks.push({
            name: "Disk space",
            status: "warn",
            message: `Only ${gb} GB free near ${stateDir} (2 GB+ recommended).`,
            fix: "Free up disk space before launching discovery or backups.",
        });
    }
    else {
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
    }
    else {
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
    }
    else {
        const missingOrShort = [];
        for (const key of ["BETTER_AUTH_SECRET", "NODEUS_MASTER_KEY", "NODEUS_WORKER_TOKEN"]) {
            const val = (env[key] || "").trim();
            if (!val || val.length < MIN_SECRET_LENGTH || /changeme|placeholder|example/i.test(val)) {
                missingOrShort.push(key);
            }
        }
        let permWarn = null;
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
        }
        else if (permWarn) {
            checks.push({
                name: "Secrets file",
                status: "warn",
                message: `${envPath} exists with strong keys, but ${permWarn}`,
                fix: `Run chmod 600 "${envPath}".`,
            });
        }
        else {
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
        }
        else {
            checks.push({
                name: "Unprivileged ICMP sysctl",
                status: "warn",
                message: "Could not read /proc/sys/net/ipv4/ping_group_range.",
                fix: "If container startup rejects ping_group_range, remove that sysctl from docker-compose.yml and use TCP/SSH probes.",
            });
        }
    }
    else {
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
        message: config.mode === "live"
            ? "live (blank client workspace, zero mock campus data, 3D campus map gated)."
            : "demo (Sample Sandbox fixture dataset enabled).",
    });
    return checks;
}
function findComposeDir() {
    const candidates = [process.cwd(), REPO_ROOT];
    for (const dir of candidates) {
        if (fs.existsSync(path.join(dir, "docker-compose.yml"))) {
            return dir;
        }
    }
    throw new Error("Could not find docker-compose.yml in the current directory or Nodeus package root.");
}
export function buildComposeArgs(options) {
    const args = [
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
function runCompose(runtime, composeArgs, envOverrides, inheritStdio = true) {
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
function printDoctorChecks(checks) {
    let hasFailure = false;
    for (const c of checks) {
        const tag = c.status === "ok" ? "[OK]  " : c.status === "warn" ? "[WARN]" : "[FAIL]";
        console.log(`${tag} ${c.name}: ${c.message}`);
        if (c.fix) {
            console.log(`       Fix: ${c.fix}`);
        }
        if (c.status === "fail")
            hasFailure = true;
    }
    return { hasFailure };
}
function promptMasked(promptText) {
    return new Promise((resolve, reject) => {
        if (!process.stdin.isTTY) {
            reject(new Error("Interactive TTY required for passphrase prompt. For scripts, pass --passphrase-env <ENV_VAR_NAME>."));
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
        const mutable = rl;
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
async function resolvePassphrase(passphraseEnvName, confirm = false) {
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
async function confirmYes(promptText) {
    if (!process.stdin.isTTY)
        return false;
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => {
        rl.question(promptText, (answer) => {
            rl.close();
            resolve(answer.trim().toLowerCase() === "yes");
        });
    });
}
async function waitForHealth(url, timeoutMs = 45_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(3_000) });
            if (res.ok)
                return true;
        }
        catch {
            // retry until timeout
        }
        await new Promise((r) => setTimeout(r, 1500));
    }
    return false;
}
export function parseCliArgs(argv) {
    const positionals = [];
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--passphrase" || arg.startsWith("--passphrase=")) {
            throw new Error("Refusing --passphrase CLI flag (leaks into shell history and process listings). Omit it for a masked prompt or use --passphrase-env <VAR>.");
        }
        if (arg.startsWith("--")) {
            const eq = arg.indexOf("=");
            if (eq > 0) {
                flags[arg.slice(2, eq)] = arg.slice(eq + 1);
            }
            else {
                const key = arg.slice(2);
                const next = argv[i + 1];
                if (next && !next.startsWith("--")) {
                    flags[key] = next;
                    i++;
                }
                else {
                    flags[key] = true;
                }
            }
        }
        else {
            positionals.push(arg);
        }
    }
    return { positionals, flags };
}
function getStringFlag(flags, key) {
    const val = flags[key];
    return typeof val === "string" ? val : undefined;
}
function resolveLiveDbPath(stateDir, env) {
    const hostDb = path.join(stateDir, "data", "nodeus.db");
    if (fs.existsSync(hostDb))
        return hostDb;
    const configured = env.NODEUS_DB_PATH;
    if (configured && fs.existsSync(configured))
        return configured;
    return hostDb;
}
function printUsage() {
    console.log(`Nodeus CLI

Usage:
  nodeus init [--mode live|demo] [--dir <path>] [--port <n>] [--force]
  nodeus doctor [--dir <path>]
  nodeus start [--dir <path>] [--bind-lan --domain <fqdn>] [--with-presidio] [--with-egress] [--foreground]
  nodeus stop [--dir <path>]
  nodeus status [--dir <path>]
  nodeus backup [--dir <path>] [--out <path>] [--passphrase-env <VAR>]
  nodeus key-escrow [--dir <path>] [--out <path>] [--passphrase-env <VAR>]
  nodeus restore-verify <archive> [--passphrase-env <VAR>]
  nodeus upgrade [--dir <path>] [--passphrase-env <VAR>]
  nodeus demo [--port <n>] [--dir <path>]
  nodeus admin reset-mfa --email <addr> [--dir <path>] [--confirm-host-recovery] [--reason <text>]
`);
}
async function main() {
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
        if (hasFailure)
            process.exitCode = 1;
        return;
    }
    if (cmd === "start") {
        const checks = await runDoctorChecks(stateDir);
        const { hasFailure } = printDoctorChecks(checks);
        if (hasFailure) {
            throw new Error("Preflight checks failed. Fix [FAIL] items above before starting.");
        }
        const bindLan = Boolean(flags["bind-lan"]);
        const domainCheck = bindLan ? validateBindLanDomain(getStringFlag(flags, "domain")) : null;
        if (domainCheck && !domainCheck.ok) {
            throw new Error(domainCheck.error);
        }
        const config = loadConfigFile(configPath);
        const withPresidio = Boolean(flags["with-presidio"]);
        const withEgress = Boolean(flags["with-egress"]);
        const foreground = Boolean(flags.foreground);
        config.withPresidio = withPresidio;
        config.withEgress = withEgress;
        config.bindLanDomain = domainCheck?.ok ? domainCheck.domain : null;
        writeConfigFile(configPath, config);
        const runtime = detectComposeRuntime();
        if (!runtime)
            throw new Error("No container runtime found.");
        const composeDir = findComposeDir();
        const envOverrides = {
            NODEUS_ENV_FILE: envPath,
            NODEUS_PORT: String(config.port),
            NODEUS_DATA_MODE: config.mode,
            NODEUS_GATEWAY_IMAGE: config.gatewayImage,
            NODEUS_WORKER_IMAGE: config.workerImage,
        };
        if (domainCheck?.ok) {
            envOverrides.BETTER_AUTH_URL = domainCheck.authUrl;
            envOverrides.PASSKEY_RP_ID = domainCheck.passkeyRpId;
            envOverrides.TRUSTED_PROXY_IP_HEADER = "x-forwarded-for";
        }
        const subArgs = foreground ? ["up", "--build"] : ["up", "-d", "--build"];
        const composeArgs = buildComposeArgs({
            composeDir,
            envPath,
            withPresidio,
            withEgress,
            subcommandArgs: subArgs,
        });
        console.log(`Starting Nodeus (${config.mode} mode) via ${runtime.label}...`);
        const code = runCompose(runtime, composeArgs, envOverrides, true);
        if (code !== 0) {
            throw new Error(`Compose exited with code ${code}.`);
        }
        const boundUrl = domainCheck?.ok
            ? domainCheck.authUrl
            : `http://127.0.0.1:${config.port}`;
        console.log(`Nodeus started.`);
        console.log(`  URL:    ${boundUrl}`);
        if (domainCheck?.ok) {
            console.log(`  TLS:    Forward ${domainCheck.domain} -> 127.0.0.1:${config.port} using deploy/Caddyfile.example.`);
        }
        console.log(`  Status: nodeus status --dir "${stateDir}"`);
        return;
    }
    if (cmd === "stop") {
        const runtime = detectComposeRuntime();
        if (!runtime)
            throw new Error("No container runtime found.");
        const config = loadConfigFile(configPath);
        const composeDir = findComposeDir();
        const composeArgs = buildComposeArgs({
            composeDir,
            envPath,
            withPresidio: config.withPresidio,
            withEgress: config.withEgress,
            subcommandArgs: ["stop"],
        });
        const code = runCompose(runtime, composeArgs, { NODEUS_ENV_FILE: envPath }, true);
        if (code !== 0)
            throw new Error(`Compose stop exited with code ${code}.`);
        console.log("Nodeus stopped (persistent volumes preserved).");
        return;
    }
    if (cmd === "status") {
        const config = loadConfigFile(configPath);
        const boundUrl = config.bindLanDomain
            ? `https://${config.bindLanDomain}`
            : `http://127.0.0.1:${config.port}`;
        console.log(`Nodeus Status (${stateDir})`);
        console.log(`  URL:      ${boundUrl}`);
        console.log(`  Mode:     ${config.mode}`);
        console.log(`  Profiles: presidio=${config.withPresidio ? "on" : "off"}, egress=${config.withEgress ? "on" : "off"}`);
        try {
            const res = await fetch(`http://127.0.0.1:${config.port}/api/health`, {
                signal: AbortSignal.timeout(2_500),
            });
            const body = (await res.json());
            console.log(`  Health:   HTTP ${res.status} (status=${body.status ?? "unknown"}, db=${body.db ?? "unknown"}, aiMode=${body.aiMode ?? "unknown"})`);
        }
        catch {
            console.log(`  Health:   unreachable at http://127.0.0.1:${config.port}/api/health`);
        }
        const runtime = detectComposeRuntime();
        if (runtime && fs.existsSync(envPath)) {
            const composeDir = findComposeDir();
            const composeArgs = buildComposeArgs({
                composeDir,
                envPath,
                withPresidio: config.withPresidio,
                withEgress: config.withEgress,
                subcommandArgs: ["ps"],
            });
            runCompose(runtime, composeArgs, { NODEUS_ENV_FILE: envPath }, true);
        }
        return;
    }
    if (cmd === "backup") {
        const env = loadEnvFile(envPath);
        const dbPath = resolveLiveDbPath(stateDir, env);
        const defaultOut = path.join(stateDir, "backups", `nodeus-${new Date().toISOString().replace(/[:.]/g, "-")}.nbak`);
        const outPath = path.resolve(getStringFlag(flags, "out") || defaultOut);
        const passphrase = await resolvePassphrase(getStringFlag(flags, "passphrase-env"), true);
        const result = await createEncryptedBackup({
            dbPath,
            outPath,
            passphrase,
            excludeKeys: [
                env.NODEUS_MASTER_KEY || "",
                env.BETTER_AUTH_SECRET || "",
                env.NODEUS_WORKER_TOKEN || "",
            ],
        });
        console.log(`Encrypted backup written: ${result.outPath}`);
        console.log(`  Size:   ${result.sizeBytes} bytes (DB snapshot ${result.dbSizeBytes} bytes)`);
        console.log(`  SHA256: ${result.sha256}`);
        console.log("  Custody reminder: run `nodeus key-escrow` separately and store the .escrow file in a different location.");
        return;
    }
    if (cmd === "key-escrow") {
        const env = loadEnvFile(envPath);
        const masterKey = (env.NODEUS_MASTER_KEY || "").trim();
        const defaultOut = path.join(stateDir, `nodeus-master-key-${new Date().toISOString().replace(/[:.]/g, "-")}.escrow`);
        const outPath = path.resolve(getStringFlag(flags, "out") || defaultOut);
        const passphrase = await resolvePassphrase(getStringFlag(flags, "passphrase-env"), true);
        const result = exportKeyEscrow({ masterKey, outPath, passphrase });
        console.log(`Key escrow archive written: ${result.outPath}`);
        console.log(`  SHA256: ${result.sha256}`);
        console.log("  Dual-custody rule: store this .escrow file SEPARATELY from your .nbak database backups.");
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
    if (cmd === "upgrade") {
        const runtime = detectComposeRuntime();
        if (!runtime)
            throw new Error("No container runtime found.");
        const config = loadConfigFile(configPath);
        const env = loadEnvFile(envPath);
        const dbPath = resolveLiveDbPath(stateDir, env);
        // Mandatory pre-upgrade WAL-safe backup (abort upgrade if backup fails)
        if (fs.existsSync(dbPath)) {
            const passphrase = await resolvePassphrase(getStringFlag(flags, "passphrase-env"), true);
            const bakPath = path.join(stateDir, "backups", `pre-upgrade-${new Date().toISOString().replace(/[:.]/g, "-")}.nbak`);
            console.log("Running mandatory pre-upgrade WAL-safe backup...");
            const bak = await createEncryptedBackup({
                dbPath,
                outPath: bakPath,
                passphrase,
                excludeKeys: [
                    env.NODEUS_MASTER_KEY || "",
                    env.BETTER_AUTH_SECRET || "",
                    env.NODEUS_WORKER_TOKEN || "",
                ],
            });
            console.log(`  Backup verified: ${bak.outPath} (${bak.sha256})`);
        }
        else {
            console.log("No host SQLite file found yet; skipping pre-upgrade snapshot.");
        }
        const prevGateway = config.gatewayImage;
        const prevWorker = config.workerImage;
        config.previousGatewayImage = prevGateway;
        config.previousWorkerImage = prevWorker;
        writeConfigFile(configPath, config);
        const composeDir = findComposeDir();
        const pullArgs = buildComposeArgs({
            composeDir,
            envPath,
            withPresidio: config.withPresidio,
            withEgress: config.withEgress,
            subcommandArgs: ["pull"],
        });
        runCompose(runtime, pullArgs, { NODEUS_ENV_FILE: envPath }, true);
        const upArgs = buildComposeArgs({
            composeDir,
            envPath,
            withPresidio: config.withPresidio,
            withEgress: config.withEgress,
            subcommandArgs: ["up", "-d", "--force-recreate"],
        });
        const upCode = runCompose(runtime, upArgs, {
            NODEUS_ENV_FILE: envPath,
            NODEUS_GATEWAY_IMAGE: config.gatewayImage,
            NODEUS_WORKER_IMAGE: config.workerImage,
        }, true);
        const healthy = upCode === 0 && (await waitForHealth(`http://127.0.0.1:${config.port}/api/health`));
        if (!healthy) {
            console.error("Upgrade health check failed! Rolling back to previous image tags...");
            const rollbackArgs = buildComposeArgs({
                composeDir,
                envPath,
                withPresidio: config.withPresidio,
                withEgress: config.withEgress,
                subcommandArgs: ["up", "-d", "--force-recreate"],
            });
            runCompose(runtime, rollbackArgs, {
                NODEUS_ENV_FILE: envPath,
                NODEUS_GATEWAY_IMAGE: prevGateway,
                NODEUS_WORKER_IMAGE: prevWorker,
            }, true);
            throw new Error(`Upgrade aborted and rolled back to (${prevGateway}, ${prevWorker}). Verify backup integrity with: nodeus restore-verify <backup.nbak>.`);
        }
        console.log("Upgrade succeeded and /api/health is green.");
        return;
    }
    if (cmd === "demo") {
        const runtime = detectComposeRuntime();
        if (!runtime)
            throw new Error("No container runtime found.");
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
        const code = runCompose(runtime, composeArgs, {
            NODEUS_ENV_FILE: demoEnvPath,
            NODEUS_DEMO_PORT: String(demoPort),
            NODEUS_DATA_MODE: "demo",
        }, true);
        if (code !== 0)
            throw new Error(`Demo compose exited with code ${code}.`);
        console.log(`Isolated Nodeus demo running at http://127.0.0.1:${demoPort} (ephemeral tmpfs, live volume untouched).`);
        return;
    }
    if (cmd === "admin" && sub === "reset-mfa") {
        const email = getStringFlag(flags, "email");
        if (!email) {
            throw new Error("Usage: nodeus admin reset-mfa --email <addr> [--dir <path>] [--confirm-host-recovery]");
        }
        const confirmed = Boolean(flags["confirm-host-recovery"]) ||
            (await confirmYes(`Emergency recovery: clear TOTP/passkeys and revoke ALL sessions for ${email}? Type "yes" to confirm: `));
        if (!confirmed) {
            throw new Error("MFA reset cancelled (pass --confirm-host-recovery for non-interactive recovery).");
        }
        const env = loadEnvFile(envPath);
        const dbPath = resolveLiveDbPath(stateDir, env);
        const result = resetUserMfa({
            dbPath,
            email,
            reason: getStringFlag(flags, "reason") || "physical host emergency recovery",
            actorLabel: os.userInfo().username || "local-cli-operator",
        });
        console.log(`MFA reset completed for ${result.email}`);
        console.log(`  TOTP rows removed:  ${result.twoFactorRowsRemoved}`);
        console.log(`  Passkeys removed:   ${result.passkeysRemoved}`);
        console.log(`  Sessions revoked:   ${result.sessionsRevoked}`);
        console.log(`  Audit event ID:     ${result.auditId}`);
        console.log("  Reminder: the user must sign in fresh and re-enroll MFA before mutating settings.");
        return;
    }
    // Keep spawn referenced cleanly so future foreground log streaming works without shell interpolation
    void spawn;
    throw new Error(`Unknown command "${cmd}". Run "nodeus help" for usage.`);
}
const isMainModule = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
    main().catch((err) => {
        console.error(`[nodeus] Error: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
    });
}
