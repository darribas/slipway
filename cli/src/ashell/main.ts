// `slipway` for a-Shell on iPad / iPhone.
//
//   jsc ~/Documents/bin/slipway-ashell.js render deck.qmd
//
// a-Shell's `jsc` evaluates this script inside the terminal's WKWebView,
// synchronously, and gives it file access through a `jsc` object whose calls
// are blocking round-trips to the app. That web view has WebAssembly, so the
// whole pipeline runs right here — Slipway's JS stages and pandoc.wasm — with
// the synchronous variants of core's API. (Established by the Phase 4.2
// spikes, run on an iPad; see PHASES.md.)
//
// Three properties of that host shape this file:
//   - every run shares one page, so the bundle is an IIFE (no top-level
//     declarations to collide on the second run) …
//   - … and whatever is stored on globalThis survives until `jsc --reset`:
//     the instantiated pandoc is kept there, so only the first render in a
//     window pays for reading and compiling the 58 MB module;
//   - a script cannot set the command's exit status. Errors are printed;
//     the status is always 0;
//   - `jsc` prints the script's completion value, and only if that is a
//     string or a number (anything else, `undefined` included, is reported
//     as "returned a result of an unsupported type"). So every line is
//     collected here and the build's footer makes the collected text the
//     bundle's last value; it appears when the run ends. Nothing goes to
//     `console`: a-Shell shows that too, and each line came out twice (4.3c).

import {
  buildPrintVariant,
  buildRenderInputsSync,
  createPandocInstanceSync,
  paths,
  renderDeckSync,
  renderQuartoSync,
  sass,
} from "@slipway/core";
import type { ProjectFSSync, QuartoInstanceSync, RenderResult } from "@slipway/core";

import pkg from "../../package.json";
import { UsageError, USAGE, checkOutput, defaultOutputName, parseRenderArgs } from "../args";
import type { RenderArgs } from "../args";
import { guide } from "../guide";
import readme from "../../README-ashell.md";
import { base64ToBytes } from "./base64";

const { basename, dirname, extname, isIgnoredProjectPath, pathInside, resolvePath } = paths;

/** The object a-Shell's page provides (wasm.html). Paths may be relative to the shell's cwd. */
declare const jsc: {
  readFile(path: string): string;
  readFileBase64(path: string): string;
  writeFile(path: string, content: string): number;
  listFiles(dir: string): string[];
  isFile(path: string): boolean;
  isDirectory(path: string): boolean;
  getFileSize(path: string): number;
  makeFolder(path: string): unknown;
};
declare function prompt(message: string): string | null;

/** Everything this run prints, in order; handed to a-Shell at the end (see the footer in scripts/build.mjs). */
const printed: string[] = [];
const out = (line: string) => void printed.push(line);
const err = out;

const env: Record<string, string | undefined> =
  typeof process !== "undefined" && process.env ? (process.env as Record<string, string | undefined>) : {};

/** The shell's current directory (a-Shell answers this through the same bridge). */
function currentDirectory(): string {
  try {
    const cwd = prompt("jsc\npickDirectory\n");
    if (cwd && cwd.startsWith("/")) return cwd;
  } catch {
    /* fall through */
  }
  return env.PWD || ".";
}

/** The project folder, read through jsc. Same ignore rule and order as every other surface. */
function jscProjectFS(root: string): ProjectFSSync {
  const walk = (rel: string, found: string[]): string[] => {
    for (const name of jsc.listFiles(rel ? `${root}/${rel}` : root)) {
      if (name === "" || isIgnoredProjectPath(name)) continue;
      const path = rel ? `${rel}/${name}` : name;
      if (jsc.isDirectory(`${root}/${path}`)) walk(path, found);
      else found.push(path);
    }
    return found;
  };
  return {
    listFiles: () => walk("", []).sort(),
    isFile: (path) => jsc.isFile(resolvePath(root, path)),
    readText: (path) => jsc.readFile(resolvePath(root, path)),
    readBytes: (path) => base64ToBytes(jsc.readFileBase64(resolvePath(root, path))),
  };
}

