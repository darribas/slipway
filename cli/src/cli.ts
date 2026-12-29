// The `slipway` command. Everything here is a plain function of
// (argv, environment) → exit code so tests can call it in-process; bin.ts is
// the thin executable wrapper.

import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { buildPrintVariant, createPandocInstance, pandocEngine, quartoEngine, sass } from "@slipway/core";
import type { Engine, QuartoInstance } from "@slipway/core";

import pkg from "../package.json";
import { UsageError, USAGE, checkOutput, defaultOutputName, parseRenderArgs } from "./args";
import type { RenderArgs } from "./args";
import { guide } from "./guide";
import { nodeProjectFS } from "./node-fs";
import { findProjectRoot, isInside, toProjectPath } from "./root";

export const EXIT_OK = 0;
export const EXIT_RENDER_ERROR = 1; // the deck could not be rendered
export const EXIT_USAGE = 2; // bad arguments, or a file that isn't there

export interface CliEnv {
  cwd: string;
  /** Absolute path of pandoc.wasm. */
  wasmPath: string;
  /** Folder holding quarto.mjs and quarto.wasm (built by quarto/build.sh); need not exist. */
  quartoDir: string;
  /** What `slipway guide` prints: README.md. */
  readme: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

async function loadEngine(name: RenderArgs["engine"], env: CliEnv): Promise<Engine> {
  if (name === "pandoc") return pandocEngine(await createPandocInstance(await readFile(env.wasmPath)));
  const [glue, wasm] = ["quarto.mjs", "quarto.wasm"].map((file) => join(env.quartoDir, file));
  if (!existsSync(glue) || !existsSync(wasm)) {
    throw new Error(
      `the quarto engine is not installed: quarto.mjs and quarto.wasm should be in ${env.quartoDir} (see 'slipway guide quarto')`,
    );
  }
  const { createQuartoInstance } = (await import(/* @vite-ignore */ pathToFileURL(glue).href)) as {
    createQuartoInstance(wasm: Uint8Array, hostSass: typeof sass): Promise<QuartoInstance>;
  };
  return quartoEngine(await createQuartoInstance(await readFile(wasm), sass));
}

async function render(args: RenderArgs, env: CliEnv): Promise<number> {
  const deckAbs = resolve(env.cwd, args.deck);
  if (!existsSync(deckAbs) || !statSync(deckAbs).isFile()) {
    throw new UsageError(`deck not found: ${args.deck}`);
  }
  const root = findProjectRoot(deckAbs, env.cwd, args.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new UsageError(`project root is not a directory: ${args.root ?? root}`);
  }
  if (!isInside(root, deckAbs)) {
    throw new UsageError(`the deck is not inside the project root (${root})`);
  }
  const outAbs = args.output
    ? resolve(env.cwd, args.output)
    : join(dirname(deckAbs), defaultOutputName(basename(deckAbs, extname(deckAbs)), args.print));
  checkOutput(outAbs, deckAbs, args.output ?? outAbs);

  let html: string;
  try {
    const engine = await loadEngine(args.engine, env);
    const result = await engine.render(toProjectPath(root, deckAbs), nodeProjectFS(root));
    for (const d of result.diagnostics) {
      if (d.severity === "warning") env.stderr(`warning: ${d.message}\n`);
      else if (args.verbose) env.stderr(`info: ${d.message}\n`);
    }
    if (result.stderr.trim()) env.stderr(result.stderr.trimEnd() + "\n");
    if (!result.ok) {
      if (!result.stderr.trim()) env.stderr(`error: ${engine.name} produced no output\n`);
      return EXIT_RENDER_ERROR;
    }
    html = args.print ? buildPrintVariant(result.html) : result.html;
  } catch (err) {
    env.stderr(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    return EXIT_RENDER_ERROR;
  }

  try {
    await mkdir(dirname(outAbs), { recursive: true });
    await writeFile(outAbs, html, "utf8");
  } catch (err) {
    env.stderr(`error: could not write ${args.output ?? outAbs}: ${err instanceof Error ? err.message : String(err)}\n`);
    return EXIT_RENDER_ERROR;
  }
  const shown = isInside(env.cwd, outAbs) ? relative(env.cwd, outAbs) : outAbs;
  env.stdout(`Output created: ${shown}\n`);
  return EXIT_OK;
}

export async function main(argv: string[], env: CliEnv): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === undefined || command === "-h" || command === "--help" || command === "help") {
      env.stdout(USAGE);
      return command === undefined ? EXIT_USAGE : EXIT_OK;
    }
    if (command === "-V" || command === "--version") {
      env.stdout(`${pkg.version}\n`);
      return EXIT_OK;
    }
    if (rest.includes("-h") || rest.includes("--help")) {
      env.stdout(USAGE);
      return EXIT_OK;
    }
    if (command === "guide") {
      env.stdout(guide(env.readme, rest.join(" ")) + "\n");
      return EXIT_OK;
    }
    if (command === "render") {
      return await render(parseRenderArgs(rest), env);
    }
    throw new UsageError(`unknown command: ${command}`);
  } catch (err) {
    if (err instanceof UsageError) {
      env.stderr(`slipway: ${err.message}\nTry 'slipway --help'.\n`);
      return EXIT_USAGE;
    }
    throw err;
  }
}
