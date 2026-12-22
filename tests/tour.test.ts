import assert from "node:assert/strict";
import fs from "node:fs";
import { it } from "node:test";
import { tourSteps } from "../src/lib/tour.ts";

it("guide covers every page in the menu, and hides change pages from viewers", () => {
  const shell = fs.readFileSync(new URL("../src/components/Shell.tsx", import.meta.url), "utf8");
  const menu = [...shell.matchAll(/\{ id: "([a-z-]+)", label:/g)].map((m) => m[1]);
  const tabs = (role: "admin" | "viewer") =>
    tourSteps(role, false).flatMap((s) => (s.tab ? [s.tab as string] : []));

  assert.deepEqual(tabs("admin"), menu);
  assert.deepEqual(tabs("viewer"), menu.filter((t) => t !== "add-switch" && t !== "changes"));
  assert.match(tourSteps("admin", true).find((s) => s.tab === "reports")!.body, /authenticator/);
});
