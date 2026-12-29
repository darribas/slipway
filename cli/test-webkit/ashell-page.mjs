// The built a-Shell script (cli/dist/slipway-ashell.js) in a real WebKit page.
//
// cli/test/ashell.test.ts covers the adapter's logic in a node:vm context;
// that is V8 with Node's globals, and it missed two output bugs that only
// showed up on an iPad (4.3b, 4.3c). a-Shell's `jsc` evaluates a script in a
// WKWebView, so this runs it in the same engine, with the page's own globals
// and nothing else: one page = one a-Shell window, one page.evaluate(text) =
// one `jsc` run.
//
// What is still stood in for is a-Shell itself. Its `jsc` object makes
// blocking calls to the app; here the same calls are synchronous requests to
// a small local server over the real file system. Memory limits and timings
// on a device are not reproduced either.
//
// Needs `npm run build` in cli/ first. SLIPWAY_BROWSER=chromium runs the same
// tests in Chromium, for machines where WebKit can't be downloaded.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as playwright from "playwright";

import { demoProject } from "../../themes/install.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, "../dist");
const SCRIPT_PATH = join(DIST, "slipway-ashell.js");
const SCRIPT = readFileSync(SCRIPT_PATH, "utf8");
const VERSION = JSON.parse(readFileSync(resolve(HERE, "../package.json"), "utf8")).version;
const GOLDENS = JSON.parse(readFileSync(resolve(HERE, "../../core/test/goldens/goldens.json"), "utf8"));
const QUARTO_GOLDENS = JSON.parse(readFileSync(resolve(HERE, "../../core/test/goldens/quarto.json"), "utf8"));
const BROWSER = process.env.SLIPWAY_BROWSER || "webkit";
const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

const scratch = [];
function tempCopy(src) {
  const dir = mkdtempSync(join(tmpdir(), "slipway-webkit-"));
  scratch.push(dir);
  if (src) cpSync(src, dir, { recursive: true });
  return dir;
}

/** The app side of the bridge: a-Shell's file calls, with its return conventions. */
const OPS = {
  // a-Shell answers a failed read with the error's text, not an exception.
  readFile: (p) => { try { return readFileSync(p, "utf8"); } catch (e) { return String(e.message); } },
  readFileBase64: (p) => { try { return readFileSync(p).toString("base64"); } catch (e) { return String(e.message); } },
  writeFile: (p, content) => { try { writeFileSync(p, content); return 0; } catch { return -1; } },
  listFiles: (p) => [...readdirSync(p), ""], // the list ends with an empty entry
  isFile: (p) => existsSync(p) && statSync(p).isFile(),
  isDirectory: (p) => existsSync(p) && statSync(p).isDirectory(),
  getFileSize: (p) => (existsSync(p) ? statSync(p).size : -1),
  makeFolder: (p) => { try { mkdirSync(p); return 0; } catch { return -1; } },
};

let server, browser, page;
const problems = [];

before(async () => {
  server = createServer((req, res) => {
    const op = req.url.slice(1);
    if (op === "") {
      res.setHeader("content-type", "text/html");
      res.end("<!doctype html><meta charset=utf-8><title>a-Shell</title>");
      return;
    }
    if (!(op in OPS)) { res.statusCode = 404; res.end(); return; }
    const body = [];
    req.on("data", (c) => body.push(c)).on("end", () => {
      const [path, content] = JSON.parse(Buffer.concat(body).toString("utf8"));
      const value = OPS[op](path, content);
      // File contents go back raw: the 78 MB of base64 is not worth quoting.
      const raw = typeof value === "string";
      res.setHeader("content-type", raw ? "text/plain; charset=utf-8" : "application/json");
      res.end(raw ? value : JSON.stringify(value));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));

  // Chromium refuses to compile a module this size synchronously; WebKit doesn't.
  const args = BROWSER === "chromium" ? ["--enable-features=WebAssemblyUnlimitedSyncCompilation"] : [];
  browser = await playwright[BROWSER].launch({ args });
  page = await browser.newPage();
  page.on("console", (m) => problems.push(`console.${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(() => {
    const call = (op) => (...args) => {
      // Relative paths are relative to the shell's current directory.
      if (!args[0].startsWith("/")) args[0] = `${window.__cwd}/${args[0]}`;
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/${op}`, false);
      xhr.send(JSON.stringify(args));
      if (xhr.status !== 200) throw new Error(`jsc.${op}: HTTP ${xhr.status}`);
      return xhr.getResponseHeader("content-type").startsWith("text/plain") ? xhr.responseText : JSON.parse(xhr.responseText);
    };
    window.jsc = Object.fromEntries(
      ["readFile", "readFileBase64", "writeFile", "listFiles", "isFile", "isDirectory", "getFileSize", "makeFolder"].map((op) => [op, call(op)]),
    );
    window.prompt = (message) => (message.startsWith("jsc\npickDirectory") ? window.__cwd : null);
  });
});

