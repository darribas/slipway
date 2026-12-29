// The a-Shell adapter, as built (dist/slipway-ashell.js), run the way a-Shell
// runs it: the script text evaluated in a shared global scope that offers
// `jsc` (blocking file calls), `prompt` and `process.argv`. Here that scope
// is a node:vm context and the `jsc` object is backed by node:fs with the
// return conventions of a-Shell's own bridge.
//
// This checks the adapter's logic and that its output matches the goldens.
// It is not WebKit and not an iPad: the Phase 4.2 spike run on a device is
// what established that the host really provides all this.

import { createHash } from "node:crypto";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { afterAll, describe, expect, test } from "vitest";

import pkg from "../package.json";
import { demoProject } from "../../themes/install.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, "../dist");
const SCRIPT = readFileSync(join(DIST, "slipway-ashell.js"), "utf8");
// The demo template with the bundled themes (themes/) installed under assets/.
const DEMO = demoProject();
const IMAGO = resolve(HERE, "../../core/test/fixtures/imago-workshop");
const GOLDENS: Record<string, { sha256: string }> = JSON.parse(
  readFileSync(resolve(HERE, "../../core/test/goldens/goldens.json"), "utf8"),
);
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

const scratch: string[] = [];
function tempCopy(src?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "slipway-ashell-"));
  scratch.push(dir);
  if (src) cpSync(src, dir, { recursive: true });
  return dir;
}
afterAll(() => scratch.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** One a-Shell window: a persistent page whose globals survive between `jsc` runs. */
function ashellWindow(scriptDir = DIST) {
  let cwd = "/";
  let consoleCalls = 0;
  const abs = (p: string) => (p.startsWith("/") ? p : join(cwd, p));
  const reads: string[] = [];
  const jsc = {
    readFile: (p: string) => readFileSync(abs(p), "utf8"),
    readFileBase64: (p: string) => (reads.push(abs(p)), readFileSync(abs(p)).toString("base64")),
    writeFile: (p: string, content: string) => (writeFileSync(abs(p), content), 0),
    listFiles: (d: string) => [...readdirSync(abs(d)), ""], // a-Shell's list ends with an empty entry
    isFile: (p: string) => existsSync(abs(p)) && statSync(abs(p)).isFile(),
    isDirectory: (p: string) => existsSync(abs(p)) && statSync(abs(p)).isDirectory(),
    getFileSize: (p: string) => statSync(abs(p)).size,
    makeFolder: (p: string) => { try { mkdirSync(abs(p)); return 0; } catch { return -1; } }, // one level only
  };
  const context = vm.createContext({
    jsc,
    prompt: (message: string) => (message.startsWith("jsc\npickDirectory") ? cwd : null),
    // a-Shell shows console output too, so a line sent there as well as in
    // the completion value is printed twice (4.3c): the script must not use it.
    console: { log: () => consoleCalls++, error: () => consoleCalls++, warn: () => consoleCalls++ },
    TextEncoder, TextDecoder, WebAssembly, Date,
    // a-Shell's page (reported by the device spike). Dart Sass reads
    // location.href when it formats a deprecation notice.
    location: { href: "https://localhost:8443/wasm.html" },
  });
  vm.runInContext("var self = globalThis; var window = globalThis;", context);
  return {
    reads,
    /** `cd dir && jsc slipway-ashell.js …args` */
    run(dir: string, ...args: string[]) {
      cwd = dir;
      consoleCalls = 0;
      const argv = JSON.stringify(["jsc", join(scriptDir, "slipway-ashell.js"), ...args]);
      // a-Shell prepends exactly this kind of preamble to the script text.
      const value: unknown = vm.runInContext(`var process = process ?? {}; process.argv = ${argv}; process.env = {};\n${SCRIPT}`, context);
      // a-Shell prints the completion value (and nothing from console), and
      // reports anything but a string or number as an error.
      expect(typeof value).toBe("string");
      expect(consoleCalls).toBe(0);
      const printed = value as string;
      return { printed, done: /(^|\n)Output created: [^\n]*$/.test(printed) };
    },
  };
}

describe("slipway-ashell.js — same HTML as every other surface", () => {
  const window = ashellWindow();

  test("renders the demo deck to the golden HTML", () => {
    const proj = tempCopy(DEMO);
    const { printed } = window.run(proj, "render", "demos/slide.qmd");
    expect(printed).toMatch(/^slipway: loading pandoc.*\nOutput created: demos\/slide\.html$/s);
    expect(sha(join(proj, "demos/slide.html"))).toBe(GOLDENS["demo-slide"].sha256);
  }, 60_000);

  test("a second render in the same window reuses pandoc: no reload of the wasm", () => {
    const proj = tempCopy(DEMO);
    const wasmReads = () => window.reads.filter((p) => p.endsWith("pandoc.wasm")).length;
    const before = wasmReads();
    expect(before).toBe(1);
    const { printed } = window.run(join(proj, "demos"), "render", "imago-showcase.qmd", "--root", "..");
    expect(printed).toBe("Output created: imago-showcase.html");
    expect(wasmReads()).toBe(before);
    // Theme + fonts (binary, through readFileBase64) + bibliography via ../assets.
    expect(sha(join(proj, "demos/imago-showcase.html"))).toBe(GOLDENS["demo-imago-showcase"].sha256);
  }, 60_000);

  test("images, -o and --print", () => {
    const proj = tempCopy(IMAGO);
    expect(window.run(proj, "render", "slide.qmd", "-o", "out/../deck.html").printed).toBe("Output created: deck.html");
    expect(sha(join(proj, "deck.html"))).toBe(GOLDENS["imago-workshop"].sha256);
    const demo = tempCopy(DEMO);
    window.run(demo, "render", "demos/slide.qmd", "--print", "-o", "print.html");
    expect(sha(join(demo, "print.html"))).toBe(GOLDENS["demo-slide.print"].sha256);
  }, 60_000);

  test("the deck and other non-HTML files are never overwritten", () => {
    const proj = tempCopy();
    const source = "# Hi\n";
    writeFileSync(join(proj, "deck.qmd"), source);
    writeFileSync(join(proj, "notes.md"), source);
    expect(window.run(proj, "render", "deck.qmd", "-o", "deck.qmd").printed).toMatch(/^slipway: the output would overwrite the deck/);
    expect(window.run(proj, "render", "deck.qmd", "-o", "x/../notes.md").printed).toMatch(/^slipway: the output must be an \.html file/);
    expect(readFileSync(join(proj, "deck.qmd"), "utf8")).toBe(source);
    expect(readFileSync(join(proj, "notes.md"), "utf8")).toBe(source);
  });

  test("--print has its own default name; -o creates missing folders", () => {
    const proj = tempCopy();
    writeFileSync(join(proj, "deck.qmd"), "# Hi\n");
    window.run(proj, "render", "deck.qmd");
    const normal = sha(join(proj, "deck.html"));
    expect(window.run(proj, "render", "deck.qmd", "--print").printed).toBe("Output created: deck-print.html");
    expect(sha(join(proj, "deck.html"))).toBe(normal);
    expect(window.run(proj, "render", "deck.qmd", "-o", "out/talks/deck.html").printed).toBe("Output created: out/talks/deck.html");
    expect(sha(join(proj, "out/talks/deck.html"))).toBe(normal);
    // A folder that can't be made: `notes` is a file.
    writeFileSync(join(proj, "notes"), "");
    expect(window.run(proj, "render", "deck.qmd", "-o", "notes/deck.html").printed).toMatch(/error: could not create the output folder .*notes$/);
  }, 60_000);

  test("_quarto.yml marks the root; hidden folders and node_modules are ignored", () => {
    const proj = tempCopy(DEMO);
    writeFileSync(join(proj, "_quarto.yml"), "");
    for (const dir of [".git", "node_modules"]) {
      cpSync(join(proj, "demos"), join(proj, dir), { recursive: true });
      writeFileSync(join(proj, dir, "a.scss"), ".x { color: $nope; }");
    }
    window.run(join(proj, "demos"), "render", "imago-showcase.qmd");
    expect(sha(join(proj, "demos/imago-showcase.html"))).toBe(GOLDENS["demo-imago-showcase"].sha256);
  }, 60_000);

  test("everything comes from the deck's own folder, wherever the command runs", () => {
    // Three talks side by side, rendered from the folder that holds them:
    // the project used to be that folder, so gamma got alpha's theme.
    const talks = tempCopy();
    for (const t of ["alpha", "beta", "gamma"]) {
      mkdirSync(join(talks, t, "assets"), { recursive: true });
      writeFileSync(join(talks, t, "deck.qmd"), `# ${t}\n\n![](pic.png)\n`);
      writeFileSync(join(talks, t, "assets/theme.scss"), `.theme-${t} { color: red; }`);
      writeFileSync(join(talks, t, "assets/pic.png"), t);
    }
    window.reads.length = 0;
    expect(window.run(talks, "render", "gamma/deck.qmd").printed).toBe("Output created: gamma/deck.html");
    const fromParent = readFileSync(join(talks, "gamma/deck.html"), "utf8");
    expect(fromParent.match(/theme-\w+/g)).toEqual(["theme-gamma"]);
    expect(fromParent).toContain(Buffer.from("gamma").toString("base64"));
    expect(window.reads.filter((p) => !p.startsWith(join(talks, "gamma")) && !p.endsWith("pandoc.wasm"))).toEqual([]);
    window.run(join(talks, "gamma"), "render", "deck.qmd");
    expect(readFileSync(join(talks, "gamma/deck.html"), "utf8")).toBe(fromParent);
  }, 60_000);

  test("warnings and errors are printed; a failed render writes nothing", () => {
    const proj = tempCopy();
    writeFileSync(join(proj, "deck.qmd"), "---\ntitle: T\n---\n\n# Hi\n\nSee [@nope].\n");
    writeFileSync(join(proj, "refs.bib"), "@misc{a, title={T}}\n");
    const ok = window.run(proj, "render", "deck.qmd");
    expect(ok.done).toBe(true);
    expect(ok.printed).toContain("warning: Citeproc: citation nope not found");
    expect(ok.printed).not.toContain("Loaded references.bib");
    expect(window.run(proj, "render", "deck.qmd", "--verbose").printed).toContain("info: Loaded references.bib");

    rmSync(join(proj, "deck.html"));
    writeFileSync(join(proj, "theme.scss"), ".reveal { color: $undefined; }\n");
    const sass = window.run(proj, "render", "deck.qmd");
    expect(sass.done).toBe(false);
    expect(sass.printed).toMatch(/error: .*Undefined variable/s);
    rmSync(join(proj, "theme.scss"));
    writeFileSync(join(proj, "refs.bib"), "@misc{broken, title={T");
    const bib = window.run(proj, "render", "deck.qmd");
    expect(bib.done).toBe(false);
    expect(bib.printed).toContain("Error reading bibliography");
    expect(existsSync(join(proj, "deck.html"))).toBe(false);
  }, 60_000);

  test("usage errors, --version, --help", () => {
    const proj = tempCopy();
    writeFileSync(join(proj, "deck.qmd"), "# Hi\n");
    for (const args of [["render"], ["render", "missing.qmd"], ["render", "deck.qmd", "--bogus"], ["frobnicate"]]) {
      const { printed } = window.run(proj, ...args);
      expect(printed, args.join(" ")).toMatch(/^slipway: .*Try 'slipway --help'/s);
    }
    expect(existsSync(join(proj, "deck.html"))).toBe(false);
    // What a-Shell shows (it adds the final newline itself).
    expect(window.run(proj, "--version").printed).toBe(pkg.version);
    expect(window.run(proj, "render").printed).toMatch(/^slipway: .*\nTry 'slipway --help'\.$/s);
    expect(window.run(proj, "--help").printed).toContain("slipway render <deck.qmd>");
    expect(window.run(proj).printed).toContain("slipway render <deck.qmd>");
  });

  // The real engine runs in test-webkit/; here a stand-in with the same interface.
  test("-e quarto: loads the engine once, renders with it, and drops it if it crashes", () => {
    const proj = tempCopy();
    writeFileSync(join(proj, "deck.qmd"), "---\nformat: revealjs\n---\n\n## One\n");
    const w = ashellWindow(proj);
    expect(w.run(proj, "render", "deck.qmd", "-e", "quarto").printed).toMatch(
      /^error: quarto\.wasm not found .*slipway-update\.sh quarto$/,
    );

    mkdirSync(join(proj, "quarto"));
    writeFileSync(join(proj, "quarto/quarto.wasm"), new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 2, 3]));
    writeFileSync(join(proj, "quarto/quarto-sync.js"), `var quarto = { createQuartoInstanceSync(wasm, sass) {
      const files = new Map();
      return {
        clear() { files.clear(); }, write(p, d) { files.set(p, d); }, read() { return null; }, setMetadata() {},
        render(p) {
          if (files.get(p).includes("CRASH")) throw new Error("unreachable");
          return { success: true, format: "revealjs", html: "<!--" + [wasm.length, typeof sass.compileString, p].join("|") + "-->" };
        },
      };
    } }; return quarto;`);
    expect(w.run(proj, "render", "deck.qmd", "-e", "quarto").printed).toMatch(/^slipway: loading quarto.*\nOutput created: deck\.html$/);
    expect(readFileSync(join(proj, "deck.html"), "utf8")).toContain("<!--7|function|/project/deck.qmd-->");
    expect(w.run(proj, "render", "deck.qmd", "-e", "quarto").printed).toBe("Output created: deck.html");

    writeFileSync(join(proj, "bad.qmd"), "CRASH");
    expect(w.run(proj, "render", "bad.qmd", "-e", "quarto").printed).toBe("error: unreachable");
    expect(w.run(proj, "render", "deck.qmd", "-e", "quarto").printed).toMatch(/^slipway: loading quarto/);
  });

  test("no regular expression older iPads can't read", () => {
    // Safari has lookbehind only from iPadOS 16.4; before that it is an error
    // when the script runs, whatever the build's `target` says. (The yaml
    // package has some too, but tries them and falls back.)
    for (const dir of ["../../core/src", "../src"].map((d) => resolve(HERE, d))) {
      for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
        if (!/\.[jt]s$/.test(file) || file.startsWith("generated")) continue;
        expect(readFileSync(join(dir, file), "utf8"), file).not.toMatch(/\(\?<[!=]/);
      }
    }
  });

  test("guide prints the a-Shell README, or one section of it", () => {
    const readme = readFileSync(resolve(HERE, "../README-ashell.md"), "utf8").trimEnd();
    const proj = tempCopy();
    expect(window.run(proj, "guide").printed).toBe(readme);
    expect(window.run(proj, "guide", "images").printed).toMatch(/^## Images and videos\n/);
    expect(window.run(proj, "guide", "update").printed).toContain("slipway-update.sh");
    expect(window.run(proj, "guide", "bogus").printed).toMatch(/^slipway: the guide has no section on "bogus"/);
  });
});

describe("slipway-ashell.js — installation problems", () => {
  test("a clear message when pandoc.wasm is not next to the script", () => {
    const proj = tempCopy();
    writeFileSync(join(proj, "deck.qmd"), "# Hi\n");
    const { printed, done } = ashellWindow(tempCopy()).run(proj, "render", "deck.qmd");
    expect(done).toBe(false);
    expect(printed).toMatch(/error: pandoc\.wasm not found .*next to slipway-ashell\.js/s);
  });

  test("the bundle is one IIFE with nothing for a browser to fetch or import", () => {
    expect(SCRIPT.startsWith('"use strict";(()=>{') || SCRIPT.startsWith("(()=>{")).toBe(true);
    expect(SCRIPT).not.toMatch(/\bimport\s*\(|\brequire\s*\(\s*["']node:/);
  });
});
