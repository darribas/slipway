// The Quarto engine. The first group checks what Slipway does around q2 with
// a stand-in for it; the second renders real decks, against
// goldens/quarto.json, when the engine has been built (quarto/build.sh).
// CI's quarto-engine workflow builds it and sets SLIPWAY_REQUIRE_QUARTO, so
// there the second group can't be skipped by accident.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, test } from "vitest";

import { quartoEngine, renderQuartoSync, sass } from "../src/index";
import type { Engine, QuartoInstance, QuartoInstanceSync } from "../src/index";
import { dirProjectFS, dirProjectFSSync, memProjectFS } from "./helpers/project";
import { demoProject } from "../../themes/install.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** A q2 that knows no Quarto: it returns `reply` and remembers what it was given. */
function fakeQuarto(reply: Awaited<ReturnType<QuartoInstance["render"]>>, generated: Record<string, string> = {}) {
  const files = new Map<string, string | Uint8Array>([["/project/stale.qmd", "from an earlier render"]]);
  const calls: string[] = [];
  const quarto: QuartoInstance = {
    clear: () => files.clear(),
    write: (path, data) => void files.set(path, data),
    read: (path) => generated[path] ?? null,
    setMetadata: (yaml) => void calls.push(yaml),
    render: async (path) => (calls.push(path), reply),
  };
  return { files, calls, engine: quartoEngine(quarto) };
}

const DECK = "---\nformat:\n  revealjs:\n    theme: ../assets/t.scss\n---\n\n## One\n\n![](../assets/a.png)\n";
const PROJECT = {
  "talks/deck.qmd": DECK,
  "assets/t.scss": "@font-face { src: url('fonts/f.woff2') }",
  "assets/fonts/f.woff2": new Uint8Array([1, 2, 3]),
  "assets/a.png": new Uint8Array([4, 5, 6]),
  "data/big.csv": "never needed",
};

describe("Quarto engine — around q2", () => {
  test("hands over the project's source files, and only those", async () => {
    const { files, calls, engine } = fakeQuarto({ success: true, format: "revealjs", html: "" });
    await engine.render("talks/deck.qmd", memProjectFS(PROJECT));
    expect([...files.keys()].sort()).toEqual(["/project/assets/t.scss", "/project/talks/deck.qmd"]);
    expect(calls).toEqual(["html-math-method: mathml", "/project/talks/deck.qmd"]);
  });

  test("a theme outside the project folder is found, as with the pandoc engine", async () => {
    const { files, engine } = fakeQuarto({ success: true, format: "revealjs", html: "" });
    await engine.render("deck.qmd", memProjectFS({ "deck.qmd": DECK, "../assets/t.scss": "a{}" }));
    expect(files.get("/assets/t.scss")).toBe("a{}");
  });

  test("puts generated files, fonts and images into the document", async () => {
    const html =
      '<head>\n<link rel="stylesheet" href="/.quarto/theme.css">\n</head><body><img src="../assets/a.png" />' +
      '<script src="/.quarto/reveal.js"></script></body>';
    const { engine } = fakeQuarto({ success: true, format: "revealjs", html }, {
      "/.quarto/theme.css": '@import"https://fonts.googleapis.com/css2?family=A:wght@1;2&display=swap";@font-face{src:url("fonts/f.woff2")}p{color:red}',
      "/.quarto/reveal.js": 'var s = "</script>";',
    });
    const result = await engine.render("talks/deck.qmd", memProjectFS(PROJECT));
    expect(result.ok).toBe(true);
    expect(result.html).toContain("<style>\n@font-face{src:url(data:font/woff2;base64,AQID)}p{color:red}\n</style>");
    expect(result.html).toContain('<img src="data:image/png;base64,BAUG" />');
    expect(result.html).toContain('<script>\nvar s = "<\\/script>";\n</script>');
    expect(result.html).not.toMatch(/\/\.quarto\/|googleapis/);
  });

  test("warnings keep their line and hint; paths are the author's", async () => {
    const warning = { kind: "warning", title: "Include not expanded", problem: "It is in a heading", hints: ["Move it"], start_line: 7 };
    const ok = fakeQuarto({ success: true, format: "revealjs", html: "", warnings: [warning] });
    expect((await ok.engine.render("talks/deck.qmd", memProjectFS(PROJECT))).diagnostics).toEqual([
      { severity: "warning", message: "line 7: Include not expanded: It is in a heading (Move it)" },
    ]);
    const bad = fakeQuarto({ success: false, error: "Error: Custom theme file not found: /project/assets/x.scss" });
    expect(await bad.engine.render("talks/deck.qmd", memProjectFS(PROJECT))).toMatchObject({
      ok: false, html: "", stderr: "Error: Custom theme file not found: assets/x.scss",
    });
  });

  test("a document that isn't a slide deck is refused by name", async () => {
    const { engine } = fakeQuarto({ success: true, format: "html", html: "<p>" });
    const result = await engine.render("talks/deck.qmd", memProjectFS(PROJECT));
    expect(result.ok).toBe(false);
    expect(result.stderr).toMatch(/format is "html".*format: revealjs/);
  });
});

