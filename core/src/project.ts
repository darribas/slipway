// Resolve a deck into the bundle of files the renderer needs, reading the
// project through a small file-system interface each surface implements
// (IndexedDB in the PWA, workspace.fs in the VS Code extension, node:fs in
// the CLI). Keeping the resolution rules here is what makes
// `theme: ../assets/imago.scss` behave identically everywhere.

import { extractDeclarations, normalizeSource } from "./frontmatter";
import { MEDIA_EXTENSIONS } from "./media";
import { resolveDeclaredPath } from "./path-resolve";
import { normalize } from "./paths";
import { fontUrls, hasComputedUrls, includePaths, mentions, parentPaths } from "./references";
import type { RenderDiagnostic, RenderInputs } from "./types";

export interface ProjectFS {
  /**
   * Every file in the project, as POSIX paths relative to the project root.
   * The order matters when a deck declares no theme / bibliography (the
   * first .scss / .css / .bib wins) and when an image is referenced by a
   * basename two files share (the last one wins), so implementations should
   * return a sorted list.
   */
  listFiles(): Promise<string[]>;
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  /**
   * Is there a file at this path? Only asked about paths that lead out of
   * the project (`../assets/theme.scss` from a deck at its root), which
   * listFiles() doesn't cover; when it says yes, the read calls get the same
   * path. Leave it out where nothing exists outside the project.
   */
  isFile?(path: string): Promise<boolean>;
}

