import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodeus-addresses-test-"));
process.env.NODEUS_DB_PATH = path.join(dir, "t.db");
const { db } = await import("../server/db.js");
const { importSwitchList } = await import("../server/discovery/switch-list.js");
const { updateSiteProfile } = await import("../server/discovery/db.js");
const { importAccessPoints } = await import("../server/campus-spots.js");
const { checkRange, listAddresses, release, reserve } = await import("../server/addresses.js");
const { conflicts } = await import("../server/staging-routes.js");
after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

importSwitchList([{ hostname: "hq-level_2-west_wing_01", ip: "10.0.0.5" }]);
importAccessPoints([{ mac: "aabbcc000001", name: "hq-ap_01", ip: "10.0.9.7" }]);
updateSiteProfile({ declaredCidrs: ["10.0.0.0/23"] }, null);
const state = (ip: string) => listAddresses().entries.find((e) => e.ip === ip)?.state;

it("lists the ranges of the site and those with devices, and says what has each address", () => {
  assert.deepEqual(listAddresses().ranges, [
    { range: "10.0.0", canCheck: true },
    { range: "10.0.1", canCheck: true },
    { range: "10.0.9", canCheck: false },
  ]);
  assert.deepEqual([state("10.0.0.5"), state("10.0.9.7"), state("10.0.0.6")], ["switch", "ap", undefined]);
});

it("pings only the subnets of the site, and what answers is not free", async () => {
  const pinged: string[] = [];
  const ping = async (ips: string[]) => (pinged.push(...ips), ips.map((ip) => ({ ip, ms: ip.endsWith(".6") || ip.endsWith(".5") ? 1 : null })));
  for (const bad of ["10.0.9", "8.8.8", "10.0.0.0/8", null]) await assert.rejects(checkRange(bad, ping), /not in the subnets/);
  assert.equal(pinged.length, 0);
  assert.deepEqual(await checkRange("10.0.0", ping), { checked: 254, answered: 2 });
  assert.deepEqual([state("10.0.0.5"), state("10.0.0.6"), state("10.0.0.7")], ["switch", "answered", "quiet"]);
});

it("reserves a free address once, and a new switch cannot take one kept for another", () => {
  assert.throws(() => reserve("10.0.0.5", "x", "e"), /west_wing_01/);
  assert.throws(() => reserve("10.0.0.6", "x", "e"), /answered a ping/);
  assert.throws(() => reserve("8.8.8.8", "x", "e"), /private/);
  assert.throws(() => reserve("10.0.0.7", " ", "e"), /what the address is for/);
  reserve("10.0.0.7", "hq-level_3-core", "eng@example.test");
  assert.equal(state("10.0.0.7"), "reserved");
  assert.throws(() => reserve("10.0.0.7", "other", "e"), /hq-level_3-core/);
  assert.match(conflicts({ hostname: "hq-new", mgmtIp: "10.0.0.7" }).join(), /reserved for hq-level_3-core/);
  assert.deepEqual(conflicts({ hostname: "HQ-level_3-core", mgmtIp: "10.0.0.7" }), []);
  assert.equal(release("10.0.0.7"), true);
  assert.equal(release("10.0.0.7"), false);
});
