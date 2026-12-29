// Command-line surface shared by the Node CLI (cli.ts) and the a-Shell
// adapter (ashell/main.ts). Pure: no Node or host imports.

import pkg from "../package.json";

export const USAGE = `slipway ${pkg.version} — render Quarto-flavoured reveal.js decks, fully offline

Usage:
  slipway render <deck.qmd> [-o <out.html>] [-e <engine>] [--root <dir>] [--print] [--verbose]
  slipway guide [topic]
  slipway --version
  slipway --help

Options:
  -o, --output <file>  Where to write the HTML (default: <deck>.html next to the
                       deck, or <deck>-print.html with --print). Must end in .html;
                       missing folders are created.
  -e, --engine <name>  What renders the deck: pandoc (the default) or quarto, which is
                       Quarto 2 (experimental, a separate download; see the guide)
      --root <dir>     Project folder: where the theme, bibliography, images, fonts
                       and includes are looked up. Default: the nearest folder above
                       the deck containing _quarto.yml, else the deck's own folder,
                       wherever the command is run from. Paths starting with ../ in
                       the deck reach outside it.
      --print          Write the print variant instead (opens the browser's print
                       dialog, one slide per page — for saving as PDF)
  -v, --verbose        Also show pandoc's informational notes
  -h, --help           Show this help
  -V, --version        Show the version

Guide: 'slipway guide' prints the full guide, offline; 'slipway guide images' only
the part about images. Also: install, new deck, theme, citations, update, …

Exit codes: 0 rendered · 1 render error · 2 usage error or file not found
`;

export class UsageError extends Error {}

export interface RenderArgs {
  deck: string;
  output?: string;
  engine: "pandoc" | "quarto";
  root?: string;
  print: boolean;
  verbose: boolean;
}

function engineName(name: string): RenderArgs["engine"] {
  if (name === "pandoc" || name === "quarto") return name;
  if (name === "q2") return "quarto";
  throw new UsageError(`unknown engine: ${name} (pandoc or quarto)`);
}

export function parseRenderArgs(args: string[]): RenderArgs {
  const out: RenderArgs = { deck: "", engine: "pandoc", print: false, verbose: false };
  const positional: string[] = [];
  const value = (flag: string, i: number): string => {
    const v = args[i];
    if (v === undefined) throw new UsageError(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-o" || arg === "--output") out.output = value(arg, ++i);
    else if (arg.startsWith("--output=")) out.output = arg.slice("--output=".length);
    else if (arg === "-e" || arg === "--engine") out.engine = engineName(value(arg, ++i));
    else if (arg.startsWith("--engine=")) out.engine = engineName(arg.slice("--engine=".length));
    else if (arg === "--root") out.root = value(arg, ++i);
    else if (arg.startsWith("--root=")) out.root = arg.slice("--root=".length);
    else if (arg === "--print") out.print = true;
    else if (arg === "-v" || arg === "--verbose") out.verbose = true;
    else if (arg === "--") positional.push(...args.slice(i + 1)), (i = args.length);
    else if (arg.startsWith("-") && arg !== "-") throw new UsageError(`unknown option: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length === 0) throw new UsageError("render needs a deck: slipway render <deck.qmd>");
  if (positional.length > 1) throw new UsageError(`render takes one deck, got ${positional.length}`);
  out.deck = positional[0];
  return out;
}

/** The file name a render writes to when -o isn't given. */
export function defaultOutputName(deckStem: string, print: boolean): string {
  return `${deckStem}${print ? "-print" : ""}.html`;
}

/**
 * Refuse an output path that could destroy something the author wrote: the
 * deck itself, or any file that isn't HTML (`-o deck.qmd` used to replace the
 * deck with its own render). Both paths absolute.
 */
export function checkOutput(target: string, deck: string, asTyped: string): void {
  if (target === deck) throw new UsageError(`the output would overwrite the deck (${asTyped})`);
  if (!/\.html?$/i.test(target)) throw new UsageError(`the output must be an .html file, got ${asTyped}`);
}