const FONT_EXTENSIONS = new Set(["woff2", "woff", "ttf", "otf"]);
const INCLUDE_EXTENSIONS = new Set(["qmd", "md", "markdown"]);

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** POSIX path of project file `to`, relative to project folder `fromDir` ("" = root). */
export function relativeTo(fromDir: string, to: string): string {
  const from = fromDir ? fromDir.split("/") : [];
  const target = to.split("/");
  let common = 0;
  while (common < from.length && common < target.length - 1 && from[common] === target[common]) common++;
  return [...Array(from.length - common).fill(".."), ...target.slice(common)].join("/");
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function extOf(path: string): string {
  return path.split(".").pop()?.toLowerCase() ?? "";
}

/** A synchronous ProjectFS, for hosts whose file access is blocking (a-Shell's jsc). */
export interface ProjectFSSync {
  listFiles(): string[];
  readText(path: string): string;
  readBytes(path: string): Uint8Array;
  isFile?(path: string): boolean;
}

// The rules below are one generator that *asks* for file access instead of
// performing it, so the asynchronous and synchronous entry points share every
// line of them.
type FileRequest =
  | { op: "list" }
  | { op: "isFile"; path: string }
  | { op: "text"; path: string }
  | { op: "bytes"; path: string };
export type Gather<T> = Generator<FileRequest, T, unknown>;

export function* listFiles(): Gather<string[]> {
  return (yield { op: "list" }) as string[];
}
export function* isFile(path: string): Gather<boolean> {
  return (yield { op: "isFile", path }) as boolean;
}
export function* readText(path: string): Gather<string> {
  return (yield { op: "text", path }) as string;
}
function* readBytes(path: string): Gather<Uint8Array> {
  return (yield { op: "bytes", path }) as Uint8Array;
}

export function* gatherInputs(qmdPath: string): Gather<RenderInputs> {
  const qmd = normalizeSource(yield* readText(qmdPath));
  const all = yield* listFiles();
  const listed = new Set(all);
  const deckDir = dirOf(qmdPath);
  const declared = extractDeclarations(qmd);
  const diagnostics: RenderDiagnostic[] = [];

  // A reference taken literally, the way Quarto and a browser would: relative
  // to the folder of the file that makes it. This is also the only way to
  // reach a file outside the project folder.
  function* resolveExactly(ref: string, fromDir: string): Gather<string | null> {
    if (ref.startsWith("/")) return null;
    const path = normalize(fromDir ? `${fromDir}/${ref}` : ref);
    if (listed.has(path)) return path;
    return path.startsWith("../") && (yield* isFile(path)) ? path : null;
  }

  // Theme and bibliography. Taken literally first, then with path resolution
  // that tolerates `../` segments and basename shorthand; the first .scss /
  // .css / .bib in the project only when nothing is declared or the declared
  // path leads nowhere.
  function* resolveDeclared(what: string, ref: string | null, fallbacks: string[]): Gather<string | null> {
    const found = ref ? (yield* resolveExactly(ref, deckDir)) ?? resolveDeclaredPath(ref, all) : null;
    if (found) return found;
    let fallback: string | null = null;
    for (const ext of fallbacks) fallback ??= all.find((p) => p.toLowerCase().endsWith(ext)) ?? null;
    if (ref && fallbacks.some((ext) => ref.toLowerCase().endsWith(ext))) {
      diagnostics.push({
        severity: "warning",
        message: `${what} "${ref}" not found; ${fallback ? `using ${fallback}` : `rendering without a ${what}`}`,
      });
    }
    return fallback;
  }
  const themePath = yield* resolveDeclared("theme", declared.theme, [".scss", ".css"]);
  const bibPath = yield* resolveDeclared("bibliography", declared.bib, [".bib"]);
  const stylesheet = themePath ? yield* readText(themePath) : "";
  const bib = bibPath ? yield* readText(bibPath) : null;

  // The citation style has no fallback file: without one, pandoc's default
  // (Chicago author-date) applies. A missing file must not reach pandoc,
  // which would refuse to render.
  let csl: string | null = null;
  if (declared.csl) {
    const cslPath = (yield* resolveExactly(declared.csl, deckDir)) ?? resolveDeclaredPath(declared.csl, all);
    const problem = (what: string) =>
      diagnostics.push({ severity: "warning", message: `citation style "${declared.csl}" ${what}; using the default style` });
    if (!cslPath) problem("not found");
    else {
      csl = yield* readText(cslPath);
      // Many journals' .csl files only point at the style they share.
      const parent = /<link\b[^>]*\brel="independent-parent"[^>]*>/.exec(csl)?.[0].match(/\bhref="([^"]*)"/)?.[1];
      if (parent) {
        problem(`only refers to another style (download ${parent} instead)`);
        csl = null;
      }
    }
  }

  // Includes are keyed by basename, project path and path relative to the
  // deck, from least to most specific, so the exact file wins over another
  // one of the same name. Between two files with the same name and only that
  // to go by, the first one wins.
  const includes = new Map<string, string>();
  const wanted = includePaths(qmd);
  const wantedNames = new Set(wanted.map(nameOf));
  const includeFiles = all.filter((p) => INCLUDE_EXTENSIONS.has(extOf(p)) && p !== qmdPath && wantedNames.has(nameOf(p)));
  for (const ref of wanted) {
    const path = yield* resolveExactly(ref, deckDir);
    if (path && path !== qmdPath && !includeFiles.includes(path)) includeFiles.push(path);
  }
  const includeTexts: string[] = [];
  for (const p of includeFiles) includeTexts.push(normalizeSource(yield* readText(p)));
  includeFiles.forEach((p, i) => { if (!includes.has(nameOf(p))) includes.set(nameOf(p), includeTexts[i]); });
  includeFiles.forEach((p, i) => includes.set(p, includeTexts[i]));
  includeFiles.forEach((p, i) => includes.set(relativeTo(deckDir, p), includeTexts[i]));
  for (const ref of wanted) {
    const exact = includes.get(normalize(ref)); // `./_part.qmd`
    if (exact !== undefined) includes.set(ref, exact);
  }

  // Images and videos the deck mentions, and fonts the theme does. Reading and encoding
  // the rest of the project's assets would only cost time and memory.
  const texts = [qmd, ...new Set(includes.values())];
  const mentioned = mentions(texts);
  const allFonts = hasComputedUrls(stylesheet);
  const assetPaths: string[] = [];
  for (const ref of new Set(texts.flatMap(parentPaths))) {
    if (!MEDIA_EXTENSIONS.has(extOf(ref))) continue;
    const path = yield* resolveExactly(ref, deckDir);
    if (path && !listed.has(path)) assetPaths.push(path);
  }
  for (const p of all) {
    const ext = extOf(p);
    if (MEDIA_EXTENSIONS.has(ext) ? mentioned(nameOf(p)) : FONT_EXTENSIONS.has(ext) && (allFonts || stylesheet.includes(nameOf(p)))) {
      assetPaths.push(p);
    }
  }
  for (const url of new Set(themePath ? fontUrls(stylesheet) : [])) {
    const path = yield* resolveExactly(url, dirOf(themePath!));
    if (path && !listed.has(path)) assetPaths.push(path);
  }

  // Each asset is reachable under three keys, set from least to most specific
  // so the precise ones win when two keys coincide:
  //   1. its basename — the forgiving lookup decks and themes have always
  //      relied on (`plate.jpg`; font url()s match by basename too). When two
  //      files share a basename the later one wins this key.
  //   2. its project path (`assets/images/plate.jpg`).
  //   3. its path relative to the deck (`../assets/images/plate.jpg` from
  //      demos/), so an image reference resolves exactly as a browser or
  //      `quarto render` would resolve it.
  // The same bytes back every key; the renderer encodes each file once.
  const bytes: Uint8Array[] = [];
  for (const p of assetPaths) bytes.push(yield* readBytes(p));
  const assets = new Map<string, Uint8Array>();
  assetPaths.forEach((p, i) => assets.set(nameOf(p), bytes[i]));
  assetPaths.forEach((p, i) => assets.set(p, bytes[i]));
  assetPaths.forEach((p, i) => assets.set(relativeTo(deckDir, p), bytes[i]));

  return {
    qmd,
    stylesheet,
    stylesheetIsPrecompiled: themePath?.toLowerCase().endsWith(".css") ?? false,
    bib,
    csl,
    assets,
    includes,
    diagnostics,
  };
}

