// Bundle q2's generated JavaScript, its cache / fetch / Sass bridges and our
// entry points into dist/, and copy the wasm next to them.
// Usage: node bundle.mjs <q2 checkout with the wasm built>

import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(process.argv[2]);
const PKG = resolve(SRC, "crates/wasm-quarto-hub-client/pkg");
const DIST = resolve(HERE, "dist");
// No package of its own: esbuild comes from cli/.
const { build } = createRequire(resolve(HERE, "../cli/package.json"))("esbuild");

const common = {
  bundle: true,
  platform: "browser",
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
};

mkdirSync(DIST, { recursive: true });
await build({ ...common, entryPoints: [resolve(HERE, "entry.js")], outfile: resolve(DIST, "quarto.mjs"), format: "esm", target: "es2022" });
// A function body that returns the module: the host runs `new Function(text)()`.
await build({
  ...common,
  entryPoints: [resolve(HERE, "entry-sync.js")],
  outfile: resolve(DIST, "quarto-sync.js"),
  format: "iife",
  globalName: "quarto",
  // Below ES2017, so that `async` functions are rewritten to use `Promise`,
  // which is ours in this bundle; native ones would use the real one.
  target: "es2016",
  supported: { bigint: true },
  logOverride: { "empty-import-meta": "silent" }, // only used to fetch the wasm, which we pass in
  banner: { js: readFileSync(resolve(HERE, "sync-promise.js"), "utf8") },
  footer: { js: "return quarto;" },
});
copyFileSync(resolve(PKG, "wasm_quarto_hub_client_bg.wasm"), resolve(DIST, "quarto.wasm"));

// Names this build by what went into it, so an installed copy can tell whether
// it is current. (The same sources don't give the same bytes on every machine.)
const inputs = ["Q2_VERSION", "build.sh", "bundle.mjs", "api.js", "entry.js", "entry-sync.js", "sync-promise.js", "host-sass.js"];
const hash = createHash("sha256");
for (const name of inputs) hash.update(readFileSync(resolve(HERE, name)));
const tag = /Q2_TAG=(\S+)/.exec(readFileSync(resolve(HERE, "Q2_VERSION"), "utf8"))[1];
writeFileSync(resolve(DIST, "quarto.version"), `${tag}-${hash.digest("hex").slice(0, 12)}\n`);

const size = (name) => `${name} (${(statSync(resolve(DIST, name)).size / 1e6).toFixed(2)} MB)`;
console.log(`quarto: dist/ ${["quarto.mjs", "quarto-sync.js", "quarto.wasm"].map(size).join(" + ")}`);
