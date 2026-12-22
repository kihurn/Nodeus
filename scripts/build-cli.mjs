import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, "dist-cli");

fs.rmSync(outDir, { recursive: true, force: true });
execFileSync(
  process.execPath,
  [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.cli.json"],
  { stdio: "inherit" },
);

// Emit executable entry shim at dist-cli/nodeus.js matching package.json "bin"
const shimPath = path.join(outDir, "nodeus.js");
fs.writeFileSync(shimPath, '#!/usr/bin/env node\nimport { run } from "./cli/nodeus.js";\nrun();\n', {
  mode: 0o755,
});
try {
  fs.chmodSync(shimPath, 0o755);
} catch {
  // Non-POSIX filesystems ignore chmod
}

console.log("[cli:build] Built dist-cli/nodeus.js");
