import { compileScss } from "./sass";
import { preprocessDeck } from "./preprocess";
import { extractDeclarations } from "./frontmatter";
import { injectRevealConfigOverride, injectSandboxCompat, inlineFontUrls, inlineKatexAssets, inlineRevealAssets, inlineThemeCss } from "./inline-assets";
import { base64Encode, now } from "./host";
import { FONT_EXTENSIONS, IMAGE_EXTENSIONS } from "./project";
import type { PandocInstanceSync } from "./pandoc-sync.js";
import type {
  PandocInstance,
  PandocJob,
  PandocOutput,
  RenderDiagnostic,
  RenderInputs,
  RenderResult,
} from "./types";


function mimeFor(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return (
    {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      woff2: "font/woff2",
      woff: "font/woff",
      ttf: "font/ttf",
      otf: "font/otf",
    }[ext] ?? "application/octet-stream"
  );
}

function bytesToDataUri(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${base64Encode(bytes)}`;
}

/**
 * Everything that happens before pandoc: compile the theme, turn image and
 * font assets into data URIs, preprocess the deck, and decide the exact
 * pandoc invocation. The returned job is what `pandoc.convert()` is called
 * with — or, where pandoc runs out of process (a-Shell), what gets written
 * to disk for a `pandoc --defaults` run.
 */
export function prepareRender(inputs: RenderInputs): PandocJob {
  const t0 = now();
  const diagnostics: RenderDiagnostic[] = [...(inputs.diagnostics ?? [])];

  // The stylesheet may be either Sass source (compile via Dart Sass) or
  // already-compiled CSS (use as-is). Empty string means no theme in the
  // project; skip the entire CSS plumbing in that case.
  let css = inputs.stylesheet
    ? inputs.stylesheetIsPrecompiled
      ? inputs.stylesheet
      : compileScss(inputs.stylesheet, diagnostics)
    : "";

  // Build the asset-URI maps: images get inlined into the markdown, fonts
  // get inlined into the compiled theme CSS. Both must become data URIs
  // because the deck renders in a null-origin sandboxed iframe where
  // relative URLs (and external CDN fetches) don't resolve.
  // A file can sit under several keys (basename, project path, deck-relative
  // path — see buildRenderInputs), so encode each distinct file once. Fonts
  // are matched by basename in the CSS, so only basename keys feed fontUris.
  const assetUris = new Map<string, string>();
  const fontUris = new Map<string, string>();
  const encoded = new Map<Uint8Array, string>();
  const uriFor = (name: string, bytes: Uint8Array): string => {
    let uri = encoded.get(bytes);
    if (!uri) encoded.set(bytes, (uri = bytesToDataUri(bytes, mimeFor(name))));
    return uri;
  };
  for (const [name, bytes] of inputs.assets) {
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    if (IMAGE_EXTENSIONS.has(ext)) {
      assetUris.set(name, uriFor(name, bytes));
    } else if (FONT_EXTENSIONS.has(ext) && !name.includes("/")) {
      fontUris.set(name, uriFor(name, bytes));
    }
  }

  // Embed self-hosted theme fonts as data URIs before the CSS is inlined.
  if (css) css = inlineFontUrls(css, fontUris);

  const { qmd } = preprocessDeck(inputs.qmd, { assetUris, includes: inputs.includes });

  const files: Record<string, string | Uint8Array> = {};
  if (css) files["theme.css"] = css;
  if (inputs.bib) files["references.bib"] = inputs.bib;
  if (inputs.bib && inputs.csl) files["style.csl"] = inputs.csl;

  const options: Record<string, unknown> = {
    from: "markdown",
    to: "revealjs",
    standalone: true,
    "slide-level": 2,
    "html-math-method": "katex",
    // theme=white loads reveal.js's white.css as the base, so an imago-style
    // SCSS file (which assumes a light base and overrides .dark/.light slide
    // variants) is no longer fighting the default black.css cascade.
    variables: { theme: "white" },
    ...(css ? { css: ["theme.css"] } : {}),
    ...(inputs.bib ? { citeproc: true, bibliography: "references.bib" } : {}),
    ...(files["style.csl"] ? { csl: "style.csl" } : {}),
  };
  const declared = extractDeclarations(inputs.qmd);

  return {
    options,
    stdin: qmd,
    files,
    ctx: {
      css,
      revealOverrides: declared.revealjsOptions,
      bibDeclared: declared.bib != null,
      diagnostics,
      t0,
    },
  };
}

/**
 * With a bibliography in play pandoc reads every `@word` as a citation, and
 * turns an unknown one into "(word?)". That is right for `[@word]`, which can
 * only be a citation, but a bare `@word` is as likely a social-media handle:
 * put those back as written.
 */
function restoreHandles(html: string, source: string): { html: string; handles: Set<string> } {
  const handles = new Set<string>();
  const restored = html.replace(
    /<span\s+class="citation"\s+data-cites="([^"\s]+)">[^<]{0,2}<strong>([^<]*)\?<\/strong>[^<]{0,2}<\/span>/g,
    (match, key: string, shown: string) => {
      if (key !== shown) return match;
      const k = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // Not the start of a longer key; in [brackets], unless those are a link's text.
      const at = `@${k}(?![\\w:.#$%&+?<>~/-]*\\w)`;
      const citation = new RegExp(`\\[[^\\[\\]]*${at}[^\\[\\]]*\\](?![(\\[{])|-${at}|${at}\\s*\\[`);
      if (citation.test(source)) return match;
      handles.add(key);
      return `@${key}`;
    },
  );
  return { html: restored, handles };
}

