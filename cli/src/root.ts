// Decide which folder is "the project" for a deck on the local disk.

import { existsSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

import { paths } from "@slipway/core";

/** True when `child` is `parent` or lives somewhere beneath it. */
export function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** An explicit --root, else core's rule: nearest `_quarto.yml`, else the deck's own folder. */
export function findProjectRoot(deckAbs: string, cwd: string, explicitRoot?: string): string {
  if (explicitRoot) return resolve(cwd, explicitRoot);
  return resolve(paths.findProjectRoot(deckAbs.split(sep).join("/"), existsSync));
}

/** POSIX path of `fileAbs` relative to `root` (what ProjectFS speaks). */
export function toProjectPath(root: string, fileAbs: string): string {
  return relative(root, fileAbs).split(sep).join("/");
}
