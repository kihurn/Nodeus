/** The switch's console cable, through the browser's Web Serial (Chrome and Edge, on https or localhost). */
export interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

type SerialNavigator = Navigator & { serial?: { requestPort(): Promise<SerialPortLike> } };

export const serialSupported = () => Boolean((navigator as SerialNavigator).serial);
export const askForPort = () => (navigator as SerialNavigator).serial!.requestPort();

const PROMPT = /(?:^|\n)\s*(?:<[\w.-]+>|\[[~*]?[\w./-]+\])\s*$/;
const YES_NO = /\[Y\/N\]:?\s*$/i;
const DEFAULT_VALUE = /default = \d+\]:?\s*$/i;

/** Set while leaving the page would break something; the message asks the user first. */
export const leaveGuard = { message: "" };

export class ConsoleError extends Error {}

export class ConsoleLink {
  private buffer = "";
  private wake: (() => void) | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private readonly port: SerialPortLike;
  private readonly onText: (text: string) => void;

  constructor(port: SerialPortLike, onText: (text: string) => void) {
    this.port = port;
    this.onText = onText;
  }

  async open(): Promise<void> {
    await this.port.open({ baudRate: 9600 });
    this.reader = this.port.readable!.getReader();
    this.writer = this.port.writable!.getWriter();
    void this.pump();
  }

  private async pump(): Promise<void> {
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await this.reader!.read();
        if (done) return;
        const text = decoder.decode(value, { stream: true }).replace(/\r/g, "");
        this.buffer += text;
        this.onText(text);
        this.wake?.();
      }
    } catch {
      // cable pulled: the next wait times out and says so
    }
  }

  async type(text: string): Promise<void> {
    await this.writer!.write(new TextEncoder().encode(text));
  }

  /** Waits until the switch is ready for input again. */
  private async settle(timeoutMs: number): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if ([PROMPT, YES_NO, DEFAULT_VALUE].some((re) => re.test(this.buffer))) {
        const out = this.buffer;
        this.buffer = "";
        return out;
      }
      const left = deadline - Date.now();
      if (left <= 0) {
        throw new ConsoleError(
          "The switch did not answer. Check the cable, or answer what it asks in the terminal below, then try again.",
        );
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
  }

  /** Sends one command, answers its yes/no questions, and stops at the first error the switch reports. */
  async command(cmd: string, timeoutMs = 15_000): Promise<string> {
    this.buffer = "";
    await this.type(`${cmd}\r`);
    let out = await this.settle(timeoutMs);
    for (let i = 0; i < 3 && !PROMPT.test(out); i++) {
      await this.type(YES_NO.test(out) ? "y\r" : "\r");
      out += await this.settle(120_000); // making SSH keys and saving are slow
    }
    const error = /^\s*Error:.*$/im.exec(out);
    if (error) throw new ConsoleError(error[0].trim());
    return out.split("\n").slice(1, -1).join("\n");
  }

  async close(): Promise<void> {
    await this.reader?.cancel().catch(() => {});
    this.reader?.releaseLock();
    this.writer?.releaseLock();
    await this.port.close().catch(() => {});
  }
}
