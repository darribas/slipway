// What both bundles share: core's QuartoInstance (core/src/types.ts) minus
// render(). q2 renders from an in-memory project folder and leaves the files
// its HTML links to in there too, so that folder is all there is to expose.

import * as q2 from "q2-wasm";
import hostSass from "sass"; // host-sass.js
import { setVfsCallbacks } from "/src/wasm-js-bridge/sass.js";

// q2 otherwise caches compiled themes in IndexedDB, which not every host has.
globalThis.__Q2_EPHEMERAL_STORAGE__ = true;

export const parse = (json) => (typeof json === "string" ? JSON.parse(json) : json);
const content = (json) => parse(json).content ?? null;

/** Connect a started q2 with the host's Dart Sass module. */
export function connect(sass) {
  Object.assign(hostSass, sass);
  setVfsCallbacks(
    (path) => content(q2.vfs_read_file(path)),
    (path) => content(q2.vfs_read_file(path)) !== null,
    () => parse(q2.vfs_list_files()).files ?? [],
  );
  return {
    clear: () => void q2.vfs_clear(),
    write: (path, data) => void (typeof data === "string" ? q2.vfs_add_file(path, data) : q2.vfs_add_binary_file(path, data)),
    read: (path) => content(q2.vfs_read_file(path)),
    setMetadata(yaml) {
      const { success, error } = parse(q2.vfs_set_runtime_metadata(yaml));
      if (!success) throw new Error(error);
    },
  };
}
