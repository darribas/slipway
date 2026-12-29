// dist/quarto.mjs: Quarto 2 as core's QuartoInstance (core/src/types.ts).

import init, { render_qmd } from "q2-wasm";
import { connect, parse } from "./api.js";

/** Start q2. `wasm` is quarto.wasm's bytes; `sass` is the host's Dart Sass module. */
export async function createQuartoInstance(wasm, sass) {
  await init({ module_or_path: wasm });
  return { ...connect(sass), render: async (path) => parse(await render_qmd(path)) };
}
