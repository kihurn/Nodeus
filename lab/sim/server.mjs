// Lab only: the simulated switch behind SSH. State file: /data/state.json (see lab/sim/run.sh).
import crypto from "node:crypto";
import fs from "node:fs";
import ssh2 from "ssh2";
import { factoryState, VrpSession } from "./vrp.mjs";

const FILE = process.env.STATE || "/data/state.json";
const state = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : factoryState();
const KEY = `${FILE}.key`;
if (!fs.existsSync(KEY)) {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  fs.writeFileSync(KEY, privateKey.export({ type: "pkcs1", format: "pem" }), { mode: 0o600 });
}
const PASSWORD = process.env.LAB_SSH_PASSWORD;

new ssh2.Server({ hostKeys: [fs.readFileSync(KEY)] }, (client) => {
  let user = "";
  client.on("error", () => {});
  client.on("authentication", (ctx) => {
    user = ctx.username;
    const known = Object.values(state.sections).flat().some((l) => l.startsWith(`local-user ${user} `));
    if (ctx.method === "password" && known && ctx.password === PASSWORD) ctx.accept();
    else ctx.reject(["password"]);
  });
  client.on("ready", () =>
    client.on("session", (accept) => {
      const session = accept();
      session.on("pty", (ok) => ok?.());
      session.on("shell", (ok) => {
        const io = ok();
        const vrp = new VrpSession(state);
        const run = vrp.run.bind(vrp);
        // The read-only account cannot enter system view
        vrp.run = (c) => (user === "nodeus_ro" && c === "system-view" ? vrp.error(c) : run(c));
        io.write(`Info: The max number of VTY users is 5.\r\n${vrp.prompt()}`);
        let buf = "";
        io.on("data", (d) => {
          buf += d.toString();
          for (let i; (i = buf.search(/[\r\n]/)) >= 0; buf = buf.slice(i + 1)) {
            const line = buf.slice(0, i);
            io.write(`${line}\r\n${vrp.line(line).replace(/\n/g, "\r\n")}`);
            fs.writeFileSync(FILE, JSON.stringify(state));
          }
        });
      });
    }),
  );
}).listen(22, () => console.log(`simulated ${state.name} on :22`));
