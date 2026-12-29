// Render tests for @slipway/core.
//
// Primary suite: the slipway-demo template (the PWA's default seed deck,
// which lives under app/src/templates/ and doubles as core's main fixture).
// It exercises SCSS compilation, citations, incremental lists, two-column
// layouts, math, code blocks, and reveal.js config override — enough to
// catch any regression in the render pipeline before it reaches main.
//
// The imago-workshop deck under test/fixtures/ is a test-only fixture
// (not shipped with any surface) kept for a secondary round of assertions
// that cover features the demo deck doesn't (local PNG inlining, external
// URLs left intact, Imago-specific class names).

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import {
  buildPrintVariant,
  buildRenderInputs,
  paths,
  extractDeclarations,
  finalizeRender,
  inlineFontUrls,
  prepareRender,
  relativeTo,
  rebaseChildPath,
  renderDeck,
  resolveDeclaredPath,
  slideMap,
} from "../src/index";
import type { RenderInputs } from "../src/index";
import { base64Encode, base64EncodePure } from "../src/host";
import { loadPandoc } from "./helpers/pandoc";
import { memProjectFS } from "./helpers/project";
import { demoProject } from "../../themes/install.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
// The demo template with the bundled themes (themes/) installed under assets/.
const DEMO    = demoProject();
const IMAGO   = resolve(HERE, "fixtures/imago-workshop");
const FIGTREE = resolve(DEMO, "assets/fonts/figtree");

async function loadDemoInputs(): Promise<RenderInputs> {
  const [qmd, scss, bib, snippet] = await Promise.all([
    readFile(resolve(DEMO, "demos/slide.qmd"),  "utf8"),
    readFile(resolve(DEMO, "assets/theme.scss"),       "utf8"),
    readFile(resolve(DEMO, "assets/references.bib"),   "utf8"),
    readFile(resolve(DEMO, "demos/_snippet.qmd"), "utf8"),
  ]);
  return {
    qmd,
    stylesheet: scss,
    stylesheetIsPrecompiled: false,
    bib,
    assets: new Map(),
    includes: new Map([["_snippet.qmd", snippet]]),
  };
}

async function loadImagoInputs(): Promise<RenderInputs> {
  const [qmd, scss, bib, png] = await Promise.all([
    readFile(resolve(IMAGO, "slide.qmd"),          "utf8"),
    readFile(resolve(IMAGO, "imago.scss"),          "utf8"),
    readFile(resolve(IMAGO, "references.bib"),      "utf8"),
    readFile(resolve(IMAGO, "attention_paper.png")),
  ]);
  return {
    qmd,
    stylesheet: scss,
    stylesheetIsPrecompiled: false,
    bib,
    assets: new Map([["attention_paper.png", new Uint8Array(png)]]),
    includes: new Map(),
  };
}

// The seeded Imago theme: self-hosted Figtree fonts referenced from
// assets/imago.scss. Mirrors what buildRenderInputs() assembles at runtime —
// font files keyed by basename in the assets map.
async function loadSeededImagoInputs(): Promise<RenderInputs> {
  const fontFiles = [
    "figtree-latin-wght-normal.woff2",
    "figtree-latin-wght-italic.woff2",
    "figtree-latin-ext-wght-normal.woff2",
    "figtree-latin-ext-wght-italic.woff2",
  ];
  const [scss, ...fonts] = await Promise.all([
    readFile(resolve(DEMO, "assets/imago.scss"), "utf8"),
    ...fontFiles.map((f) => readFile(resolve(FIGTREE, f))),
  ]);
  const assets = new Map<string, Uint8Array>();
  fontFiles.forEach((name, i) => assets.set(name, new Uint8Array(fonts[i])));
  return {
    qmd: "---\ntitle: Imago probe\n---\n\n# Heading {.dark}\n\nBody text in [Figtree]{.orange}.\n",
    stylesheet: scss,
    stylesheetIsPrecompiled: false,
    bib: null,
    assets,
    includes: new Map(),
  };
}

// The seeded Journal theme: self-hosted ET Book (woff) referenced from
// assets/journal.scss.
async function loadSeededJournalInputs(): Promise<RenderInputs> {
  const ET = resolve(DEMO, "assets/fonts/et-book");
  const fontPaths: Record<string, string> = {
    "et-book-roman-line-figures.woff": "et-book-roman-line-figures/et-book-roman-line-figures.woff",
    "et-book-display-italic-old-style-figures.woff": "et-book-display-italic-old-style-figures/et-book-display-italic-old-style-figures.woff",
    "et-book-bold-line-figures.woff": "et-book-bold-line-figures/et-book-bold-line-figures.woff",
    "et-book-roman-old-style-figures.woff": "et-book-roman-old-style-figures/et-book-roman-old-style-figures.woff",
  };
  const scss = await readFile(resolve(DEMO, "assets/journal.scss"), "utf8");
  const assets = new Map<string, Uint8Array>();
  for (const [basename, rel] of Object.entries(fontPaths)) {
    assets.set(basename, new Uint8Array(await readFile(resolve(ET, rel))));
  }
  return {
    qmd: "---\ntitle: Journal probe\n---\n\n# A serif heading\n\nBody text in ET Book.\n",
    stylesheet: scss,
    stylesheetIsPrecompiled: false,
    bib: null,
    assets,
    includes: new Map(),
  };
}

const pandoc = await loadPandoc();

// ---------------------------------------------------------------------------
// Primary suite — slipway-demo template
// ---------------------------------------------------------------------------

