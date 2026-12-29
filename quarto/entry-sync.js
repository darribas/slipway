// dist/quarto-sync.js: the same without promises, for a-Shell, where a script
// has to be finished when its last line is. Core's QuartoInstanceSync.
//
// q2's render is async in form only: it waits for the host's Sass and an
// in-memory cache, never for the network or a timer. sync-promise.js, which
// the bundle starts with, replaces `Promise` and `queueMicrotask` for
// everything in here by versions that queue their callbacks; runCallbacks()
// works through that queue on the spot.

/* global runCallbacks */
import { initSync, render_qmd } from "q2-wasm";
import { connect, parse } from "./api.js";

/** Start q2. `wasm` is quarto.wasm's bytes; `sass` is the host's Dart Sass module. */
export function createQuartoInstanceSync(wasm, sass) {
  initSync({ module: wasm });
  const api = connect(sass);
  return {
    ...api,
    render(path) {
      // q2 also reaches for the page's own queueMicrotask.
      const native = globalThis.queueMicrotask;
      globalThis.queueMicrotask = queueMicrotask;
      let settled = null;
      try {
        render_qmd(path).then((value) => { settled = { value }; }, (error) => { settled = { error }; });
        runCallbacks();
      } finally {
        globalThis.queueMicrotask = native;
      }
      if (!settled) throw new Error("quarto is waiting for something a synchronous render can't give it");
      if ("error" in settled) throw settled.error;
      return parse(settled.value);
    },
  };
}
