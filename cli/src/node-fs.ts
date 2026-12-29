// ProjectFS over node:fs — the CLI's view of a project folder.

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { paths } from "@slipway/core";
import type { ProjectFS } from "@slipway/core";

async function walk(root: string, rel: string, out: string[]): Promise<void> {
  const entries = await readdir(rel ? join(root, rel) : root, { withFileTypes: true });
  for (const entry of entries) {
    if (paths.isIgnoredProjectPath(entry.name)) continue;
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await walk(root, path, out);
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      out.push(path);
    }
  }
}

export function nodeProjectFS(root: string): ProjectFS {
  const abs = (path: string) => join(root, ...path.split("/"));
  return {
    // Sorted by code unit, like the PWA's IndexedDB listing: the order
    // decides fallbacks in buildRenderInputs, so it must match everywhere.
    listFiles: async () => {
      const out: string[] = [];
      await walk(root, "", out);
      return out.sort();
    },
    isFile: async (path) => (await stat(abs(path)).catch(() => null))?.isFile() ?? false,
    readText: (path) => readFile(abs(path), "utf8"),
    readBytes: async (path) => new Uint8Array(await readFile(abs(path))),
  };
}
