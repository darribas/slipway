import type { PandocInstance, PandocInstanceSync } from "./types";

/** `log` receives anything pandoc writes to its console (default: console.warn). */
export function createPandocInstance(
  wasm: ArrayBuffer | Uint8Array,
  log?: (line: string) => void,
): Promise<PandocInstance>;

/** `log` receives anything pandoc writes to its console (default: nowhere). */
export function createPandocInstanceSync(
  wasm: ArrayBuffer | Uint8Array,
  log?: (line: string) => void,
): PandocInstanceSync;
