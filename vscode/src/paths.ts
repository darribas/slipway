// Pure path helpers (no `vscode` import, so they are unit-testable in Node).
// Everything is a POSIX path string — what vscode.Uri.path holds on every
// file-system provider, local or virtual.

import { paths } from "@slipway/core";

// Shared with the CLI and the a-Shell adapter, so every surface sees the same
// project and renders the same HTML.
export const { basename, dirname, extname, isIgnoredProjectPath, normalize, pathInside: relativeTo } = paths;

/**
 * Expand the `slipway.exportPath` template for a deck into an absolute POSIX
 * path. Supports the usual VS Code variables that make sense here:
 * `${fileDirname}`, `${fileBasename}`, `${fileBasenameNoExtension}`,
 * `${fileExtname}` and `${workspaceFolder}`. A relative result is taken
 * relative to the deck's folder.
 */
export function expandExportPath(template: string, deckPath: string, workspaceFolderPath: string | null): string {
  const base = basename(deckPath);
  const ext = extname(deckPath);
  const vars: Record<string, string> = {
    fileDirname: dirname(deckPath),
    fileBasename: base,
    fileBasenameNoExtension: ext ? base.slice(0, -ext.length) : base,
    fileExtname: ext,
    workspaceFolder: workspaceFolderPath ?? dirname(deckPath),
  };
  const expanded = (template.trim() || "${fileDirname}/${fileBasenameNoExtension}.html").replace(
    /\$\{(\w+)\}/g,
    (match, name: string) => (name in vars ? vars[name] : match),
  );
  return normalize(expanded.startsWith("/") ? expanded : dirname(deckPath) + "/" + expanded);
}

/** `deck.html` → `deck.print.html` (any other name just gains `.print.html`). */
export function printVariantPath(htmlPath: string): string {
  return /\.html?$/i.test(htmlPath) ? htmlPath.replace(/(\.html?)$/i, ".print$1") : htmlPath + ".print.html";
}

/**
 * Does a change to project file `changedPath` call for re-rendering a deck
 * whose source is `deckSource`? (Both paths are project-relative.)
 *
 * Themes, bibliographies, images and fonts are resolved forgivingly across
 * the whole project, so any of those may matter. Another markdown file only
 * matters if the deck pulls it in with `{{< include >}}` — otherwise saving
 * one deck would needlessly re-render every other open deck in the folder.
 */
export function affectsDeck(changedPath: string, deckPath: string, deckSource: string | undefined): boolean {
  if (changedPath === deckPath) return true;
  if (isIgnoredProjectPath(changedPath)) return false;
  const ext = extname(changedPath).toLowerCase();
  if (ext === ".html" || ext === ".htm") return false; // exports, not inputs
  if (ext !== ".qmd" && ext !== ".md" && ext !== ".markdown") return true;
  if (deckSource === undefined) return true; // not rendered yet: be safe
  const name = basename(changedPath);
  for (const match of deckSource.matchAll(/\{\{<\s*include\s+([^\s>]+)\s*>\}\}/g)) {
    if (match[1] === changedPath || basename(match[1]) === name) return true;
  }
  return false;
}
