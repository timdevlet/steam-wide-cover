// Vite config for the React renderer. Deliberately NOT named vite.config.ts: vitest auto-loads
// a root vite.config.ts, and this config's `root`/plugins would break `npm test`.

import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));

const PROD_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:";

export default defineConfig({
  root: path.join(root, "src/electron/renderer"),
  base: "./",
  plugins: [
    react(),
    {
      name: "inject-csp",
      apply: "build",
      transformIndexHtml: () => [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: PROD_CSP },
          injectTo: "head-prepend",
        },
      ],
    },
  ],
  build: {
    outDir: path.join(root, "dist-electron/renderer"),
    emptyOutDir: true,
    target: "chrome134", // Electron 41 embeds Chrome 134
    modulePreload: { polyfill: false },
  },
});