/** Run a gathering generator against a project. */
export async function gather<T>(steps: Gather<T>, fs: ProjectFS): Promise<T> {
  let step = steps.next();
  while (!step.done) {
    const want = step.value;
    step = steps.next(
      want.op === "list" ? await fs.listFiles()
      : want.op === "isFile" ? (await fs.isFile?.(want.path)) ?? false
      : want.op === "text" ? await fs.readText(want.path)
      : await fs.readBytes(want.path),
    );
  }
  return step.value;
}

/** gather() for a synchronous file system. */
export function gatherSync<T>(steps: Gather<T>, fs: ProjectFSSync): T {
  let step = steps.next();
  while (!step.done) {
    const want = step.value;
    step = steps.next(
      want.op === "list" ? fs.listFiles()
      : want.op === "isFile" ? fs.isFile?.(want.path) ?? false
      : want.op === "text" ? fs.readText(want.path)
      : fs.readBytes(want.path),
    );
  }
  return step.value;
}

/**
 * Resolve a deck path into the bundle of files needed for rendering: the .qmd
 * itself, the project's theme stylesheet (.scss preferred; .css accepted as
 * already-compiled), the bib, and the images, fonts and includes it uses.
 * Only files the deck or its theme mentions are read.
 */
export function buildRenderInputs(qmdPath: string, fs: ProjectFS): Promise<RenderInputs> {
  return gather(gatherInputs(qmdPath), fs);
}

/** buildRenderInputs for a synchronous file system. Same rules, same result. */
export function buildRenderInputsSync(qmdPath: string, fs: ProjectFSSync): RenderInputs {
  return gatherSync(gatherInputs(qmdPath), fs);
}
