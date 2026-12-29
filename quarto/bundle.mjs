// Bundle q2's generated JavaScript, its cache / fetch / Sass bridges and
// entry.js into dist/quarto.mjs, and copy the wasm next to it.
// Usage: node bundle.mjs <q2 checkout with the wasm built>

import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(process.argv[2]);
const PKG = resolve(SRC, "crates/wasm-quarto-hub-client/pkg");
const DIST = resolve(HERE, "dist");
// No package of its own: esbuild comes from cli/.
const { build } = createRequire(resolve(HERE, "../cli/package.json"))("esbuild");

mkdirSync(DIST, { recursive: true });
await build({
  entryPoints: [resolve(HERE, "entry.js")],
  outfile: resolve(DIST, "quarto.mjs"),
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
  alias: {
    "q2-wasm": resolve(PKG, "wasm_quarto_hub_client.js"),
    sass: resolve(HERE, "host-sass.js"),
  },
  plugins: [
    {
      name: "q2-bridges",
      setup(b) {
        // The generated code imports these by the path q2's own web server uses.
        b.onResolve({ filter: /^\/src\/wasm-js-bridge\// }, ({ path }) => ({
          path: resolve(SRC, "ts-packages/wasm-js-bridge/src", path.split("/").pop()),
        }));
      },
    },
  ],
});
copyFileSync(resolve(PKG, "wasm_quarto_hub_client_bg.wasm"), resolve(DIST, "quarto.wasm"));

const mb = (name) => (statSync(resolve(DIST, name)).size / 1024 / 1024).toFixed(1);
console.log(`quarto: dist/quarto.mjs (${mb("quarto.mjs")} MB) + dist/quarto.wasm (${mb("quarto.wasm")} MB)`);
