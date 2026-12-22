/**
 * Lab only: try "Add a switch" without a switch. lab/nodeus.yml serves this folder at /lab-sim.
 * In the browser console on the Nodeus page:  await import("/lab-sim/browser.mjs")
 * Then press Connect. The simulated switch's state is in window.labSwitch.
 */
import { factoryState, VrpSession } from "./vrp.mjs";

const state = (window.labSwitch = factoryState());

function port() {
  const vrp = new VrpSession(state);
  let out;
  let line = "";
  return {
    open: async () => {},
    close: async () => {},
    readable: new ReadableStream({ start: (c) => void (out = c) }),
    writable: new WritableStream({
      async write(chunk) {
        for (const ch of new TextDecoder().decode(chunk)) {
          if (ch !== "\r") line += ch;
          else {
            await new Promise((r) => setTimeout(r, 40)); // 9600 baud is not instant
            out.enqueue(new TextEncoder().encode(`${line}\r\n${vrp.line(line).replace(/\n/g, "\r\n")}`));
            line = "";
          }
        }
      },
    }),
  };
}

Object.defineProperty(navigator, "serial", { configurable: true, value: { requestPort: async () => port() } });