after(async () => {
  await browser?.close();
  server?.close();
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

/** `cd dir && jsc slipway-ashell.js …args`; returns what a-Shell would print. */
async function run(dir, ...args) {
  problems.length = 0;
  await page.evaluate((cwd) => { window.__cwd = cwd; }, dir);
  const argv = JSON.stringify(["jsc", SCRIPT_PATH, ...args]);
  // a-Shell prepends this kind of preamble; a string is evaluated as script
  // text and resolves to its completion value, like evaluateJavaScript.
  const value = await page.evaluate(`var process = process ?? {}; process.argv = ${argv}; process.env = {};\n${SCRIPT}`);
  // Anything but a string or number is an "unsupported type" error in a-Shell
  // (4.3b); console output is shown as well, so lines came out twice (4.3c).
  assert.equal(typeof value, "string");
  assert.deepEqual(problems, []);
  return value;
}

describe(`slipway-ashell.js in ${BROWSER}`, () => {
  test("--version and usage errors", async () => {
    const dir = tempCopy();
    assert.equal(await run(dir, "--version"), VERSION);
    assert.match(await run(dir, "render", "missing.qmd"), /^slipway: deck not found: missing\.qmd/);
  });

  test("the first render loads pandoc and matches the golden", async () => {
    const proj = tempCopy(demoProject());
    assert.match(await run(proj, "render", "demos/slide.qmd"), /^slipway: loading pandoc.*\nOutput created: demos\/slide\.html$/s);
    assert.equal(sha(join(proj, "demos/slide.html")), GOLDENS["demo-slide"].sha256);
  });

  test("a second render reuses pandoc; theme fonts and bibliography included", async () => {
    const proj = tempCopy(demoProject());
    assert.equal(await run(proj, "render", "demos/imago-showcase.qmd"), "Output created: demos/imago-showcase.html");
    assert.equal(sha(join(proj, "demos/imago-showcase.html")), GOLDENS["demo-imago-showcase"].sha256);
  });

  // Only when the engine has been built (quarto/build.sh); the Quarto engine
  // workflow builds it and insists.
  const skip = !existsSync(join(DIST, "quarto/quarto.wasm")) && !process.env.SLIPWAY_REQUIRE_QUARTO;
  test("-e quarto: the real engine starts and matches its golden; the next render reuses it", { skip }, async () => {
    const proj = tempCopy(demoProject());
    const deck = "demos/travelogue-showcase.qmd";
    assert.match(await run(proj, "render", deck, "-e", "quarto"), /^slipway: loading quarto.*\nwarning: [^\n]*\nOutput created: demos\/travelogue-showcase\.html$/s);
    assert.equal(sha(join(proj, "demos/travelogue-showcase.html")), QUARTO_GOLDENS[deck].sha256);
    const started = Date.now();
    assert.match(await run(proj, "render", deck, "-e", "quarto"), /^warning: [^\n]*\nOutput created/);
    assert.ok(Date.now() - started < 5_000, `took ${Date.now() - started} ms`);
    // The page's own promises still work: they are only replaced inside the engine.
    assert.equal(await page.evaluate(() => Promise.resolve(1).then((x) => x + 1)), 2);
    writeFileSync(join(proj, "bad.qmd"), "---\nformat: revealjs\n---\n\n::: {.x\n\nfoo\n");
    assert.match(await run(proj, "render", "bad.qmd", "-e", "quarto"), /bad\.qmd:5/);
    assert.equal(existsSync(join(proj, "bad.html")), false);
  });

  test("a Sass error is printed and writes nothing", async () => {
    const dir = tempCopy();
    writeFileSync(join(dir, "deck.qmd"), "# Hi\n");
    writeFileSync(join(dir, "theme.scss"), ".reveal { color: $undefined; }\n");
    assert.match(await run(dir, "render", "deck.qmd"), /error: .*Undefined variable/s);
    assert.equal(existsSync(join(dir, "deck.html")), false);
  });

  test("photos and videos end up inside the file, and a video background plays from it", async () => {
    const dir = tempCopy();
    // The size of a real photo; going through pandoc it took over 20 s.
    writeFileSync(join(dir, "photo.jpg"), Buffer.alloc(3_000_000, "photo"));
    writeFileSync(join(dir, "clip.mp4"), Buffer.alloc(200_000, "clip"));
    writeFileSync(join(dir, "deck.qmd"), '# A {background-video="clip.mp4"}\n\n![](photo.jpg)\n\n![](clip.mp4#t=1)\n\n![](gone.png)\n');
    const started = Date.now();
    assert.equal(
      await run(dir, "render", "deck.qmd"),
      'warning: "gone.png" not found; the slide will have a gap\nOutput created: deck.html',
    );
    assert.ok(Date.now() - started < 15_000, `took ${Date.now() - started} ms`);
    const deck = await browser.newPage();
    await deck.goto(pathToFileURL(join(dir, "deck.html")).href);
    await deck.waitForFunction(() => window.Reveal?.isReady?.());
    const seen = await deck.evaluate(async () => {
      const source = document.querySelector(".backgrounds video source");
      const video = document.querySelector(".slides video");
      const image = document.querySelector(".slides img");
      return {
        type: source?.type,
        video: (await (await fetch(source.src)).arrayBuffer()).byteLength,
        inline: /^blob:.*#t=1$/.test(video.getAttribute("src") || video.dataset.src),
        image: atob((image.src || image.dataset.src).split(",")[1]).length,
      };
    });
    assert.deepEqual(seen, { type: "video/mp4", video: 200_000, inline: true, image: 3_000_000 });
    await deck.close();
  });

  test("the rendered file presents: reveal.js starts and moves between slides", async () => {
    const proj = tempCopy(demoProject());
    await run(proj, "render", "demos/slide.qmd");
    const deck = await browser.newPage();
    const errors = [];
    deck.on("pageerror", (e) => errors.push(e.message));
    await deck.goto(pathToFileURL(join(proj, "demos/slide.html")).href);
    await deck.waitForFunction(() => window.Reveal?.isReady?.());
    const moved = await deck.evaluate(() => {
      const from = JSON.stringify(Reveal.getIndices());
      Reveal.next();
      return from !== JSON.stringify(Reveal.getIndices());
    });
    assert.equal(moved, true);
    assert.deepEqual(errors, []);
    await deck.close();
  });
});
