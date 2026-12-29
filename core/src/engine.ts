// What turns a deck into HTML. An engine is given the deck's path and the
// project it lives in, not one renderer's idea of its inputs: the pandoc
// engine picks out the few files it needs, the Quarto engine hands the folder
// over and lets Quarto apply its own rules.

import { embedMedia } from "./media";
import { extractDeclarations } from "./frontmatter";
import { now } from "./host";
import { fontUris, injectSandboxCompat, inlineFontUrls } from "./inline-assets";
import { dirname, normalize } from "./paths";
import { buildRenderInputs, gather, gatherInputs, gatherSync, isFile, listFiles, readText } from "./project";
import type { Gather, ProjectFS, ProjectFSSync } from "./project";
import { renderDeck } from "./render";
import type { PandocInstance, QuartoInstance, QuartoInstanceSync, QuartoMessage, QuartoReply, RenderDiagnostic, RenderResult } from "./types";

export interface Engine {
  readonly name: "pandoc" | "quarto";
  /** Render the deck at `path`, relative to the project folder `fs` reads. */
  render(path: string, fs: ProjectFS): Promise<RenderResult>;
}

export function pandocEngine(pandoc: PandocInstance): Engine {
  return {
    name: "pandoc",
    render: async (path, fs) => renderDeck(pandoc, await buildRenderInputs(path, fs)),
  };
}

// Where q2 looks for the project in its in-memory file system.
const PROJECT = "/project";

// What q2 reads to render a deck. Images, videos and fonts stay out: it only
// writes their paths into the HTML, and they are embedded there afterwards.
const SOURCE_FILE = /\.(?:qmd|md|markdown|ya?ml|scss|sass|css|bib|csl|json|lua|html?)$/i;

interface QuartoSources {
  /** What to write into q2's file system, by absolute path. */
  files: Map<string, string>;
  /** Fonts, images and videos to embed afterwards. */
  assets: Map<string, Uint8Array>;
}

function* gatherSources(path: string): Gather<QuartoSources> {
  const { assets } = yield* gatherInputs(path);
  const files = new Map<string, string>();
  for (const file of yield* listFiles()) {
    if (SOURCE_FILE.test(file)) files.set(`${PROJECT}/${file}`, yield* readText(file));
  }
  // Files the deck declares from outside the project folder.
  const { theme, bib, csl } = extractDeclarations(yield* readText(path));
  for (const ref of [theme, bib, csl]) {
    const file = ref ? normalize(`${dirname(path)}/${ref}`) : "";
    if (file.startsWith("../") && (yield* isFile(file))) files.set(normalize(`${PROJECT}/${file}`), yield* readText(file));
  }
  return { files, assets };
}

function load(quarto: Omit<QuartoInstance, "render">, { files }: QuartoSources): void {
  quarto.clear();
  for (const [path, text] of files) quarto.write(path, text);
  // Quarto's default for math is a script from a CDN; MathML needs nothing.
  quarto.setMetadata("html-math-method: mathml");
}

/** From q2's reply to one self-contained document. */
function finish(quarto: Omit<QuartoInstance, "render">, out: QuartoReply, { assets }: QuartoSources, t0: number): RenderResult {
  const diagnostics = (out.warnings ?? []).map(toDiagnostic);
  const result = (html: string, stderr: string): RenderResult => ({
    html, warnings: diagnostics.map((d) => d.message), diagnostics, stderr, ok: !stderr, durationMs: now() - t0,
  });
  if (!out.success || out.html == null) {
    return result("", (out.error ?? "error: quarto produced no output").replaceAll(`${PROJECT}/`, ""));
  }
  if (out.format !== "revealjs") {
    return result("", `error: the deck's format is "${out.format}"; slides need "format: revealjs" in its frontmatter`);
  }
  const media = embedMedia(inlineLinkedFiles(out.html, quarto, fontUris(assets)), assets);
  diagnostics.push(...media.diagnostics);
  return result(injectSandboxCompat(media.html), "");
}

/** Quarto 2. `quarto` comes from createQuartoInstance() in quarto/dist/quarto.mjs. */
export function quartoEngine(quarto: QuartoInstance): Engine {
  return {
    name: "quarto",
    async render(path, fs) {
      const t0 = now();
      const sources = await gather(gatherSources(path), fs);
      load(quarto, sources);
      return finish(quarto, await quarto.render(`${PROJECT}/${path}`), sources, t0);
    },
  };
}

/** The Quarto engine without promises, for a-Shell. `quarto` comes from quarto/dist/quarto-sync.js. */
export function renderQuartoSync(quarto: QuartoInstanceSync, path: string, fs: ProjectFSSync): RenderResult {
  const t0 = now();
  const sources = gatherSync(gatherSources(path), fs);
  load(quarto, sources);
  return finish(quarto, quarto.render(`${PROJECT}/${path}`), sources, t0);
}

function toDiagnostic(w: QuartoMessage): RenderDiagnostic {
  const where = w.start_line ? `line ${w.start_line}: ` : "";
  const text = [w.title, w.problem].filter(Boolean).join(": ");
  const hints = w.hints?.length ? ` (${w.hints.join("; ")})` : "";
  return { severity: w.kind === "warning" ? "warning" : "info", message: `${where}${text}${hints}` };
}

/** Put the stylesheets and scripts q2 generated, which its HTML links to by path, into the document. */
function inlineLinkedFiles(html: string, quarto: Pick<QuartoInstance, "read">, fonts: Map<string, string>): string {
  return html
    .replace(/<link rel="stylesheet" href="(\/\.quarto\/[^"]+)"[^>]*>/g, (tag, path: string) => {
      const css = quarto.read(path);
      if (css == null) return tag;
      // Its base theme asks Google for Source Sans Pro.
      const local = css.replace(/@import\s*(?:url\(\s*)?(["'])https?:.*?\1\s*\)?[^;]*;/g, "");
      return `<style>\n${inlineFontUrls(local, fonts)}\n</style>`;
    })
    .replace(/<script src="(\/\.quarto\/[^"]+)"><\/script>/g, (tag, path: string) => {
      const js = quarto.read(path);
      return js == null ? tag : `<script>\n${js.replace(/<\/script/gi, "<\\/script")}\n</script>`;
    });
}
