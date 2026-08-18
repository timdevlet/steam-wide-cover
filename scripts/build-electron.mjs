// Build the Electron app: bundle main + preload + worker with esbuild, then the React renderer
// with Vite into dist-electron/. Run via `npm run electron:build`.

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist-electron");

const tsResolve = {
  name: "ts-resolve",
  setup(build) {
    build.onResolve({ filter: /\.js$/ }, (args) => {
      if (args.kind === "entry-point" || !args.path.startsWith(".")) return;
      const tsPath = path.resolve(args.resolveDir, args.path.replace(/\.js$/, ".ts"));
      if (existsSync(tsPath)) return { path: tsPath };
      return;
    });
  },
};

async function bundle(entry, outfile, { extraExternal = [], injectImportMeta = true } = {}) {
  await esbuild.build({
    entryPoints: [path.join(root, entry)],
    outfile: path.join(out, outfile),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    sourcemap: true,
    external: ["electron", ...extraExternal],
    plugins: [tsResolve],
    ...(injectImportMeta
      ? {
          banner: { js: "const import_meta_url = require('url').pathToFileURL(__filename).href;" },
          define: { "import.meta.url": "import_meta_url" },
        }
      : {}),
    logLevel: "info",
  });
}

export async function buildMainPreloadAndWorker() {
  await bundle("src/electron/main.ts", "main.cjs");
  await bundle("src/electron/preload.ts", "preload.cjs", { injectImportMeta: false });
  await bundle("src/electron/worker.ts", "worker.cjs");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildMainPreloadAndWorker();
  const { build: viteBuild } = await import("vite");
  await viteBuild({ configFile: path.join(root, "vite.renderer.config.ts") });
  console.log("Electron build complete → dist-electron/");
}