const DIST = resolve(HERE, "../../quarto/dist");
const built = existsSync(resolve(DIST, "quarto.wasm"));
const GOLDENS = resolve(HERE, "goldens/quarto.json");

test("the engine is there when CI says it must be", () => {
  if (process.env.SLIPWAY_REQUIRE_QUARTO) expect(built).toBe(true);
});

describe.skipIf(!built)("Quarto engine — real renders", async () => {
  if (!built) return;
  const { createQuartoInstance } = (await import(/* @vite-ignore */ resolve(DIST, "quarto.mjs"))) as {
    createQuartoInstance(wasm: Uint8Array, hostSass: typeof sass): Promise<QuartoInstance>;
  };
  const engine: Engine = quartoEngine(await createQuartoInstance(readFileSync(resolve(DIST, "quarto.wasm")), sass));

  const DEMO = demoProject();
  // The seed deck and the Imago showcase are dated `today`; pin that.
  const dated = (path: string) => ({ [path]: readFileSync(resolve(DEMO, path), "utf8").replace(/^date: today$/m, "date: 2026-01-01") });
  const decks: Record<string, Record<string, string>> = {
    "demos/slide.qmd": dated("demos/slide.qmd"),
    "demos/imago-showcase.qmd": dated("demos/imago-showcase.qmd"),
    "demos/travelogue-showcase.qmd": {},
    "journal.qmd": { "journal.qmd": "---\ntitle: Journal\nformat:\n  revealjs:\n    theme: assets/journal.scss\n---\n\n## Serif\n\nMath $e^{i\\pi}$.\n" },
  };
  const recorded = existsSync(GOLDENS) ? JSON.parse(readFileSync(GOLDENS, "utf8")) : {};
  const seen: Record<string, { sha256: string; bytes: number }> = {};

  for (const [path, overlay] of Object.entries(decks)) {
    test(`${path} renders to the recorded HTML, self-contained`, async () => {
      const result = await engine.render(path, dirProjectFS(DEMO, overlay));
      expect(result.stderr).toBe("");
      expect(result.html).toContain("Reveal.initialize(");
      expect(result.html).not.toMatch(/<(?:link|script)[^>]*(?:href|src)=|@import|url\(["']?fonts\//);
      const buf = Buffer.from(result.html, "utf8");
      seen[path] = { sha256: createHash("sha256").update(buf).digest("hex"), bytes: buf.length };
      if (!process.env.UPDATE_GOLDENS) expect(seen[path]).toEqual(recorded[path]);
    }, 60_000);
  }

  // What a-Shell runs: the other bundle, in one blocking call.
  test("the synchronous bundle gives the same HTML and the same errors", () => {
    const glue = readFileSync(resolve(DIST, "quarto-sync.js"), "utf8");
    const { createQuartoInstanceSync } = new Function(glue)() as {
      createQuartoInstanceSync(wasm: Uint8Array, hostSass: typeof sass): QuartoInstanceSync;
    };
    const quarto = createQuartoInstanceSync(readFileSync(resolve(DIST, "quarto.wasm")), sass);
    for (const [path, overlay] of Object.entries(decks)) {
      const { html, stderr } = renderQuartoSync(quarto, path, dirProjectFSSync(DEMO, overlay));
      expect(stderr).toBe("");
      expect(createHash("sha256").update(html).digest("hex"), path).toBe(seen[path].sha256);
    }
    const bad = { "bad.qmd": "---\nformat:\n  revealjs:\n    theme: gone.scss\n---\n" };
    expect(renderQuartoSync(quarto, "bad.qmd", dirProjectFSSync(DEMO, bad)).stderr).toMatch(/gone\.scss/);
  }, 60_000);

  test("math is MathML and the theme's fonts are embedded", async () => {
    const { html } = await engine.render("journal.qmd", dirProjectFS(DEMO, decks["journal.qmd"]));
    expect(html).toContain("<math");
    expect(html).toContain("data:font/woff;base64,");
  });

  test("errors are q2's own, with the line", async () => {
    const result = await engine.render("bad.qmd", memProjectFS({ "bad.qmd": "---\nformat: revealjs\n---\n\n::: {.x\n\nfoo\n" }));
    expect(result.ok).toBe(false);
    expect(result.stderr).toMatch(/Unclosed Attribute Specifier[\s\S]*bad\.qmd:5/);
  });

  test("a Typst paper is recognised, and politely refused for now", async () => {
    const result = await engine.render("paper.qmd", memProjectFS({ "paper.qmd": "---\nformat: typst\n---\n\nhi\n" }));
    expect(result.stderr).toMatch(/format is "typst"/);
  });

  afterAll(() => {
    if (process.env.UPDATE_GOLDENS) writeFileSync(GOLDENS, JSON.stringify(seen, null, 2) + "\n");
  });
});