/** The folder this script is in. */
function scriptDir(cwd: string): string | undefined {
  const script = typeof process !== "undefined" && process.argv && process.argv[1];
  return script ? dirname(resolvePath(cwd, script, env.HOME)) : undefined;
}

/** The first of `candidates` that is a file. */
function findFile(name: string, candidates: Array<string | undefined>, hint: string): string {
  const paths = candidates.filter((p): p is string => !!p);
  for (const path of paths) if (jsc.isFile(path)) return path;
  throw new Error(`${name} not found (looked in: ${paths.join(", ")}). ${hint}`);
}

function readWasm(path: string): Uint8Array {
  const size = jsc.getFileSize(path);
  const bytes = base64ToBytes(jsc.readFileBase64(path));
  if (bytes.length !== size || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error(`${path} did not load intact (${bytes.length} of ${size} bytes)`);
  }
  return bytes;
}

const QUARTO_KEY = "__slipwayQuarto";

interface Cached {
  version: string;
  wasmPath: string;
  wasmSize: number;
  instance: unknown;
}

/** The engine this window has already started from the same file, or a fresh one from `start`. */
function loadEngine<T>(name: string, cacheKey: string, wasmPath: string, verbose: boolean, start: () => T): T {
  const store = globalThis as unknown as Record<string, Cached | undefined>;
  const wasmSize = jsc.getFileSize(wasmPath);
  const cached = store[cacheKey];
  if (cached && cached.version === pkg.version && cached.wasmPath === wasmPath && cached.wasmSize === wasmSize) {
    if (verbose) err(`info: reusing the ${name} instance loaded earlier in this window`);
    return cached.instance as T;
  }
  err(`slipway: loading ${name} (only the first render in a window takes this long)…`);
  const t0 = Date.now();
  const instance = start();
  store[cacheKey] = { version: pkg.version, wasmPath, wasmSize, instance };
  if (verbose) err(`info: ${name} loaded in ${Date.now() - t0} ms`);
  return instance;
}

function renderWithPandoc(path: string, fs: ProjectFSSync, cwd: string, verbose: boolean): RenderResult {
  const dir = scriptDir(cwd);
  const wasmPath = findFile(
    "pandoc.wasm",
    [env.SLIPWAY_PANDOC_WASM, dir && `${dir}/pandoc.wasm`, env.HOME && `${env.HOME}/Documents/bin/pandoc.wasm`],
    "It must sit next to slipway-ashell.js — see the install steps.",
  );
  const inputs = buildRenderInputsSync(path, fs);
  const pandoc = loadEngine("pandoc", "__slipwayPandoc", wasmPath, verbose, () => {
    const instance = createPandocInstanceSync(readWasm(wasmPath), (line) => err(line));
    const t = instance.timings;
    if (verbose) err(`info: pandoc start: compile ${t.compileMs}, instantiate ${t.instantiateMs}, runtime ${t.haskellInitMs} ms`);
    return instance;
  });
  return renderDeckSync(pandoc, inputs);
}

