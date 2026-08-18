#!/usr/bin/env node
// Thin launcher so `node steam-bg-to-widecover.js` still works. The real CLI is TypeScript
// (`src/cli.ts`) and needs tsx (installed with the rest of the app via npm install).

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
let tsx;
try {
  tsx = require.resolve("tsx/cli");
} catch {
  console.error("tsx is not installed. Run `npm install`, then `npm run cli`.");
  process.exit(1);
}

const { status, error } = spawnSync(
  process.execPath,
  [tsx, path.join(here, "src", "cli.ts"), ...process.argv.slice(2)],
  { stdio: "inherit" },
);
if (error) {
  console.error(error.message);
  process.exit(1);
}
process.exit(status ?? 1);
