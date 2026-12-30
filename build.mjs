// SOLWALL build — esbuild, four extension bundles + optional dev harness.
//   popup.js/.css  – React UI (chrome popup + approval windows)
//   background.js  – MV3 service worker
//   content.js     – content-script bridge (no Buffer, tiny)
//   inpage.js      – injected provider (no Buffer, tiny)
//   node build.mjs --dev  writes the browser preview to dist-dev/ instead

import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const dev = process.argv.includes("--dev");
const dist = path.join(root, dev ? "dist-dev" : "dist");
const { version } = JSON.parse(readFileSync(path.join(root, "public/manifest.json"), "utf8"));

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

/** @type {import('esbuild').BuildOptions} */
const common = {
  bundle: true,
  format: "iife",
  target: ["chrome111"],
  outdir: dist,
  minify: true,
  sourcemap: false,
  logLevel: "info",
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis", __VERSION__: JSON.stringify(version) },
  loader: { ".woff2": "file", ".woff": "file", ".svg": "file" },
  assetNames: "assets/[name]-[hash]",
};

// Heavy bundles (web3.js needs the Buffer global).
await build({
  ...common,
  entryPoints: dev
    ? { dev: path.join(root, "src/dev/main.tsx") }
    : { popup: path.join(root, "src/popup/main.tsx"), background: path.join(root, "src/background/index.ts") },
  inject: [path.join(root, "src/lib/buffer-shim.js")],
});

if (dev) {
  cpSync(path.join(root, "src/dev/dev.html"), path.join(dist, "dev.html"));
} else {
  // Light bundles — page-context scripts, keep them dependency-free.
  await build({
    ...common,
    entryPoints: {
      content: path.join(root, "src/content/content.ts"),
      inpage: path.join(root, "src/content/inpage.ts"),
    },
  });
  cpSync(path.join(root, "public"), dist, { recursive: true });
  console.log("\nSOLWALL built -> dist/ (load as unpacked extension)");
}