function renderWithQuarto(path: string, fs: ProjectFSSync, cwd: string, verbose: boolean): RenderResult {
  const dir = scriptDir(cwd);
  const wasmPath = findFile(
    "quarto.wasm",
    [
      env.SLIPWAY_QUARTO && `${env.SLIPWAY_QUARTO}/quarto.wasm`,
      dir && `${dir}/quarto/quarto.wasm`,
      env.HOME && `${env.HOME}/Documents/bin/quarto/quarto.wasm`,
    ],
    "The quarto engine is a separate download: sh ~/Documents/bin/slipway-update.sh quarto",
  );
  const quarto = loadEngine("quarto", QUARTO_KEY, wasmPath, verbose, () => {
    // The script that goes with this wasm: a function body returning its module (quarto/bundle.mjs).
    const glue = jsc.readFile(`${dirname(wasmPath)}/quarto-sync.js`);
    const { createQuartoInstanceSync } = new Function(glue)() as {
      createQuartoInstanceSync(wasm: Uint8Array, hostSass: typeof sass): QuartoInstanceSync;
    };
    return createQuartoInstanceSync(readWasm(wasmPath), sass);
  });
  try {
    return renderQuartoSync(quarto, path, fs);
  } catch (e) {
    // An instance that crashed can't be trusted with the next render.
    delete (globalThis as Record<string, unknown>)[QUARTO_KEY];
    throw e;
  }
}
/** `mkdir -p`: jsc.makeFolder makes one level, and reports failure in its result. */
function makeFolders(dir: string): void {
  if (jsc.isDirectory(dir)) return;
  const parent = dirname(dir);
  if (parent !== dir) makeFolders(parent);
  try {
    jsc.makeFolder(dir);
  } catch {
    /* checked below */
  }
  if (!jsc.isDirectory(dir)) throw new Error(`could not create the output folder ${dir}`);
}

function render(args: RenderArgs): void {
  const cwd = currentDirectory();
  const deck = resolvePath(cwd, args.deck, env.HOME);
  if (!jsc.isFile(deck)) throw new UsageError(`deck not found: ${args.deck}`);
  const root = args.root ? resolvePath(cwd, args.root, env.HOME) : paths.findProjectRoot(deck, (p) => jsc.isFile(p));
  if (!jsc.isDirectory(root)) throw new UsageError(`project root is not a directory: ${args.root ?? root}`);
  const deckPath = pathInside(root, deck);
  if (!deckPath) throw new UsageError(`the deck is not inside the project root (${root})`);
  const target = args.output
    ? resolvePath(cwd, args.output, env.HOME)
    : `${dirname(deck)}/${defaultOutputName(basename(deck).slice(0, basename(deck).length - extname(deck).length), args.print)}`;
  checkOutput(target, deck, args.output ?? target);

  const renderWith = args.engine === "quarto" ? renderWithQuarto : renderWithPandoc;
  const result = renderWith(deckPath, jscProjectFS(root), cwd, args.verbose);
  for (const d of result.diagnostics) {
    if (d.severity === "warning") err(`warning: ${d.message}`);
    else if (args.verbose) err(`info: ${d.message}`);
  }
  if (result.stderr.trim()) err(result.stderr.trim());
  if (!result.ok) {
    if (!result.stderr.trim()) err(`error: ${args.engine} produced no output`);
    return;
  }

  const html = args.print ? buildPrintVariant(result.html) : result.html;
  makeFolders(dirname(target));
  jsc.writeFile(target, html);
  // The content travels to the app as one message; make sure all of it landed.
  const expected = new TextEncoder().encode(html).length;
  const written = jsc.getFileSize(target);
  if (written !== expected) throw new Error(`${target} was not written intact (${written} of ${expected} bytes)`);
  out(`Output created: ${pathInside(cwd, target) ?? target}`);
}

function main(argv: string[]): void {
  const [command, ...rest] = argv;
  try {
    if (command === undefined || command === "-h" || command === "--help" || command === "help") {
      out(USAGE.trimEnd());
    } else if (command === "-V" || command === "--version") {
      out(pkg.version);
    } else if (rest.includes("-h") || rest.includes("--help")) {
      out(USAGE.trimEnd());
    } else if (command === "guide") {
      out(guide(readme, rest.join(" ")));
    } else if (command === "render") {
      render(parseRenderArgs(rest));
    } else {
      throw new UsageError(`unknown command: ${command}`);
    }
  } catch (e) {
    if (e instanceof UsageError) err(`slipway: ${e.message}\nTry 'slipway --help'.`);
    else err(`error: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// process.argv is ["jsc", "<this script>", …arguments].
main(typeof process !== "undefined" && process.argv ? process.argv.slice(2) : []);
(globalThis as Record<string, unknown>).__slipwayPrinted = printed.join("\n");