/**
 * Everything that happens after pandoc: turn its standalone revealjs HTML
 * into a self-contained deck.
 */
export function finalizeRender(job: PandocJob, out: PandocOutput): RenderResult {
  // `warnings` is pandoc's messages only (what the PWA has always shown);
  // `diagnostics` adds the Sass messages collected before pandoc ran.
  const diagnostics: RenderDiagnostic[] = [...job.ctx.diagnostics];
  const warnings: string[] = [];
  const { html: withHandles, handles } = job.files["references.bib"]
    ? restoreHandles(out.stdout, job.stdin)
    : { html: out.stdout, handles: new Set<string>() };
  for (const w of out.warnings) {
    let message: string;
    let severity: RenderDiagnostic["severity"] = "warning";
    if (typeof w === "string") message = w;
    else if (w && typeof w === "object" && "pretty" in w) {
      message = String((w as { pretty: unknown }).pretty);
      if ((w as { verbosity?: unknown }).verbosity === "INFO") severity = "info";
    } else message = JSON.stringify(w);
    // `@darribas` in a deck that never asked for a bibliography isn't a
    // missing citation; where there is one it may be a typo, so say it.
    const missing = /^Citeproc: citation (\S+) not found$/.exec(message.trim());
    if (missing && handles.has(missing[1])) {
      if (!job.ctx.bibDeclared) severity = "info";
      message = `${message} (shown as plain text: @${missing[1]})`;
    }
    diagnostics.push({ severity, message });
    warnings.push(message);
  }

  // Five post-pandoc passes:
  //   1. Sandbox-compat polyfill (localStorage/sessionStorage/history shims so
  //      reveal.js plugins don't crash inside the sandboxed iframe).
  //   2. Reveal.js core + plugins (eliminates external CDN deps).
  //   3. KaTeX JS + CSS with fonts inlined as data URIs (eliminates the
  //      jsdelivr CDN dep; fonts work in the null-origin sandboxed iframe).
  //   4. Our compiled theme.css (pandoc only emits a <link> pointing at the
  //      VFS path, which the iframe can't resolve — see inlineThemeCss).
  //   5. The user's `format.revealjs.*` options applied via Reveal.configure()
  //      after init, so boolean-false options like `controls: false` actually
  //      take effect (pandoc's template skips them).
  let html = injectSandboxCompat(withHandles);
  html = inlineRevealAssets(html);
  html = inlineKatexAssets(html);
  html = inlineThemeCss(html, job.ctx.css);
  html = injectRevealConfigOverride(html, job.ctx.revealOverrides);

  return {
    html,
    warnings,
    diagnostics,
    stderr: out.stderr,
    ok: out.stdout.trim() !== "",
    durationMs: now() - job.ctx.t0,
  };
}

/** prepare → pandoc.convert → finalize, for hosts that run pandoc in-process. */
export async function renderDeck(
  pandoc: PandocInstance,
  inputs: RenderInputs,
): Promise<RenderResult> {
  const job = prepareRender(inputs);
  const out = await pandoc.convert(job.options, job.stdin, job.files);
  return finalizeRender(job, out);
}

/** renderDeck for a synchronous pandoc instance (see pandoc-sync.js). */
export function renderDeckSync(pandoc: PandocInstanceSync, inputs: RenderInputs): RenderResult {
  const job = prepareRender(inputs);
  return finalizeRender(job, pandoc.convert(job.options, job.stdin, job.files));
}
