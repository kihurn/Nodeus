import crypto from "node:crypto";
import { Client, type ConnectConfig } from "ssh2";

export interface SshLogin {
  username: string;
  password?: string | null;
  privateKey?: string | null;
}

export interface SshTarget {
  hostIp: string;
  login: SshLogin;
  /** Pinned "SHA256:..." identity. A different key is refused before the password is sent. */
  expectedFingerprint?: string | null;
}

export class SshAuthError extends Error {}
export class SshHostKeyError extends Error {
  fingerprint: string;
  constructor(fingerprint: string) {
    super("The switch identity (SSH key) is not the one on record. An admin can confirm it in Settings, Switch access.");
    this.fingerprint = fingerprint;
  }
}

export interface SshConnection {
  fingerprint: string;
  /** Runs one command and returns its output. */
  exec(command: string, stdin?: string): Promise<{ code: number; output: string }>;
  /** Types several lines into one plain (no terminal) session and returns everything printed. */
  batch(lines: string[]): Promise<string>;
  /** Interactive session for switches that only offer a prompt. */
  shell(prompt: RegExp): Promise<ShellSession>;
  close(): void;
}

const MAX_OUTPUT = 4 * 1024 * 1024;

export class ShellSession {
  private buffer = "";
  private waiting: (() => void) | null = null;
  private closed = false;

  constructor(
    private readonly stream: NodeJS.ReadWriteStream,
    /** Ends every answer. May be narrowed once the brand is known. */
    public prompt: RegExp,
  ) {
    stream.on("data", (d: Buffer) => {
      this.buffer = (this.buffer + d.toString("utf8")).slice(-MAX_OUTPUT);
      this.waiting?.();
    });
    stream.on("close", () => {
      this.closed = true;
      this.waiting?.();
    });
  }

  /** Waits for the prompt and returns everything printed before it. */
  async read(timeoutMs = 15_000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const text = stripAnsi(this.buffer);
      if (this.prompt.test(text)) {
        this.buffer = "";
        return text;
      }
      if (this.closed) throw new Error("The switch closed the session.");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("The switch did not answer in time.");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiting = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.waiting = null;
    }
  }

  async run(command: string, timeoutMs?: number): Promise<string> {
    return this.press(`${command}\n`, timeoutMs);
  }

  /** Sends keys as they are, like the space that asks for the next page. */
  async press(keys: string, timeoutMs?: number): Promise<string> {
    this.stream.write(keys);
    return this.read(timeoutMs);
  }
}

export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "");
}

export function connectSsh(target: SshTarget, timeoutMs = 8_000): Promise<SshConnection> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let fingerprint = "";
    let keyRefused = false;
    const { username, password, privateKey } = target.login;

    client.on("keyboard-interactive", (_name, _info, _lang, prompts, finish) =>
      finish(prompts.map(() => password ?? "")),
    );
    client.on("error", (err: Error & { level?: string }) => {
      if (keyRefused) {
        reject(new SshHostKeyError(fingerprint));
      } else if (err.level === "client-authentication") {
        reject(new SshAuthError("The switch refused the login."));
      } else {
        reject(new Error(`SSH failed: ${err.message}`));
      }
    });
    client.on("ready", () =>
      resolve({
        fingerprint,
        close: () => client.end(),
        exec: (command, stdin) =>
          new Promise((ok, fail) =>
            client.exec(command, (err, stream) => {
              if (err) return fail(err);
              let output = "";
              const add = (d: Buffer) => {
                if (output.length < MAX_OUTPUT) output += d.toString("utf8");
              };
              const timer = setTimeout(() => {
                stream.close();
                fail(new Error("The switch did not answer in time."));
              }, 20_000);
              stream.on("data", add);
              stream.stderr.on("data", add);
              stream.on("close", (code: number | null) => {
                clearTimeout(timer);
                ok({ code: code ?? 0, output: stripAnsi(output) });
              });
              if (stdin !== undefined) stream.end(stdin);
            }),
          ),
        batch: (lines) =>
          new Promise((ok, fail) =>
            client.shell(false, (err, stream) => {
              if (err) return fail(err);
              let output = "";
              const add = (d: Buffer) => void (output += d.toString("utf8"));
              const timer = setTimeout(() => {
                stream.close();
                fail(new Error("The switch did not answer in time."));
              }, 60_000);
              stream.on("data", add);
              stream.stderr.on("data", add);
              stream.on("close", () => {
                clearTimeout(timer);
                ok(stripAnsi(output));
              });
              stream.end(`${lines.join("\n")}\n`);
            }),
          ),
        shell: (prompt) =>
          new Promise((ok, fail) =>
            client.shell({ term: "vt100", cols: 512, rows: 1000 }, (err, stream) =>
              err ? fail(err) : ok(new ShellSession(stream, prompt)),
            ),
          ),
      }),
    );

    const config: ConnectConfig = {
      host: target.hostIp,
      port: 22,
      username,
      readyTimeout: timeoutMs,
      hostVerifier: (key: Buffer) => {
        fingerprint = `SHA256:${crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
        keyRefused = Boolean(target.expectedFingerprint) && target.expectedFingerprint !== fingerprint;
        return !keyRefused;
      },
    };
    if (privateKey) config.privateKey = privateKey;
    if (password) {
      config.password = password;
      config.tryKeyboard = true;
    }
    try {
      client.connect(config);
    } catch (err) {
      reject(err instanceof Error ? err : new Error("SSH failed."));
    }
  });
}