describe("slipway-demo deck", () => {
  test("renders end-to-end through renderDeck()", async () => {
    const result = await renderDeck(pandoc, await loadDemoInputs());
    expect(result.html.length).toBeGreaterThan(50_000);
    expect(result.stderr).toBe("");
    expect(result.html).toMatch(/<title>/);
  }, 30_000);

  test("includes reveal.js + the compiled slipway theme", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    expect(html).toMatch(/reveal\.js/);
    expect(html).toContain('data-from="theme.css"');
    expect(html.toLowerCase()).toContain("#3a4a52"); // charcoal from theme.scss
    expect(html.toLowerCase()).toContain("#b8d6ee"); // sky from theme.scss
  }, 30_000);

  test("{{< include _snippet.qmd >}} expands inline into the rendered deck", async () => {
    // Regression guard for a Phase 1 latent bug: expandIncludes() existed but
    // buildRenderInputs never populated the includes map, so the demo's
    // include shortcode silently rendered as an invisible HTML comment.
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    expect(html).toContain("was included from");
    expect(html).not.toMatch(/include\s+_snippet\.qmd\s+not\s+found/);
  }, 30_000);

  test("seed theme.scss carries Quarto layer markers (round-trip compatibility)", async () => {
    // Real Quarto refuses any reveal.js theme SCSS without at least one layer
    // boundary (/*-- scss:defaults --*/, /*-- scss:rules --*/, etc.). Dart Sass
    // treats these as plain CSS comments so Slipway's render is unaffected, but
    // their presence is what lets a user `quarto render` an exported Slipway
    // project unchanged.
    const scss = await readFile(resolve(DEMO, "assets/theme.scss"), "utf8");
    expect(scss).toMatch(/\/\*--\s*scss:defaults\s*--\*\//);
    expect(scss).toMatch(/\/\*--\s*scss:rules\s*--\*\//);
  });

  test("accepts a pre-compiled .css stylesheet as-is", async () => {
    const inputs: RenderInputs = {
      qmd: "---\ntitle: CSS probe\n---\n\n# Hi\n",
      stylesheet: ".reveal { --probe-marker: rgb(123,45,67); }",
      stylesheetIsPrecompiled: true,
      bib: null,
      assets: new Map(),
      includes: new Map(),
    };
    const { html } = await renderDeck(pandoc, inputs);
    expect(html).toContain('data-from="theme.css"');
    expect(html).toContain("--probe-marker: rgb(123,45,67)");
  }, 30_000);

  test("inlines reveal.js and KaTeX — no external CDN refs left in the deck", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    const externalLinks   = html.match(/<link\b[^>]*href=["']https?:\/\/[^"']+["'][^>]*>/g)   ?? [];
    const externalScripts = html.match(/<script\b[^>]*src=["']https?:\/\/[^"']+["'][^>]*>/g)  ?? [];
    expect([...externalLinks, ...externalScripts]).toEqual([]);
    expect(html).toContain('data-from="https://unpkg.com/reveal.js@^5/dist/reveal.js"');
    expect(html).toContain('data-from="slipway:katex-js"');
    expect(html).toContain('data-from="slipway:katex-css"');
  }, 30_000);

  test("KaTeX fonts are inlined as data URIs — no relative font URLs remain", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    // All font-face src entries must be data URIs; no url(fonts/...) should survive.
    expect(html).not.toMatch(/url\(fonts\/KaTeX_/);
    expect(html).toMatch(/url\(data:font\/woff2;base64,/);
  }, 30_000);

  test("renders columns, incremental lists, and citations", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    expect(html).toMatch(/class="[^"]*\bcolumns\b/);
    expect(html).toMatch(/class="[^"]*\bfragment\b/);
    expect(html).toContain('id="refs"');
    expect(html).toMatch(/csl-(entry|bib)/);
  }, 30_000);

  test("renders footnotes", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    expect(html).toMatch(/footnote/i);
  }, 30_000);

  test("renders math via KaTeX", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    expect(html).toMatch(/katex/i);
  }, 30_000);

  test("user's format.revealjs options reach the deck via Reveal.configure()", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    expect(html).toContain('data-from="slipway:user-reveal-config"');
    expect(html).toContain('"navigationMode":"linear"');
    expect(html).toContain('"controlsLayout":"bottom-right"');
    expect(html).toContain('"slideNumber":true');
  }, 30_000);

  test("override script lands after inlined plugin source, not inside it", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    const overrideIdx          = html.indexOf('data-from="slipway:user-reveal-config"');
    const lastInlinedRevealAsset = html.lastIndexOf('data-from="https://unpkg.com/reveal.js@^5');
    expect(overrideIdx).toBeGreaterThan(0);
    expect(lastInlinedRevealAsset).toBeGreaterThan(0);
    expect(overrideIdx).toBeGreaterThan(lastInlinedRevealAsset);
  }, 30_000);

  test("sandbox-compat polyfill is injected before reveal.js", async () => {
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    const compatIdx  = html.indexOf('data-from="slipway:sandbox-compat"');
    const revealIdx  = html.indexOf('data-from="https://unpkg.com/reveal.js@^5/dist/reveal.js"');
    expect(compatIdx).toBeGreaterThan(0);
    expect(revealIdx).toBeGreaterThan(0);
    // polyfill must appear before reveal.js so storage shims are in place first
    expect(compatIdx).toBeLessThan(revealIdx);
    // localStorage shim must be present
    expect(html).toContain("localStorage");
    // history shim must be present
    expect(html).toContain("replaceState");
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Secondary suite — imago-workshop fixture (extra pipeline coverage)
// ---------------------------------------------------------------------------

describe("imago-workshop deck (pipeline regression)", () => {
  test("inlines local PNG assets as data URIs", async () => {
    const { html } = await renderDeck(pandoc, await loadImagoInputs());
    expect(html).toContain("data:image/png;base64,");
  }, 30_000);

  test("leaves external image URLs intact", async () => {
    const { html } = await renderDeck(pandoc, await loadImagoInputs());
    expect(html).toContain("upload.wikimedia.org");
  }, 30_000);

  test("applies imago theme and slide-class styling", async () => {
    const { html } = await renderDeck(pandoc, await loadImagoInputs());
    expect(html.toLowerCase()).toContain("#24226f"); // imago navy
    expect(html).toContain("Figtree");
    expect(html).toMatch(/class="[^"]*\bdark\b/);
    expect(html).toMatch(/class="[^"]*\bhlg\b/);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Seeded Imago theme — self-hosted fonts inlined offline
// ---------------------------------------------------------------------------

describe("seeded Imago theme", () => {
  test("self-hosts Figtree — no Google Fonts @import survives", async () => {
    const { html } = await renderDeck(pandoc, await loadSeededImagoInputs());
    expect(html).not.toMatch(/fonts\.googleapis\.com/);
    expect(html).toContain("@font-face");
    expect(html).toContain("Figtree");
  }, 30_000);

  test("Figtree woff2 files are inlined as data URIs — no relative font URLs remain", async () => {
    const { html } = await renderDeck(pandoc, await loadSeededImagoInputs());
    // The compiled theme is inlined into a <style> in the null-origin iframe,
    // so every @font-face src must be a data URI (relative fonts/ paths can't resolve).
    expect(html).not.toMatch(/url\(['"]?fonts\/figtree/);
    expect(html).toMatch(/url\(data:font\/woff2;base64,/);
  }, 30_000);

  test("default body text uses imago-grey on the light background", async () => {
    const { html } = await renderDeck(pandoc, await loadSeededImagoInputs());
    // An explicit `.reveal { color: #4a4a49 }` rule must be emitted — the
    // Quarto `$body-color` variable alone has no effect in Slipway's
    // standalone Sass compile, so without it text falls back to reveal's #222.
    expect(html).toMatch(/\.reveal\s*\{[^}]*color:\s*#4a4a49/i);
  }, 30_000);

  test("Figtree and navy headings reach reveal.js", async () => {
    const { html } = await renderDeck(pandoc, await loadSeededImagoInputs());
    // reveal.js's base theme sets these too, so the theme's must come last.
    const last = (name: string) => [...html.matchAll(new RegExp(`--r-${name}:\\s*([^;]+);`, "g"))].pop()?.[1];
    expect(last("main-font")).toBe("Figtree, sans-serif");
    expect(last("heading-font")).toBe("Figtree, sans-serif");
    expect(last("heading-color")?.toLowerCase()).toBe("#24226f");
  }, 30_000);

  test("H1 is sized down from reveal's 2.5em default", async () => {
    const { html } = await renderDeck(pandoc, await loadSeededImagoInputs());
    expect(html).toMatch(/\.reveal h1\s*\{[^}]*font-size:\s*1\.8em/i);
  }, 30_000);

  test("headings keep their authored case (override reveal's uppercase)", async () => {
    const { html } = await renderDeck(pandoc, await loadSeededImagoInputs());
    expect(html).toMatch(/\.reveal h1[^{]*\{[^}]*text-transform:\s*none/i);
  }, 30_000);

  test("imago.scss carries Quarto layer markers (round-trip compatibility)", async () => {
    const scss = await readFile(resolve(DEMO, "assets/imago.scss"), "utf8");
    expect(scss).toMatch(/\/\*--\s*scss:defaults\s*--\*\//);
    expect(scss).toMatch(/\/\*--\s*scss:rules\s*--\*\//);
    // @font-face must use a path relative to the stylesheet so `quarto render`
    // resolves the bundled fonts on disk offline (no absolute / CDN URL).
    expect(scss).toMatch(/url\('fonts\/figtree\/figtree-[\w-]+\.woff2'\)/);
    expect(scss).not.toMatch(/fonts\.googleapis\.com/);
  });
});

// ---------------------------------------------------------------------------
// Seeded Journal theme — self-hosted ET Book inlined offline
// ---------------------------------------------------------------------------

describe("seeded Journal theme", () => {
  test("ET Book woff files are inlined as data URIs — no relative font URLs remain", async () => {
    const { html } = await renderDeck(pandoc, await loadSeededJournalInputs());
    expect(html).not.toMatch(/url\(["']?fonts\/et-book/);
    expect(html).toMatch(/url\(data:font\/woff;base64,/);
    expect(html).toContain("et-book");
  }, 30_000);

  test("journal.scss carries Quarto layer markers and woff-only @font-face", async () => {
    const scss = await readFile(resolve(DEMO, "assets/journal.scss"), "utf8");
    expect(scss).toMatch(/\/\*--\s*scss:defaults\s*--\*\//);
    expect(scss).toMatch(/\/\*--\s*scss:rules\s*--\*\//);
    expect(scss).toMatch(/url\("fonts\/et-book\/[\w/-]+\.woff"\)/);
    // Trimmed: no eot/ttf/svg fallbacks should remain to bloat the deck.
    expect(scss).not.toMatch(/\.(eot|ttf|svg)["?#]/);
  });
});

// ---------------------------------------------------------------------------
// Travelogue theme — slide classes
// ---------------------------------------------------------------------------

describe("Travelogue theme", () => {
  test("`## {.vcentre}` tags the slide and the theme flex-centres only shown slides", async () => {
    const scss = await readFile(resolve(DEMO, "assets/travelogue.scss"), "utf8");
    const { html } = await renderDeck(pandoc, {
      qmd: "---\ntitle: V\n---\n\n## {.vcentre}\n\nAlone on the page.\n",
      stylesheet: scss,
      stylesheetIsPrecompiled: false,
      bib: null,
      assets: new Map(),
      includes: new Map(),
    });
    expect(html).toMatch(/<section[^>]*class="[^"]*\bvcentre\b/);
    // reveal.js sets display inline on every slide; the rule must key on the
    // shown ones (display: block) so `!important` never un-hides a slide.
    expect(html).toMatch(/section\.vcentre\[style\*="display: block"\]\s*\{[^}]*display:\s*flex\s*!important/);
    expect(html).toMatch(/section\.vcentre\s*>\s*:is\(h1,\s*h2,\s*h3\):empty\s*\{[^}]*display:\s*none/);
  }, 30_000);

  test("`{.side}` on an image lays its figure out as image + margin caption", async () => {
    const scss = await readFile(resolve(DEMO, "assets/travelogue.scss"), "utf8");
    const { html } = await renderDeck(pandoc, {
      qmd: "---\ntitle: S\n---\n\n## S\n\n![fig. 1 — beside](x.png){.side}\n",
      stylesheet: scss,
      stylesheetIsPrecompiled: false,
      bib: null,
      assets: new Map(),
      includes: new Map(),
    });
    expect(html).toMatch(/<img[^>]*class="side"[^>]*>\s*<figcaption[^>]*>fig\.\s1 — beside<\/figcaption>/);
    expect(html).toMatch(/figure:has\(>\s*img\.side\)\s*\{[^}]*display:\s*flex[^}]*align-items:\s*flex-end/);
    expect(html).toMatch(/figure\s*>\s*img\.side\s*\{[^}]*max-width:\s*75%/);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Font-URL inlining (unit)
// ---------------------------------------------------------------------------

describe("inlineFontUrls", () => {
  test("rewrites matching url() refs to data URIs by basename", async () => {
    const css = `@font-face { src: url('fonts/figtree/x.woff2') format('woff2'); }`;
    const out = inlineFontUrls(css, new Map([["x.woff2", "data:font/woff2;base64,AAA"]]));
    expect(out).toContain("url(data:font/woff2;base64,AAA)");
    expect(out).not.toContain("fonts/figtree/x.woff2");
  });

  test("leaves unknown url() refs untouched", async () => {
    const css = `@font-face { src: url('fonts/other.woff2'); }`;
    expect(inlineFontUrls(css, new Map([["x.woff2", "data:font/woff2;base64,AAA"]]))).toBe(css);
  });

  test("no-op when there are no font assets", async () => {
    const css = `.reveal { color: red; }`;
    expect(inlineFontUrls(css, new Map())).toBe(css);
  });
});

describe("frontmatter declaration extraction", () => {
  test("top-level theme: and bibliography:", () => {
    const qmd = `---
title: A
theme: weird/path.scss
bibliography: refs.bib
---

# Hi
`;
    expect(extractDeclarations(qmd)).toEqual({
      theme: "weird/path.scss",
      bib: "refs.bib", csl: null,
      revealjsOptions: {},
    });
  });

  test("nested format.revealjs.theme: + other options lift to camelCase", () => {
    const qmd = `---
title: A
format:
  revealjs:
    theme: imago.scss
    controls: false
    controls-layout: bottom-right
    navigation-mode: linear
    center: false
bibliography: refs.bib
---

# Hi
`;
    expect(extractDeclarations(qmd)).toEqual({
      theme: "imago.scss",
      bib: "refs.bib", csl: null,
      revealjsOptions: {
        controls: false,
        controlsLayout: "bottom-right",
        navigationMode: "linear",
        center: false,
      },
    });
  });

  test("missing frontmatter is fine", () => {
    expect(extractDeclarations("# Hi\nbody\n")).toEqual({ theme: null, bib: null, csl: null, revealjsOptions: {} });
  });

  test("malformed YAML doesn't throw", () => {
    expect(extractDeclarations("---\nthis: : : not yaml\n---\n")).toEqual({
      theme: null,
      bib: null, csl: null,
      revealjsOptions: {},
    });
  });
});

// ---------------------------------------------------------------------------
// resolveDeclaredPath unit tests
// ---------------------------------------------------------------------------

describe("resolveDeclaredPath", () => {
  const tree = [
    "slide.qmd",
    "assets/imago.scss",
    "assets/references.bib",
    "themes/dark.scss",
    "themes/light.scss",
  ];

  test("exact match wins", () => {
    expect(resolveDeclaredPath("assets/imago.scss", tree)).toBe("assets/imago.scss");
  });

  test("strips leading ../ to resolve the imago workshop case", () => {
    expect(resolveDeclaredPath("../assets/imago.scss", tree)).toBe("assets/imago.scss");
  });

  test("strips multiple leading ../", () => {
    expect(resolveDeclaredPath("../../assets/imago.scss", tree)).toBe("assets/imago.scss");
  });

  test("strips leading ./", () => {
    expect(resolveDeclaredPath("./assets/imago.scss", tree)).toBe("assets/imago.scss");
  });

  test("unambiguous basename fallback", () => {
    expect(resolveDeclaredPath("imago.scss", tree)).toBe("assets/imago.scss");
  });

  test("ambiguous basename returns null (caller decides)", () => {
    expect(resolveDeclaredPath("dark.scss", [...tree, "alt/dark.scss"])).toBeNull();
  });

  test("unknown file returns null", () => {
    expect(resolveDeclaredPath("nope.scss", tree)).toBeNull();
  });

  test("exact match preferred over basename", () => {
    const t = [...tree, "assets/dark.scss"];
    expect(resolveDeclaredPath("themes/dark.scss", t)).toBe("themes/dark.scss");
  });
});

describe("rebaseChildPath", () => {
  test("grafts the sub-path onto the new folder", () => {
    expect(rebaseChildPath("a", "b/c", "a/x/y.qmd")).toBe("b/c/x/y.qmd");
  });

  test("moving a root file's folder (single segment)", () => {
    expect(rebaseChildPath("demos", "archive/demos", "demos/slide.qmd")).toBe(
      "archive/demos/slide.qmd",
    );
  });

  test("leaves a path that isn't under oldDir untouched", () => {
    expect(rebaseChildPath("demos", "archive", "assets/theme.scss")).toBe("assets/theme.scss");
  });

  test("does not treat a sibling prefix as a child (demos vs demos-old)", () => {
    expect(rebaseChildPath("demos", "archive", "demos-old/slide.qmd")).toBe("demos-old/slide.qmd");
  });
});

// ---------------------------------------------------------------------------
// Synthetic probes for features not present in either bundled template
// ---------------------------------------------------------------------------

describe("synthetic feature probes", () => {
  test('"::: notes" fenced div becomes <aside class="notes">', async () => {
    const inputs: RenderInputs = {
      qmd: "---\ntitle: Notes probe\n---\n\n# Notes\n\nVisible.\n\n::: notes\n\nSpeaker-only.\n\n:::\n",
      stylesheet: "",
      stylesheetIsPrecompiled: false,
      bib: null,
      assets: new Map(),
      includes: new Map(),
    };
    const { html } = await renderDeck(pandoc, inputs);
    expect(html).toMatch(/class="[^"]*\bnotes\b/);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Export PDF — print variant transformations
// ---------------------------------------------------------------------------

describe("buildPrintVariant", () => {
  const baseline = `<!doctype html><html><head><title>t</title></head><body>
<div class="reveal"><div class="slides"><section>hi</section></div></div>
<script>Reveal.initialize({ controls: true, hash: true });</script>
</body></html>`;

  test("injects view: \"print\" into Reveal.initialize", () => {
    const out = buildPrintVariant(baseline);
    expect(out).toContain('view: "print",');
    // The original option must still be there — we prepend, not replace.
    expect(out).toContain("controls: true");
  });

  test("inlines reveal's print stylesheet and the auto-print script", () => {
    const out = buildPrintVariant(baseline);
    expect(out).toContain('data-from="slipway:reveal-print"');
    expect(out).toContain('data-from="slipway:auto-print"');
    expect(out).toContain("window.print()");
    // A selector that only the bundled print CSS supplies, so we know the
    // virtual module's content actually reached the output.
    expect(out).toContain("reveal-print");
  });

  test("places the print blocks before the last </body>", () => {
    const out = buildPrintVariant(baseline);
    const lastBody = out.lastIndexOf("</body>");
    expect(out.indexOf('data-from="slipway:reveal-print"')).toBeLessThan(lastBody);
    expect(out.indexOf('data-from="slipway:auto-print"')).toBeLessThan(lastBody);
  });

  test("forces landscape orientation via @page", () => {
    // iOS Safari ignores `@page { size: <px> }` but honors the keyword form;
    // increment 30.1 prepends an explicit `size: landscape` rule so a 16:9
    // deck fits one slide per page instead of letterboxing onto portrait A4.
    const out = buildPrintVariant(baseline);
    expect(out).toContain('data-from="slipway:print-page"');
    expect(out).toMatch(/@page\s*\{\s*size:\s*landscape/);
  });
});

// ---------------------------------------------------------------------------
// Generated assets module (scripts/gen-assets.mjs)
// ---------------------------------------------------------------------------

describe("generated renderer assets", () => {
  test("reveal.js stylesheets are inlined with real content", async () => {
    // Regression guard for a blind spot the Phase 4 goldens exposed: when the
    // renderer imported reveal's CSS via `?raw`, vitest's CSS plugin turned
    // those imports into empty strings, so every test rendered a deck with
    // empty reset/reveal/theme <style> blocks (production was fine). With the
    // generated assets module the tests see what production ships.
    const { html } = await renderDeck(pandoc, await loadDemoInputs());
    const block = (url: string) =>
      html.split(`<style data-from="${url}">`)[1]?.split("</style>")[0] ?? "";
    expect(block("https://unpkg.com/reveal.js@^5/dist/reset.css")).toContain("meyerweb");
    expect(block("https://unpkg.com/reveal.js@^5/dist/reveal.css")).toContain(".reveal-viewport");
    expect(block("https://unpkg.com/reveal.js@^5/dist/theme/white.css")).toContain("--r-background-color");
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Host-global fallbacks (src/host.ts)
// ---------------------------------------------------------------------------

describe("base64 encoding", () => {
  test("pure-JS encoder matches the host's btoa path for every tail length", () => {
    for (const len of [0, 1, 2, 3, 4, 5, 255, 256, 257, 100_000]) {
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = (i * 31 + 7) & 0xff;
      const expected = Buffer.from(bytes).toString("base64");
      expect(base64EncodePure(bytes)).toBe(expected);
      expect(base64Encode(bytes)).toBe(expected);
    }
  });
});

// ---------------------------------------------------------------------------
// buildRenderInputs over a ProjectFS
// ---------------------------------------------------------------------------

describe("buildRenderInputs", () => {
  const deck = (yaml: string) => `---\ntitle: T\n${yaml}---\n\n# Hi\n`;
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

  test("resolves declared theme and bibliography with ../ traversal", async () => {
    const fs = memProjectFS({
      "slides/deck.qmd": deck("format:\n  revealjs:\n    theme: ../assets/b.scss\nbibliography: ../refs/two.bib\n"),
      "assets/a.scss": "/* a */",
      "assets/b.scss": "/* b */",
      "refs/one.bib": "@misc{one}",
      "refs/two.bib": "@misc{two}",
    });
    const inputs = await buildRenderInputs("slides/deck.qmd", fs);
    expect(inputs.stylesheet).toBe("/* b */");
    expect(inputs.stylesheetIsPrecompiled).toBe(false);
    expect(inputs.bib).toBe("@misc{two}");
  });

  test("falls back to the first .scss, then the first .css, then nothing", async () => {
    const qmd = deck("");
    let inputs = await buildRenderInputs("deck.qmd", memProjectFS({
      "deck.qmd": qmd, "z.css": "/* css */", "b.scss": "/* b */", "a.scss": "/* a */",
    }));
    expect(inputs.stylesheet).toBe("/* a */");
    inputs = await buildRenderInputs("deck.qmd", memProjectFS({ "deck.qmd": qmd, "z.css": "/* css */" }));
    expect(inputs.stylesheet).toBe("/* css */");
    expect(inputs.stylesheetIsPrecompiled).toBe(true);
    inputs = await buildRenderInputs("deck.qmd", memProjectFS({ "deck.qmd": qmd }));
    expect(inputs.stylesheet).toBe("");
    expect(inputs.bib).toBeNull();
  });

  test("an unresolvable declared theme falls back rather than failing", async () => {
    const inputs = await buildRenderInputs("deck.qmd", memProjectFS({
      "deck.qmd": deck("theme: missing.scss\n"), "only.scss": "/* only */",
    }));
    expect(inputs.stylesheet).toBe("/* only */");
  });

  test("collects the images and fonts in use by basename, project path and deck-relative path", async () => {
    const inputs = await buildRenderInputs("demos/deck.qmd", memProjectFS({
      "demos/deck.qmd": deck("") + "\n![](../assets/pic.PNG)\n",
      "assets/theme.scss": "@font-face { src: url('fonts/x/face.woff2'); }",
      "assets/pic.PNG": png,
      "assets/fonts/x/face.woff2": png,
      "assets/fonts/x/unused.woff2": png,
      "assets/unused.png": png,
      "notes.txt": "nope",
    }));
    expect([...inputs.assets.keys()].sort()).toEqual([
      "../assets/fonts/x/face.woff2", "../assets/pic.PNG",
      "assets/fonts/x/face.woff2", "assets/pic.PNG",
      "face.woff2", "pic.PNG",
    ]);
    expect(inputs.assets.get("pic.PNG")).toEqual(png);
    expect(inputs.assets.get("../assets/pic.PNG")).toBe(inputs.assets.get("pic.PNG"));
  });

  test("relativeTo gives the path a deck would use to reach a project file", () => {
    expect(relativeTo("", "assets/p.png")).toBe("assets/p.png");
    expect(relativeTo("demos", "assets/images/p.png")).toBe("../assets/images/p.png");
    expect(relativeTo("demos", "demos/img/p.png")).toBe("img/p.png");
    expect(relativeTo("a/b", "a/c/p.png")).toBe("../c/p.png");
  });

  // #49: images in a sub-folder of assets/ used to stay relative links (the
  // lookup was by basename against a path with the folder still on it).
  describe("image inlining (#49)", () => {
    const pngA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x01]);
    const pngB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x02]);
    const page = (md: string) => `---\ntitle: T\n---\n\n## Slide\n\n${md}\n`;
    const uriOf = (bytes: Uint8Array) => `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
    const htmlFor = async (files: Record<string, string | Uint8Array>, deckPath = "demos/deck.qmd") =>
      (await renderDeck(await loadPandoc(), await buildRenderInputs(deckPath, memProjectFS(files)))).html.replace(/\s+/g, " ");

    test("inlines an image in a sub-folder of assets/, referenced from a deck in demos/", async () => {
      const html = await htmlFor({
        "demos/deck.qmd": page("![plate](../assets/images/plate.png)"),
        "assets/images/plate.png": pngA,
      });
      expect(html).toContain(`<img data-src="${uriOf(pngA)}" alt="plate" />`);
      expect(html).not.toContain("assets/images/plate.png");
    }, 60_000);

    test("resolves images beside the deck and deeper ../ chains", async () => {
      const html = await htmlFor({
        "talks/2026/deck.qmd": page("![a](img/a.png)\n\n![b](../../assets/b/b.png)"),
        "talks/2026/img/a.png": pngA,
        "assets/b/b.png": pngB,
      }, "talks/2026/deck.qmd");
      expect(html).toContain(`<img data-src="${uriOf(pngA)}" alt="a" />`);
      expect(html).toContain(`<img data-src="${uriOf(pngB)}" alt="b" />`);
    }, 60_000);

    test("two images sharing a basename in different folders each resolve to their own file", async () => {
      const html = await htmlFor({
        "demos/deck.qmd": page("![one](../assets/a/x.png)\n\n![two](../assets/b/x.png)"),
        "assets/a/x.png": pngA,
        "assets/b/x.png": pngB,
      });
      expect(html).toContain(`<img data-src="${uriOf(pngA)}" alt="one" />`);
      expect(html).toContain(`<img data-src="${uriOf(pngB)}" alt="two" />`);
    }, 60_000);

    test("forgiving references still work: bare basename, and assets/ paths written from the root", async () => {
      const html = await htmlFor({
        "demos/deck.qmd": page("![a](a.png)\n\n![b](assets/images/b.png)"),
        "assets/images/a.png": pngA,
        "assets/images/b.png": pngB,
      });
      expect(html).toContain(`<img data-src="${uriOf(pngA)}" alt="a" />`);
      expect(html).toContain(`<img data-src="${uriOf(pngB)}" alt="b" />`);
    }, 60_000);
  });

  describe("embedding images and videos", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x03]);
    const uri = `data:image/png;base64,${base64Encode(png)}`;
    /** The slides of `md`, whitespace collapsed, and what was reported. */
    const render = async (md: string, files: Record<string, string | Uint8Array> = { "assets/plate.png": png }, yaml = "") => {
      const result = await renderDeck(await loadPandoc(), await buildRenderInputs("deck.qmd", memProjectFS({
        "deck.qmd": `---\ntitle: T\n${yaml}---\n\n${md}\n`,
        ...files,
      })));
      const start = result.html.indexOf('<div class="slides">');
      return {
        html: result.html.slice(start, result.html.indexOf("<script", start)).replace(/\s+/g, " "),
        full: result.html,
        warnings: result.diagnostics.filter((d) => d.severity === "warning").map((d) => d.message),
      };
    };

    // #56
    test("captions holding a citation or a link", async () => {
      const { html } = await render(
        "## A\n\n![fig. 1 — Openshaw [-@openshaw1994]](assets/plate.png){.side}\n\n" +
        "## B\n\n![see [the paper](https://example.org)](assets/plate.png \"t\")",
      );
      expect(html.split(`data-src="${uri}"`)).toHaveLength(3);
      expect(html).toContain('title="t"');
      expect(html).toContain('<a href="https://example.org">the paper</a>');
    }, 60_000);

    // #56
    test("slide backgrounds: quoted, single-quoted, bare, and on the title slide", async () => {
      const { html } = await render(
        '## A {background-image="assets/plate.png"}\n\n' +
        "## B {background-image='plate.png' background-size=contain}\n\n" +
        "## C {background-image=assets/plate.png}",
        undefined,
        "title-slide-attributes:\n  data-background-image: assets/plate.png\n",
      );
      // Once per slide: pandoc repeats the attribute on the heading, where
      // reveal.js never looks.
      expect(html.match(/<section[^>]*data-background-image="data:/g)).toHaveLength(4);
      expect(html.split(uri)).toHaveLength(5);
    }, 60_000);

    // #56, and the notations no regex over the markdown caught
    test("every way of writing the reference", async () => {
      const files = { "assets/my plate.png": png, "my_plate.png": png, "a&b.png": png, "Café.PNG": png };
      const refs = [
        "![a](<assets/my plate.png>)", "![b](assets/my%20plate.png)", "![c][ref]", "![d](my\\_plate.png)",
        '<img alt="e" src="assets/my plate.png">', "<img alt='f' src='a&amp;b.png'>", "![g](a&b.png)", "![h](Café.PNG)", "![i](./my_plate.png)",
      ];
      const { html, warnings } = await render(`## A\n\n${refs.join("\n")}\n\n[ref]: assets/my%20plate.png`, files);
      expect(html.split(uri)).toHaveLength(refs.length + 1);
      expect(warnings).toEqual([]);
    }, 60_000);

    test("an image shown in a code sample or a comment is left alone", async () => {
      const { html, warnings } = await render(
        '## A\n\n`![x](assets/plate.png)`\n\n```html\n<img src="assets/plate.png">\n```\n\n<!-- <img src="gone.png"> -->',
      );
      expect(html).not.toContain("data:image");
      expect(html).toContain("![x](assets/plate.png)");
      expect(warnings).toEqual([]);
    }, 60_000);

    test("a remote image is never swapped for a local file of the same name", async () => {
      const { html, warnings } = await render(
        '## A {background-image="https://example.org/plate.png"}\n\n![x](https://example.org/assets/plate.png) <img src="//example.org/plate.png">',
      );
      expect(html).not.toContain("data:image");
      expect(warnings).toEqual([]);
    }, 60_000);

    test("a missing image, an unknown kind of file and a missing include are each reported once", async () => {
      const { html, full, warnings } = await render(
        "## A\n\n![x](assets/gone.png) ![x](assets/gone.png)\n\n![y](assets/paper.pdf)\n\n{{< include _gone.qmd >}}",
      );
      expect(warnings).toEqual([
        'include "_gone.qmd" not found; its slides are missing',
        '"assets/gone.png" not found; the slide will have a gap',
        '"assets/paper.pdf" is not a kind of file that can be embedded; the deck only links to it',
      ]);
      expect(html).toContain('data-src="assets/gone.png"');
      expect(full).not.toContain("slipway:videos");
    }, 60_000);

    test("AVIF, HEIC and videos are embedded; HEIC with a warning", async () => {
      const { html, full, warnings } = await render(
        '## A\n\n![a](x.avif) ![b](IMG_1.HEIC) ![c](clip.mp4){width=50%} ![d](clip.mov) ![e](clip.webm#t=5)\n\n## B {background-video="clip.mp4"}',
        { "x.avif": png.slice(), "IMG_1.HEIC": png.slice(), "clip.mp4": png.slice(), "clip.mov": png.slice(), "clip.webm": png.slice() },
      );
      const data = base64Encode(png);
      for (const ref of [
        `<img data-src="data:image/avif;base64,${data}"`,
        `<img data-src="data:image/heic;base64,${data}"`,
        `<video data-src="data:video/mp4;base64,${data}"`,
        `<video data-src="data:video/quicktime;base64,${data}"`,
        `<video data-src="data:video/webm;base64,${data}#t=5"`,
        `<section id="b" class="slide level2" data-background-video="data:video/mp4;base64,${data}"`,
      ]) expect(html).toContain(ref);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(/"IMG_1\.HEIC" is a HEIC photo, which only Safari shows/);
      // A script turns videos into blob URLs; it must run before reveal.js does.
      const script = full.indexOf('<script data-from="slipway:videos">');
      expect(script).toBeGreaterThan(0);
      expect(script).toBeLessThan(full.indexOf("Reveal.initialize("));
    }, 60_000);

    // A 3 MB photo used to go through pandoc as text: 20-30 s and 250 MB.
    test("pandoc sees paths, not image data", async () => {
      const photo = new Uint8Array(3_000_000).fill(7);
      const inputs = await buildRenderInputs("deck.qmd", memProjectFS({ "deck.qmd": "# A\n\n![x](photo.jpg)\n", "photo.jpg": photo }));
      const job = prepareRender(inputs);
      expect(job.stdin).toBe("# A\n\n![x](photo.jpg)\n");
      expect(Object.keys(job.files)).toEqual([]);
      const pandoc = await loadPandoc();
      const { html } = finalizeRender(job, await pandoc.convert(job.options, job.stdin, job.files));
      expect(html).toContain(base64Encode(photo));
    }, 60_000);
  });

  test("include candidates are keyed by path and basename, excluding the deck", async () => {
    const inputs = await buildRenderInputs("demos/deck.qmd", memProjectFS({
      "demos/deck.qmd": deck("") + "\n{{< include _snippet.qmd >}}\n\n{{< include ../README.md >}}\n",
      "demos/_snippet.qmd": "first",
      "demos/other-deck.qmd": "not included",
      "other/_snippet.qmd": "second",
      "README.md": "readme",
    }));
    expect(inputs.includes.has("demos/deck.qmd")).toBe(false);
    expect(inputs.includes.get("demos/_snippet.qmd")).toBe("first");
    expect(inputs.includes.get("other/_snippet.qmd")).toBe("second");
    // Basename collisions: the first path in sorted order wins.
    expect(inputs.includes.get("_snippet.qmd")).toBe("first");
    expect(inputs.includes.get("README.md")).toBe("readme");
    expect(inputs.includes.has("demos/other-deck.qmd")).toBe(false);
  });

  // Reading every image in the folder made ten unused 4 MB photos cost over
  // a second per render.
  test("reads only the files the deck, its includes and its theme mention", async () => {
    const files: Record<string, string | Uint8Array> = {
      "deck.qmd": deck("theme: t.scss\n") + "\n![](my%20photo.jpg)\n\n{{< include _part.qmd >}}\n",
      "_part.qmd": "![](img/in-part.png)\n",
      "t.scss": "$n: 'computed'; @font-face { src: url('fonts/named.woff2'); }",
      "a.scss": "unused", "refs.bib": "@misc{a}", "notes.md": "unused",
      "my photo.jpg": png, "img/in-part.png": png, "img/unused.png": png,
      "fonts/named.woff2": png, "fonts/computed.woff2": png,
    };
    const read: string[] = [];
    const fs = memProjectFS(files);
    const tracking = {
      ...fs,
      readText: (p: string) => (read.push(p), fs.readText(p)),
      readBytes: (p: string) => (read.push(p), fs.readBytes(p)),
    };
    await buildRenderInputs("deck.qmd", tracking);
    expect(read.sort()).toEqual(["_part.qmd", "deck.qmd", "fonts/named.woff2", "img/in-part.png", "my photo.jpg", "refs.bib", "t.scss"]);

    // A theme that assembles its font URLs can't be read that way: load all fonts.
    files["t.scss"] = "$n: 'computed'; @font-face { src: url('fonts/' + $n + '.woff2'); }";
    const inputs = await buildRenderInputs("deck.qmd", fs);
    expect(inputs.assets.has("computed.woff2")).toBe(true);
  });

  // The CLI's project is the deck's own folder; `../` reaches out of it.
  describe("files outside the project folder", () => {
    const outside = {
      "../assets/theme.scss": "@font-face { src: url('fonts/face.woff2'); }",
      "../assets/fonts/face.woff2": png,
      "../assets/refs.bib": "@misc{outside}",
      "../assets/plate.png": png,
      "../shared/_intro.qmd": "shared intro",
    };
    const qmd =
      deck("theme: ../assets/theme.scss\nbibliography: ../assets/refs.bib\n") +
      "\n![](../assets/plate.png)\n\n{{< include ../shared/_intro.qmd >}}\n";

    test("are used when the deck names them with ../", async () => {
      const inputs = await buildRenderInputs("deck.qmd", memProjectFS({ "deck.qmd": qmd, "other.scss": "no", ...outside }));
      expect(inputs.stylesheet).toContain("face.woff2");
      expect(inputs.bib).toBe("@misc{outside}");
      expect(inputs.assets.get("../assets/plate.png")).toEqual(png);
      expect(inputs.assets.get("face.woff2")).toEqual(png);
      expect(inputs.includes.get("../shared/_intro.qmd")).toBe("shared intro");
      expect(inputs.diagnostics).toEqual([]);
    });

    test("are found however the deck writes the path", async () => {
      const names = ["bare", "quoted", "single", "angle bracket", "encoded name", "first"];
      const text = '../first.png\n![](../bare.png) <img src="../quoted.png"> {x=\'../single.png\'} ![](<../angle bracket.png>) ![](../encoded%20name.png)';
      const files = Object.fromEntries(names.map((n) => [`../${n}.png`, png]));
      const inputs = await buildRenderInputs("deck.qmd", memProjectFS({ "deck.qmd": text, ...files }));
      for (const n of names) expect(inputs.assets.has(`../${n}.png`), n).toBe(true);
    });

    test("are never picked up otherwise", async () => {
      const inputs = await buildRenderInputs("deck.qmd", memProjectFS({ "deck.qmd": deck(""), ...outside }));
      expect(inputs.stylesheet).toBe("");
      expect(inputs.bib).toBeNull();
      expect(inputs.assets.size).toBe(0);
    });
  });

  test("an include's path picks the file, whatever else shares its name", async () => {
    const inputs = await buildRenderInputs("talk/deck.qmd", memProjectFS({
      "talk/deck.qmd": deck("") + "\n{{< include b/_intro.qmd >}}\n\n{{< include ./_intro.qmd >}}\n\n{{< include elsewhere/_only.qmd >}}\n",
      "talk/a/_intro.qmd": "FROM-A", "talk/b/_intro.qmd": "FROM-B", "talk/_intro.qmd": "FROM-TALK",
      "b/_intro.qmd": "FROM-ROOT-B", "x/_only.qmd": "FOUND-BY-NAME",
    }));
    const { stdin } = prepareRender(inputs);
    expect(stdin).toMatch(/FROM-B\n\nFROM-TALK\n\nFOUND-BY-NAME/);
    expect(stdin).not.toMatch(/FROM-A|ROOT/);
    // The editor-sync map expands includes the same way.
    const headings = new Map([["_i.qmd", "# one"], ["b/_i.qmd", "# one\n\n# two"]]);
    expect(slideMap("{{< include b/_i.qmd >}}", headings)).toHaveLength(2);
  });

  test("Windows line endings, a byte-order mark and spaces after --- don't hide the frontmatter", async () => {
    const lf = "---  \ntitle: T\ntheme: b.scss\nformat:\n  revealjs:\n    controls: false\n---\n\n{{< include _p.qmd >}}\n";
    const inputs = await buildRenderInputs("deck.qmd", memProjectFS({
      "deck.qmd": "\uFEFF" + lf.replace(/\n/g, "\r\n"), "_p.qmd": "a\r\nb\r\n", "a.scss": "/* a */", "b.scss": "/* b */",
    }));
    expect(inputs.stylesheet).toBe("/* b */");
    const job = prepareRender(inputs);
    expect(job.ctx.revealOverrides).toEqual({ controls: false });
    expect(job.stdin).not.toContain("\r");
    expect(job.stdin).not.toContain("theme:");
    // Hand-built inputs get the same treatment.
    expect(prepareRender({ ...inputs, qmd: lf.replace(/\n/g, "\r\n") }).stdin).toBe(job.stdin);
  });

  test("a declared theme or bibliography file that isn't there is reported", async () => {
    const inputs = await buildRenderInputs("deck.qmd", memProjectFS({
      "deck.qmd": deck("theme: ../assets/gone.scss\nbibliography: gone.bib\n"), "only.scss": "/* only */",
    }));
    expect(inputs.diagnostics!.map((d) => d.message)).toEqual([
      'theme "../assets/gone.scss" not found; using only.scss',
      'bibliography "gone.bib" not found; rendering without a bibliography',
    ]);
    expect(prepareRender(inputs).ctx.fileDiagnostics).toEqual(inputs.diagnostics);
  });

  test("project folder: nearest _quarto.yml above the deck, else the deck's own folder", () => {
    const root = (deckPath: string, ...files: string[]) => paths.findProjectRoot(deckPath, (p) => files.includes(p));
    expect(root("/docs/talks/a/deck.qmd")).toBe("/docs/talks/a");
    expect(root("/docs/talks/a/deck.qmd", "/docs/_quarto.yml")).toBe("/docs");
    expect(root("/docs/talks/a/deck.qmd", "/docs/_quarto.yml", "/docs/talks/_quarto.yaml")).toBe("/docs/talks");
    expect(root("/deck.qmd")).toBe("/");
    expect(root("/a/deck.qmd", "/_quarto.yml")).toBe("/");
  });

  test("path helpers", () => {
    expect(paths.normalize("a/./b/../../../c")).toBe("../c");
    expect(paths.normalize("/a/../../c")).toBe("/c");
    expect(paths.normalize(".")).toBe(".");
    expect(paths.resolvePath("/w", "~/x", "/home/me")).toBe("/home/me/x");
    expect(paths.pathInside("/a/b", "/a/b/c/d.qmd")).toBe("c/d.qmd");
    expect(paths.pathInside("/a/b", "/a/bc/d.qmd")).toBeNull();
    expect(["a/.git/x", ".#deck.qmd", "x/._a.scss", "node_modules/p"].every(paths.isIgnoredProjectPath)).toBe(true);
    expect(paths.isIgnoredProjectPath("a/b.qmd")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Frontmatter text, citation styles, @handles
// ---------------------------------------------------------------------------

describe("frontmatter and citations", () => {
  const base = { stylesheet: "", stylesheetIsPrecompiled: false, bib: null, assets: new Map(), includes: new Map() };
  const bib = "@book{smith, title={A Book}, author={Smith, Jo}, year={2020}}";
  const body = (html: string) => html.slice(html.indexOf('<div class="slides">'), html.indexOf("reveal.js@^5/dist/reveal.js")).replace(/\s+/g, " ");
  const csl = (extra = "") => `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0" default-locale="en-US">
<info><title>Numbers</title><id>numbers</id>${extra}<updated>2020-01-01T00:00:00+00:00</updated></info>
<citation><layout prefix="[" suffix="]" delimiter=","><text variable="citation-number"/></layout></citation>
<bibliography><layout><text variable="title"/></layout></bibliography></style>`;

  test("$$ and $& in a title survive", () => {
    for (const title of ["cost $$x^2$$ here", "a $& b $1 c $` d"]) {
      const { stdin } = prepareRender({ ...base, qmd: `---\ntitle: '${title}'\ntheme: x.scss\n---\n\n# Hi\n` });
      expect(stdin).toBe(`---\ntitle: '${title}'\n---\n\n# Hi\n`);
    }
  });

  const cite = async (yaml: string, files: Record<string, string>, text = "See [@smith].") =>
    renderDeck(await loadPandoc(), await buildRenderInputs("deck.qmd", memProjectFS({
      "deck.qmd": `---\ntitle: T\n${yaml}---\n\n# Hi\n\n${text}\n`, "refs.bib": bib, ...files,
    })));

  test("csl: is used, from beside the deck or through ../", async () => {
    const plain = await cite("bibliography: refs.bib\n", {});
    expect(body(plain.html)).toContain("(Smith 2020)");
    for (const [ref, path] of [["num.csl", "num.csl"], ["../styles/num.csl", "../styles/num.csl"], ["../gone/num.csl", "assets/num.csl"]]) {
      const styled = await cite(`bibliography: refs.bib\ncsl: ${ref}\n`, { [path]: csl() });
      expect(styled.ok, ref).toBe(true);
      expect(body(styled.html), ref).toContain("[1]");
    }
    // Without a bibliography there is nothing to style.
    const noBib = await renderDeck(await loadPandoc(), { ...base, qmd: "---\ncsl: num.csl\n---\n\n# Hi\n", csl: csl() });
    expect(noBib.ok).toBe(true);
  }, 60_000);

  test("a missing csl, or one that only points at another style, warns and falls back", async () => {
    const missing = await cite("bibliography: refs.bib\ncsl: apa.csl\n", {});
    expect(missing.ok).toBe(true);
    expect(body(missing.html)).toContain("(Smith 2020)");
    expect(missing.diagnostics).toContainEqual({ severity: "warning", message: 'citation style "apa.csl" not found; using the default style' });
    const dependent = await cite("bibliography: refs.bib\ncsl: j.csl\n", {
      "j.csl": csl('<link href="http://www.zotero.org/styles/apa" rel="independent-parent"/>'),
    });
    expect(dependent.ok).toBe(true);
    expect(dependent.diagnostics.some((d) => d.severity === "warning" && d.message.includes("download http://www.zotero.org/styles/apa"))).toBe(true);
  }, 60_000);

  test("a bare @handle that isn't in the bibliography stays as written; [@missing] is still flagged", async () => {
    const text = "Hi @darribas, @smith and `@code`. But [see @nope], @nope and @lost [p. 3]. Follow [me, @linked](https://example.org) or @lin.";
    const declared = await cite("bibliography: refs.bib\n", {}, text);
    const html = body(declared.html);
    expect(html).toContain("Hi @darribas, ");
    expect(html).toContain("Smith (2020)");
    expect(html).toContain("<strong>nope?</strong>");
    expect(html).toContain("<strong>lost?</strong>");
    expect(html).toContain('<a href="https://example.org">me, @linked</a> or @lin.');
    const about = (r: typeof declared, key: string) => r.diagnostics.find((d) => d.message.includes(`citation ${key} `));
    expect(about(declared, "darribas")).toEqual({
      severity: "warning", message: "Citeproc: citation darribas not found (shown as plain text: @darribas)",
    });
    expect(about(declared, "nope")!.severity).toBe("warning");
    // The deck never asked for this bibliography: nothing to warn about.
    const undeclared = await cite("", {}, text);
    expect(body(undeclared.html)).toContain("Hi @darribas, ");
    expect(about(undeclared, "darribas")!.severity).toBe("info");
  }, 60_000);
});

// ---------------------------------------------------------------------------
// prepareRender / finalizeRender — the split used when pandoc runs out of
// process (a-Shell) and by anything that wants to inspect the pandoc job
// ---------------------------------------------------------------------------

describe("overlapping renders", () => {
  // The old wrapper paused between clearing pandoc's files and running it.
  test("on one pandoc instance don't mix up their files", async () => {
    const pandoc = await loadPandoc();
    const results = await Promise.all(["Ada", "Bob", "Cid"].map(async (name) =>
      renderDeck(pandoc, await buildRenderInputs("deck.qmd", memProjectFS({
        "deck.qmd": "# Hi\n\n[@k]\n", "refs.bib": `@book{k, title={T}, author={${name}, X}, year={2020}}`,
      }))),
    ));
    expect(results.map((r) => /\((\w+) 2020\)/.exec(r.html)?.[1])).toEqual(["Ada", "Bob", "Cid"]);
  }, 60_000);
});

describe("prepareRender / finalizeRender", () => {
  test("the job carries the pandoc invocation renderDeck uses", async () => {
    const job = prepareRender(await loadDemoInputs());
    expect(job.options).toEqual({
      from: "markdown",
      to: "revealjs",
      standalone: true,
      "slide-level": 2,
      "html-math-method": "katex",
      variables: { theme: "white" },
      css: ["theme.css"],
      citeproc: true,
      bibliography: "references.bib",
    });
    expect(Object.keys(job.files).sort()).toEqual(["references.bib", "theme.css"]);
    // stdin is the preprocessed deck: include expanded, theme stripped.
    expect(job.stdin).not.toContain("{{< include _snippet.qmd >}}");
    expect(job.stdin).toContain("This paragraph was included from");
    expect(job.stdin).not.toMatch(/^\s*theme:/m);
    expect(job.ctx.revealOverrides).toMatchObject({ navigationMode: "linear", slideNumber: true });
  });

  test("a deck with no theme and no bibliography asks pandoc for neither", () => {
    const job = prepareRender({
      qmd: "# Hi\n", stylesheet: "", stylesheetIsPrecompiled: false,
      bib: null, assets: new Map(), includes: new Map(),
    });
    expect(job.files).toEqual({});
    expect(job.options).not.toHaveProperty("css");
    expect(job.options).not.toHaveProperty("citeproc");
  });

  test("prepare → convert → finalize by hand equals renderDeck", async () => {
    const inputs = await loadDemoInputs();
    const job = prepareRender(inputs);
    const out = await pandoc.convert(job.options, job.stdin, job.files);
    const manual = finalizeRender(job, out);
    const direct = await renderDeck(pandoc, inputs);
    expect(manual.html).toBe(direct.html);
    expect(manual.warnings).toEqual(direct.warnings);
  }, 60_000);

  test("finalize normalises pandoc's warning shapes", () => {
    const job = prepareRender({
      qmd: "# Hi\n", stylesheet: "", stylesheetIsPrecompiled: false,
      bib: null, assets: new Map(), includes: new Map(),
    });
    const { warnings, diagnostics, stderr, ok } = finalizeRender(job, {
      stdout: "<html><body></body></html>",
      stderr: "boom",
      warnings: ["plain", { pretty: "pretty one", verbosity: "WARNING" }, { pretty: "a note", verbosity: "INFO" }, { other: 1 }],
    });
    expect(warnings).toEqual(["plain", "pretty one", "a note", '{"other":1}']);
    expect(diagnostics.map((d) => d.severity)).toEqual(["warning", "warning", "info", "warning"]);
    expect(stderr).toBe("boom");
    expect(ok).toBe(true);
  });
});

describe("pandoc failures", () => {
  test("an unreadable bibliography yields ok=false with pandoc's reason on stderr", async () => {
    const result = await renderDeck(pandoc, {
      qmd: "# Hi\n", stylesheet: "", stylesheetIsPrecompiled: false,
      bib: "@misc{broken, title={T", assets: new Map(), includes: new Map(),
    });
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("Error reading bibliography");
  }, 30_000);

  test("a missing citation is a warning, a loaded bibliography only an info note", async () => {
    const result = await renderDeck(pandoc, {
      qmd: "# Hi\n\nSee [@nope].\n", stylesheet: "", stylesheetIsPrecompiled: false,
      bib: "@misc{a, title={T}}", assets: new Map(), includes: new Map(),
    });
    expect(result.ok).toBe(true);
    const bySeverity = (s: string) => result.diagnostics.filter((d) => d.severity === s).map((d) => d.message);
    expect(bySeverity("warning").join("\n")).toContain("citation nope not found");
    expect(bySeverity("info").join("\n")).toContain("Loaded references.bib");
  }, 30_000);
});

describe("Sass diagnostics", () => {
  const inputs = (stylesheet: string): RenderInputs => ({
    qmd: "# Hi\n", stylesheet, stylesheetIsPrecompiled: false,
    bib: null, assets: new Map(), includes: new Map(),
  });

  test("deprecations are collected as info, with the theme line, and not printed", () => {
    const job = prepareRender(inputs("$c: #336699;\n.reveal a {\n  color: darken($c, 10%);\n}\n"));
    const infos = job.ctx.diagnostics.filter((d) => d.severity === "info").map((d) => d.message);
    expect(infos.length).toBeGreaterThan(0);
    expect(infos.join("\n")).toMatch(/Sass deprecation \[color-functions\]: darken\(\) is deprecated.*\(theme line 3\)/);
    expect(job.ctx.diagnostics.some((d) => d.severity === "warning")).toBe(false);
    // The CSS itself is unaffected.
    expect(job.ctx.css).toContain(".reveal a");
  });

  test("@warn is a warning; a clean theme yields no diagnostics", () => {
    const warned = prepareRender(inputs("@warn \"check the palette\";\n.reveal { color: red; }\n"));
    expect(warned.ctx.diagnostics).toEqual([
      { severity: "warning", message: "Sass: check the palette" },
    ]);
    expect(prepareRender(inputs(".reveal { color: red; }\n")).ctx.diagnostics).toEqual([]);
  });

  test("Sass messages reach RenderResult.diagnostics but not the pandoc-only warnings list", async () => {
    const result = await renderDeck(pandoc, inputs("@warn \"heads up\";\n.reveal { color: red; }\n"));
    expect(result.diagnostics[0]).toEqual({ severity: "warning", message: "Sass: heads up" });
    expect(result.warnings.join("\n")).not.toContain("heads up");
  }, 30_000);
});
