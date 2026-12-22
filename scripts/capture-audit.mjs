import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const OUT_DIR = path.resolve(process.cwd(), process.env.OUT_DIR || "artifacts/screenshots");

async function loadPlaywright() {
  const candidates = [
    "playwright",
    "playwright-core",
    "/usr/local/share/bun-global/node_modules/playwright/index.mjs",
    "/usr/local/share/bun-global/node_modules/playwright-core/index.mjs",
  ];

  for (const mod of candidates) {
    try {
      const loaded = await import(mod);
      if (loaded?.chromium) return loaded;
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    "Could not resolve playwright or playwright-core. Run `npm i -D playwright` or `npx playwright install chromium`.",
  );
}

async function waitForReady(page, settleMs = 400) {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
  });
  await page.waitForTimeout(settleMs);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { chromium } = await loadPlaywright();

  const launchOptions = {
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
    ],
  };

  const sandboxShell = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
  if (fs.existsSync(sandboxShell) && !process.env.PLAYWRIGHT_SKIP_SANDBOX_SHELL) {
    launchOptions.executablePath = sandboxShell;
  }

  const browser = await chromium.launch(launchOptions);
  const results = [];

  async function runWithContext(viewport, fn) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);

    const consoleErrors = [];
    const pageErrors = [];
    const failedRequests = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("requestfailed", (req) => {
      failedRequests.push(`${req.method()} ${req.url()} (${req.failure()?.errorText || "failed"})`);
    });

    const snap = async (filename, stateLabel, routePath, options = {}) => {
      const { fullPage = false, settleMs = 350 } = options;
      const errStartConsole = consoleErrors.length;
      const errStartPage = pageErrors.length;
      const errStartReq = failedRequests.length;

      await waitForReady(page, settleMs);
      const targetPath = path.join(OUT_DIR, filename);
      await page.screenshot({ path: targetPath, fullPage });

      const newConsole = consoleErrors.slice(errStartConsole);
      const newPage = pageErrors.slice(errStartPage);
      const newReq = failedRequests.slice(errStartReq);

      results.push({
        filename,
        viewport: `${viewport.width}x${viewport.height}`,
        route: routePath,
        state: stateLabel,
        fullPage,
        errors: [...newConsole, ...newPage, ...newReq],
      });
      console.log(`Captured ${filename} (${viewport.width}x${viewport.height})`);
    };

    try {
      await fn({ page, snap, consoleErrors, pageErrors, failedRequests });
    } finally {
      await context.close();
    }
  }

  try {
    // =========================================================================
    // 1. DESKTOP VIEWPORT (1440x900) — TOP-LEVEL VIEWS & INTERACTIVE STATES
    // =========================================================================
    await runWithContext({ width: 1440, height: 900 }, async ({ page, snap }) => {
      const clickNav = async (label) => {
        const nav = page.locator('nav[aria-label="Primary navigation"]:visible');
        await nav.getByRole("button", { name: new RegExp(`^${label}\\b`) }).click();
      };

      await page.goto(BASE_URL, { waitUntil: "networkidle" });
      await page.getByText("Campus NOC Overview").waitFor({ state: "visible" });

      // 01 Overview
      await snap("01-overview-desktop.png", "Overview top fold (Standalone default)", "/");
      await snap("01b-overview-full.png", "Overview full page scroll", "/", { fullPage: true });

      // 02 Campus Map (inside app shell)
      await clickNav("Campus Map");
      await page.waitForTimeout(2800);
      await snap("02-campus-map-desktop.png", "Campus Map tab inside shell", "/ (tab: campus-map)", {
        settleMs: 800,
      });

      // 03 Devices (default + filtered)
      await clickNav("Devices");
      await page.getByText("Switch Fleet Inventory").waitFor({ state: "visible" });
      await snap("03-devices-desktop.png", "Devices fleet table (all 14 switches)", "/ (tab: devices)");

      await page.getByLabel("Filter by effective status").selectOption("degraded");
      await snap(
        "03b-devices-filtered.png",
        "Devices table filtered to Degraded",
        "/ (tab: devices, status=degraded)",
      );
      await page.getByRole("button", { name: "Clear filters" }).click();

      // 04 Topology
      await clickNav("Topology");
      await page.getByText("Sunway Campus LLDP Topology").waitFor({ state: "visible" });
      await snap(
        "04-topology-desktop.png",
        "Topology LLDP tree + Unreachable Switch Diagnosis panel",
        "/ (tab: topology)",
        { fullPage: true },
      );

      // 05 AI Diagnostics (Standalone vs Online)
      await clickNav("AI Diagnostics");
      await page.getByText("Incidents & Diagnostics Workbench").waitFor({ state: "visible" });
      await snap(
        "05b-ai-diagnostics-standalone.png",
        "AI Diagnostics in Standalone / Offline mode",
        "/ (tab: ai-diagnostics, ai=none)",
        { fullPage: true },
      );

      // Enable Mac Studio AI Gateway in Reports & Settings, then capture 05-ai-diagnostics-online.png
      await clickNav("Reports & Settings");
      await page.getByText("AI Assistant (Optional)").waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Mac Studio \(M5 Max/i }).click();
      await clickNav("AI Diagnostics");
      await page.getByText("AI Gateway Connected").waitFor({ state: "visible" });
      await snap(
        "05-ai-diagnostics-online.png",
        "AI Diagnostics with Mac Studio AI Gateway online",
        "/ (tab: ai-diagnostics, ai=mac-studio)",
        { fullPage: true },
      );

      // Reset AI back to Standalone/Offline before remaining captures
      await clickNav("Reports & Settings");
      await page.getByRole("button", { name: /Offline \/ Standalone Mode/i }).click();

      // 06 Drift
      await clickNav("Drift");
      await page.getByText("Total Drift Findings").waitFor({ state: "visible" });
      await snap("06-drift-desktop.png", "Drift findings view", "/ (tab: drift)", {
        fullPage: true,
      });

      // 07 Config Backups (select nb-1-acc-01 so side-by-side red/green diff lines are shown)
      await clickNav("Config Backups");
      await page.getByText("Config Backups & Read-Only SSH Control").waitFor({ state: "visible" });
      await page.getByRole("button", { name: /nb-1-acc-01/i }).first().click();
      await snap(
        "07-config-backups-desktop.png",
        "Config Backups & Side-by-Side Diff viewer (nb-1-acc-01)",
        "/ (tab: config-backups, switch=nb-1-acc-01)",
        { fullPage: true },
      );

      // Capture Phase 3 Locked modal as extra shot 07b
      await page.getByRole("button", { name: /Propose Config Change/i }).first().click();
      await page.getByText("Human-in-the-Loop Approval Required (Phase 3)").waitFor({ state: "visible" });
      await snap(
        "07b-config-backups-phase3-modal.png",
        "Propose Config Change (Phase 3 Locked) preview modal",
        "/ (tab: config-backups, modal=phase3)",
      );
      await page.getByRole("button", { name: "Close Preview" }).click();

      // 08 Logs
      await clickNav("Logs");
      await page.getByText("Campus Event & Read-Only SSH Buffer Logs").waitFor({ state: "visible" });
      await snap("08-logs-desktop.png", "Campus Event & SSH Buffer Logs", "/ (tab: logs)", {
        fullPage: true,
      });

      // 09 Reports & Settings (top + full)
      await clickNav("Reports & Settings");
      await page.getByText("Telemetry Mode & Polling Tiers").waitFor({ state: "visible" });
      await snap(
        "09-reports-settings-top.png",
        "Reports & Settings top fold",
        "/ (tab: reports)",
      );
      await snap(
        "09b-reports-settings-full.png",
        "Reports & Settings full page",
        "/ (tab: reports)",
        { fullPage: true },
      );

      // 10-13 DeviceInspectorDrawer states (open on Degraded switch sb-l2-dist-01)
      await clickNav("Devices");
      await page.locator("tr", { hasText: "sb-l2-dist-01" }).first().click();
      const drawer = page.getByRole("dialog", { name: /Inspect sb-l2-dist-01/i });
      await drawer.waitFor({ state: "visible" });

      await snap(
        "10-drawer-ping-snmp-off.png",
        "DeviceInspectorDrawer Tab 1 on Degraded switch sb-l2-dist-01 (SNMPv3 OFF)",
        "/ (tab: devices, drawer=sb-l2-dist-01, snmp=off)",
      );

      await drawer.getByRole("switch", { name: /Toggle SNMPv3 for this device/i }).click();
      await drawer.getByText("Optical DOM Readings").waitFor({ state: "visible" });
      await snap(
        "11-drawer-ping-snmp-on.png",
        "DeviceInspectorDrawer Tab 1 on Degraded switch sb-l2-dist-01 (SNMPv3 ON)",
        "/ (tab: devices, drawer=sb-l2-dist-01, snmp=on)",
      );

      // Turn SNMPv3 back OFF so fleet remains in Phase 1 default
      await drawer.getByRole("switch", { name: /Toggle SNMPv3 for this device/i }).click();

      // 12 Tab 2: Read-Only SSH + scroll down to LLDP/VLAN inventory
      await drawer.getByRole("tab", { name: /Read-Only SSH/i }).click();
      await drawer.getByText("Inventory (1–6h interval)").scrollIntoViewIfNeeded();
      await snap(
        "12-drawer-ssh-inventory.png",
        "DeviceInspectorDrawer Tab 2 (Read-Only SSH + LLDP/VLAN inventory)",
        "/ (tab: devices, drawer=sb-l2-dist-01, tab=ssh)",
      );

      // 13 Tab 3: Passive Logs / Traps (Phase 2)
      await drawer.getByRole("tab", { name: /Passive Logs \/ Traps/i }).click();
      await drawer.getByText("Passive Syslog & SNMP Trap Stream (Phase 2)").waitFor({ state: "visible" });
      await snap(
        "13-drawer-phase2-logs.png",
        "DeviceInspectorDrawer Passive Logs / Traps (Phase 2 placeholder)",
        "/ (tab: devices, drawer=sb-l2-dist-01, tab=passive)",
      );

      // Extra 13b: Config & Drift drawer tab
      await drawer.getByRole("tab", { name: /Config & Drift/i }).click();
      await drawer.getByText("Latest Read-Only SSH Config Snapshot & Diff").waitFor({ state: "visible" });
      await snap(
        "13b-drawer-config-drift.png",
        "DeviceInspectorDrawer Config & Drift tab",
        "/ (tab: devices, drawer=sb-l2-dist-01, tab=config-drift)",
      );

      await drawer.getByRole("button", { name: "Close device inspector" }).click();

      // 14 Global search open via '/' shortcut
      const searchInput = page.getByLabel("Global search");
      await page.keyboard.press("/");
      await searchInput.fill("nb-");
      await page.waitForTimeout(300);
      await snap(
        "14-global-search-open.png",
        "Global search dropdown open via '/' shortcut with query 'nb-'",
        "/ (tab: devices, search='nb-')",
      );
      await searchInput.fill("");
      await page.keyboard.press("Escape");

      // 15 Acknowledge modal & Maintenance state
      const maintRow = page.locator("tr", { hasText: "eb-lg-acc-02" }).first();
      await maintRow.getByRole("button", { name: "Maint", exact: true }).click();
      await page.locator("tr", { hasText: "nub-l4-acc-01" }).first().getByRole("button", { name: "Ack", exact: true }).click();
      await page.getByRole("dialog", { name: /Acknowledge nub-l4-acc-01/i }).waitFor({ state: "visible" });
      await snap(
        "15-ack-or-maintenance-state.png",
        "Maintenance mode active on eb-lg-acc-02 + Acknowledge modal open on nub-l4-acc-01",
        "/ (tab: devices, ack-modal + maintenance)",
      );
      await page.getByRole("button", { name: "Cancel" }).click();
      // Exit maintenance on eb-lg-acc-02
      await page.locator("tr", { hasText: "eb-lg-acc-02" }).first().getByRole("button", { name: "In Maint" }).click();

      // 16 Simulated outage (Core Drop -> Soft 2/3 -> Hard Down + Parent-child suppression)
      await clickNav("Reports & Settings");
      await page.getByRole("button", { name: "Simulate Core Drop" }).click();
      await page.waitForTimeout(2900);
      await clickNav("Overview");
      await page.getByText(/downstream suppressed/i).first().waitFor({ state: "visible" });
      await snap(
        "16-simulated-outage.png",
        "Simulate Core Drop active showing parent-child suppression on Overview",
        "/ (simulation=core-drop-hard)",
      );

      // Reset simulation cleanly
      await clickNav("Reports & Settings");
      await page.getByRole("button", { name: "Reset Simulation" }).click();
    });

    // =========================================================================
    // 2. STANDALONE 3D CAMPUS MAP VIEWS (BYPASSING IFRAME)
    // =========================================================================
    await runWithContext({ width: 1440, height: 900 }, async ({ page, snap }) => {
      // 02b Standalone campus 3D view
      await page.goto(`${BASE_URL}/campus-map/campus/index.html`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.body.dataset.ready === "1", null, {
        timeout: 10000,
      }).catch(() => {});
      await snap(
        "02b-campus-map-standalone-campus.png",
        "Standalone Campus 3D map (/campus-map/campus/index.html)",
        "/campus-map/campus/index.html",
        { settleMs: 1200 },
      );

      // 02d Exploded multi-floor stack inside North Building (#nb)
      await page.goto(`${BASE_URL}/campus-map/campus/index.html#nb`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.body.dataset.ready === "1", null, {
        timeout: 10000,
      }).catch(() => {});
      await page.waitForTimeout(900);
      // Focus/hover a floor tag button inside the stack to trigger exploded separation
      const floorTag = page.locator("button.tag").nth(2);
      if ((await floorTag.count()) > 0) {
        await floorTag.focus();
      }
      await snap(
        "02d-campus-map-exploded.png",
        "Exploded multi-floor stack for North Building (#nb with floor opened)",
        "/campus-map/campus/index.html#nb",
        { settleMs: 900 },
      );

      // 02c Standalone College level G 3D view
      await page.goto(`${BASE_URL}/campus-map/3d/index.html`, { waitUntil: "networkidle" }).catch(() => {});
      await page.waitForTimeout(1500);
      await snap(
        "02c-campus-map-standalone-3d.png",
        "Standalone College Level G 3D view (/campus-map/3d/index.html)",
        "/campus-map/3d/index.html",
        { settleMs: 1000 },
      );
    });

    // =========================================================================
    // 3. MOBILE / PWA VIEWPORT (390x844)
    // =========================================================================
    await runWithContext({ width: 390, height: 844 }, async ({ page, snap }) => {
      const clickMobileNav = async (label) => {
        const nav = page.locator('nav[aria-label="Primary navigation"]:visible');
        await nav.getByRole("button", { name: new RegExp(`^${label}\\b`) }).click();
      };

      await page.goto(BASE_URL, { waitUntil: "networkidle" });
      await page.getByText("Campus NOC Overview").waitFor({ state: "visible" });

      // 20 Overview mobile
      await snap("20-overview-mobile.png", "Mobile Overview (390x844)", "/");

      // 21 Devices mobile
      await page.getByRole("button", { name: "Open navigation" }).click();
      await clickMobileNav("Devices");
      await page.getByText("Switch Fleet Inventory").waitFor({ state: "visible" });
      await snap("21-devices-mobile.png", "Mobile Devices table (390x844)", "/ (tab: devices)");

      // 22 DeviceInspectorDrawer mobile
      await page.locator("tr", { hasText: "sb-l2-dist-01" }).first().click();
      const drawer = page.getByRole("dialog", { name: /Inspect sb-l2-dist-01/i });
      await drawer.waitFor({ state: "visible" });
      await snap(
        "22-drawer-mobile.png",
        "Mobile DeviceInspectorDrawer open on Degraded switch sb-l2-dist-01 (390x844)",
        "/ (tab: devices, drawer=sb-l2-dist-01)",
      );
      await drawer.getByRole("button", { name: "Close device inspector" }).click();

      // 23 Reports & Settings mobile
      await page.getByRole("button", { name: "Open navigation" }).click();
      await clickMobileNav("Reports & Settings");
      await page.getByText("AI Assistant (Optional)").waitFor({ state: "visible" });
      await snap(
        "23-settings-mobile.png",
        "Mobile Reports & Settings (390x844)",
        "/ (tab: reports)",
      );
    });
  } finally {
    await browser.close();
  }

  fs.writeFileSync(
    path.join(OUT_DIR, "capture-report.json"),
    JSON.stringify({ capturedAt: new Date().toISOString(), baseUrl: BASE_URL, results }, null, 2),
  );
  console.log(`\nDone! Captured ${results.length} screenshots into ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
