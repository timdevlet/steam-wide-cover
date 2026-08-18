#!/usr/bin/env node
// Wrapper around electron-builder.
//
// electron-builder 26 require()s the ESM-only @noble/hashes from CommonJS, which
// needs Node's require(esm) support. That is built in from Node 22.12 / 23, and
// available behind a flag before that — so add the flag only when it's missing.
// Passing it as an argv flag (rather than NODE_OPTIONS) keeps this working on
// Windows, where `VAR=value cmd` is not valid shell syntax.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const cli = path.join(path.dirname(require.resolve("electron-builder/package.json")), "cli.js");

const flags = process.features.require_module
  ? []
  : ["--experimental-require-module", "--no-warnings"];

const { status, error } = spawnSync(process.execPath, [...flags, cli, ...process.argv.slice(2)], {
  stdio: "inherit",
});

if (error) {
  console.error(error.message);
  process.exit(1);
}
process.exit(status ?? 1);
