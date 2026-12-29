// CLI tests. Two layers:
//   - main() called in-process (fast, covers argument handling, exit codes,
//     project-root detection and golden output);
//   - the built artifact (dist/slipway.mjs + dist/pandoc.wasm, produced by
//     the pretest build) run as a real subprocess, and the npm tarball's
//     file list.
//
// Every render happens in a temp copy of the fixture so nothing is written
// into the repository.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { afterAll, describe, expect, test } from "vitest";

import { USAGE } from "../src/args";
import { EXIT_OK, EXIT_RENDER_ERROR, EXIT_USAGE, main } from "../src/cli";
import { guide } from "../src/guide";
import { findProjectRoot, isInside, toProjectPath } from "../src/root";
import pkg from "../package.json";
import { demoProject } from "../../themes/install.mjs";

const run = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, "..");
// The demo template with the bundled themes (themes/) installed under assets/.
const DEMO = demoProject();
const IMAGO = resolve(HERE, "../../core/test/fixtures/imago-workshop");
const GOLDENS: Record<string, { sha256: string; bytes: number }> = JSON.parse(
  readFileSync(resolve(HERE, "../../core/test/goldens/goldens.json"), "utf8"),
);
const require = createRequire(import.meta.url);
const WASM = resolve(dirname(require.resolve("pandoc-wasm")), "pandoc.wasm");
const README = readFileSync(resolve(CLI_ROOT, "README.md"), "utf8");
const BUNDLE = resolve(CLI_ROOT, "dist/slipway.mjs");

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

const scratch: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "slipway-cli-"));
  scratch.push(dir);
  return dir;
}
function tempCopy(src: string): string {
  const dir = tempDir();
  cpSync(src, dir, { recursive: true });
  return dir;
}
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

async function cli(argv: string[], cwd: string, quartoDir = join(cwd, "no-quarto")) {
  let stdout = "";
  let stderr = "";
  const code = await main(argv, {
    cwd,
    wasmPath: WASM,
    quartoDir,
    readme: README,
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

describe("slipway render — same HTML as the PWA", () => {
  test("demo deck matches core's golden; default output sits next to the deck", async () => {
    const proj = tempCopy(DEMO);
    const { code, stdout } = await cli(["render", "demos/slide.qmd"], proj);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toBe(`Output created: ${join("demos", "slide.html")}\n`);
    expect(sha(join(proj, "demos/slide.html"))).toBe(GOLDENS["demo-slide"].sha256);
  }, 60_000);

  test("Imago showcase (theme + fonts via ../assets) matches core's golden", async () => {
    const proj = tempCopy(DEMO);
    // Run from inside demos/ with no _quarto.yml: cwd would be too narrow a
    // root to find ../assets, so pass --root explicitly.
    const { code } = await cli(["render", "imago-showcase.qmd", "--root", ".."], join(proj, "demos"));
    expect(code).toBe(EXIT_OK);
    expect(sha(join(proj, "demos/imago-showcase.html"))).toBe(GOLDENS["demo-imago-showcase"].sha256);
  }, 60_000);

  test("imago-workshop fixture (local PNG) matches core's golden, with -o", async () => {
    const proj = tempCopy(IMAGO);
    const out = join(tempDir(), "out.html");
    const { code, stdout } = await cli(["render", "slide.qmd", "-o", out], proj);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toBe(`Output created: ${out}\n`); // outside cwd → absolute
    expect(sha(out)).toBe(GOLDENS["imago-workshop"].sha256);
    expect(existsSync(join(proj, "slide.html"))).toBe(false);
  }, 60_000);

  test("the deck and other non-HTML files are never overwritten", async () => {
    const proj = tempDir();
    writeFileSync(join(proj, "deck.qmd"), "# Hi\n");
    for (const out of ["deck.qmd", "./deck.qmd", "notes.md"]) {
      const { code, stderr } = await cli(["render", "deck.qmd", "-o", out], proj);
      expect(code, out).toBe(EXIT_USAGE);
      expect(stderr, out).toMatch(/overwrite the deck|must be an \.html file/);
    }
    expect(readFileSync(join(proj, "deck.qmd"), "utf8")).toBe("# Hi\n");
  });

  test("--print has its own default name; -o creates missing folders, and reports one it can't", async () => {
    const proj = tempDir();
    writeFileSync(join(proj, "deck.qmd"), "# Hi\n");
    expect((await cli(["render", "deck.qmd", "--print"], proj)).stdout).toBe("Output created: deck-print.html\n");
    expect(existsSync(join(proj, "deck.html"))).toBe(false);
    expect((await cli(["render", "deck.qmd", "-o", "out/talks/deck.html"], proj)).code).toBe(EXIT_OK);
    expect(existsSync(join(proj, "out/talks/deck.html"))).toBe(true);
    writeFileSync(join(proj, "notes"), "");
    const blocked = await cli(["render", "deck.qmd", "-o", "notes/deck.html"], proj);
    expect(blocked.code).toBe(EXIT_RENDER_ERROR);
    expect(blocked.stderr).toMatch(/^error: could not write notes\/deck\.html/);
  }, 60_000);

  test("--print writes the print variant", async () => {
    const proj = tempCopy(DEMO);
    const { code } = await cli(["render", "demos/slide.qmd", "--print", "--output=print.html"], proj);
    expect(code).toBe(EXIT_OK);
    expect(sha(join(proj, "print.html"))).toBe(GOLDENS["demo-slide.print"].sha256);
  }, 60_000);

  test("a _quarto.yml above the deck marks the project root", async () => {
    const proj = tempCopy(DEMO);
    writeFileSync(join(proj, "_quarto.yml"), "project:\n  title: demo\n");
    // cwd is demos/ — without _quarto.yml the showcase could not see ../assets.
    const { code } = await cli(["render", "imago-showcase.qmd"], join(proj, "demos"));
    expect(code).toBe(EXIT_OK);
    expect(sha(join(proj, "demos/imago-showcase.html"))).toBe(GOLDENS["demo-imago-showcase"].sha256);
  }, 60_000);
});

describe("warnings and exit codes", () => {
  test("pandoc warnings go to stderr; info notes only with --verbose", async () => {
    const proj = tempDir();
    writeFileSync(join(proj, "deck.qmd"), "---\ntitle: T\nbibliography: refs.bib\n---\n\n# Hi\n\nSee [@nope].\n");
    writeFileSync(join(proj, "refs.bib"), "@misc{a, title={T}}\n");
    const quiet = await cli(["render", "deck.qmd"], proj);
    expect(quiet.code).toBe(EXIT_OK);
    expect(quiet.stderr).toContain("warning: Citeproc: citation nope not found");
    expect(quiet.stderr).not.toContain("Loaded references.bib");
    expect(quiet.stdout).toBe("Output created: deck.html\n");
    const verbose = await cli(["render", "deck.qmd", "--verbose"], proj);
    expect(verbose.stderr).toContain("info: Loaded references.bib");
  }, 60_000);

  test("a pandoc error exits 1 and writes nothing", async () => {
    const proj = tempDir();
    writeFileSync(join(proj, "deck.qmd"), "---\ntitle: T\n---\n\n# Hi\n");
    writeFileSync(join(proj, "refs.bib"), "@misc{broken, title={T");
    const { code, stderr, stdout } = await cli(["render", "deck.qmd"], proj);
    expect(code).toBe(EXIT_RENDER_ERROR);
    expect(stderr).toContain("Error reading bibliography");
    expect(stdout).toBe("");
    expect(existsSync(join(proj, "deck.html"))).toBe(false);
  }, 60_000);

  test("a Sass error exits 1 and writes nothing", async () => {
    const proj = tempDir();
    writeFileSync(join(proj, "deck.qmd"), "---\ntitle: T\n---\n\n# Hi\n");
    writeFileSync(join(proj, "theme.scss"), ".reveal { color: $undefined-variable; }\n");
    const { code, stderr } = await cli(["render", "deck.qmd"], proj);
    expect(code).toBe(EXIT_RENDER_ERROR);
    expect(stderr).toMatch(/error: .*Undefined variable/s);
    expect(existsSync(join(proj, "deck.html"))).toBe(false);
  }, 60_000);

  test("usage errors and missing files exit 2", async () => {
    const proj = tempDir();
    writeFileSync(join(proj, "deck.qmd"), "# Hi\n");
    const elsewhere = tempDir();
    for (const argv of [
      ["render"],
      ["render", "missing.qmd"],
      ["render", "deck.qmd", "extra.qmd"],
      ["render", "deck.qmd", "--bogus"],
      ["render", "deck.qmd", "-o"],
      ["render", "deck.qmd", "--root", "no-such-dir"],
      ["render", "deck.qmd", "--root", elsewhere], // deck outside the root
      ["frobnicate"],
      [],
    ]) {
      const { code } = await cli(argv, proj);
      expect(code, argv.join(" ")).toBe(EXIT_USAGE);
    }
    expect(existsSync(join(proj, "deck.html"))).toBe(false);
  });

  test("--version and --help exit 0", async () => {
    const version = await cli(["--version"], tempDir());
    expect(version).toMatchObject({ code: EXIT_OK, stdout: `${pkg.version}\n` });
    const help = await cli(["--help"], tempDir());
    expect(help.code).toBe(EXIT_OK);
    expect(help.stdout).toContain("slipway render <deck.qmd>");
  });
});

describe("-e / --engine", () => {
  const deck = "---\nformat: revealjs\n---\n\n## One\n";
  function project(): string {
    const proj = tempDir();
    writeFileSync(join(proj, "deck.qmd"), deck);
    return proj;
  }

  test("quarto, or q2, loads quarto.mjs + quarto.wasm and renders with them", async () => {
    // A stand-in with the real module's interface (quarto/entry.js).
    const dir = tempDir();
    writeFileSync(join(dir, "quarto.wasm"), "wasm");
    writeFileSync(join(dir, "quarto.mjs"), `export async function createQuartoInstance(wasm, sass) {
      const files = new Map();
      return {
        clear: () => files.clear(), write: (p, d) => files.set(p, d), read: () => null, setMetadata() {},
        render: async (p) => ({ success: true, format: "revealjs", html: "<!--" + [new TextDecoder().decode(wasm), typeof sass.compileString, p, files.get(p)].join("|") + "-->" }),
      };
    }`);
    for (const flags of [["-e", "quarto"], ["--engine=quarto"], ["--engine", "q2"]]) {
      const proj = project();
      const { code, stdout, stderr } = await cli(["render", "deck.qmd", ...flags], proj, dir);
      expect({ code, stdout, stderr }).toEqual({ code: EXIT_OK, stdout: "Output created: deck.html\n", stderr: "" });
      expect(readFileSync(join(proj, "deck.html"), "utf8")).toContain(`<!--wasm|function|/project/deck.qmd|${deck}-->`);
    }
  });

  test("says so when the engine isn't installed, and writes nothing", async () => {
    const proj = project();
    const { code, stderr } = await cli(["render", "deck.qmd", "-e", "quarto"], proj);
    expect(code).toBe(EXIT_RENDER_ERROR);
    expect(stderr).toMatch(/quarto engine is not installed.*no-quarto.*slipway guide quarto/);
    expect(existsSync(join(proj, "deck.html"))).toBe(false);
    expect(guide(README, "quarto")).toContain("SLIPWAY_QUARTO");
  });

  test("an unknown engine is a usage error", async () => {
    const { code, stderr } = await cli(["render", "deck.qmd", "-e", "latex"], project());
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toContain("unknown engine: latex");
  });
});

describe("slipway guide", () => {
  test("prints the whole README, or the sections a topic names", async () => {
    const dir = tempDir();
    expect(await cli(["guide"], dir)).toEqual({ code: EXIT_OK, stdout: README, stderr: "" });
    const { stdout } = await cli(["guide", "images"], dir);
    expect(stdout).toMatch(/^## Images and videos\n/);
    expect(stdout).toContain("HEIC");
    expect(stdout).not.toContain("## Citations");
    expect((await cli(["guide", "Image"], dir)).stdout).toBe(stdout);
    // More than one word; a sub-section on its own; one inside its parent.
    expect((await cli(["guide", "new", "deck"], dir)).stdout).toMatch(/^## Start a new deck\n/);
    expect((await cli(["guide", "update"], dir)).stdout).toMatch(/^### Update or uninstall\n/);
    const install = (await cli(["guide", "install"], dir)).stdout;
    expect(install).toMatch(/^## Install\n/);
    expect(install.match(/### Update/g)).toHaveLength(1);
    expect((await cli(["guide", "--help"], dir)).stdout).toContain("Usage:");
  });

  test("an unknown topic lists the sections", async () => {
    for (const topic of ["bogus", "??"]) {
      const { code, stdout, stderr } = await cli(["guide", topic], tempDir());
      expect(code).toBe(EXIT_USAGE);
      expect(stdout).toBe("");
      expect(stderr).toMatch(/no section on ".*"\. It has:\n  Install\n.*  Images and videos\n/s);
    }
  });

  test("every topic --help mentions exists in both guides", () => {
    const topics = /Also: ([^…]*), …/.exec(USAGE)![1].split(", ");
    expect(topics).toContain("citations");
    for (const file of ["README.md", "README-ashell.md"]) {
      const text = readFileSync(resolve(CLI_ROOT, file), "utf8");
      for (const topic of ["images", ...topics]) expect(guide(text, topic), `${file}: ${topic}`).toMatch(/^##/);
    }
  });
});

describe("project root detection", () => {
  test("explicit root wins, relative to cwd", () => {
    expect(findProjectRoot("/p/slides/deck.qmd", "/p/slides", "..")).toBe(resolve("/p"));
  });

  test("--root, else the nearest _quarto.yml above the deck, else the deck's folder — never the cwd", () => {
    const base = tempDir();
    mkdirSync(join(base, "proj/slides/deep"), { recursive: true });
    const deck = join(base, "proj/slides/deep/deck.qmd");
    writeFileSync(deck, "# Hi\n");
    expect(findProjectRoot(deck, join(base, "proj"))).toBe(join(base, "proj/slides/deep"));
    expect(findProjectRoot(deck, tempDir())).toBe(join(base, "proj/slides/deep"));
    expect(findProjectRoot(deck, join(base, "proj/slides"), "..")).toBe(join(base, "proj"));
    // The nearest _quarto.yml wins.
    writeFileSync(join(base, "proj/_quarto.yml"), "");
    expect(findProjectRoot(deck, join(base, "proj/slides/deep"))).toBe(join(base, "proj"));
    writeFileSync(join(base, "proj/slides/_quarto.yml"), "");
    expect(findProjectRoot(deck, join(base, "proj"))).toBe(join(base, "proj/slides"));
  });

  test("path helpers", () => {
    expect(isInside("/a/b", "/a/b/c/d.qmd")).toBe(true);
    expect(isInside("/a/b", "/a/b")).toBe(true);
    expect(isInside("/a/b", "/a/bc/d.qmd")).toBe(false);
    expect(isInside("/a/b", "/a/d.qmd")).toBe(false);
    expect(toProjectPath("/a/b", "/a/b/c/d.qmd")).toBe("c/d.qmd");
  });

  test("hidden files and folders and node_modules are not part of the project", async () => {
    const proj = tempDir();
    writeFileSync(join(proj, "deck.qmd"), "---\ntitle: T\n---\n\n# Hi\n");
    for (const dir of [".git", "node_modules/pkg", ".quarto"]) {
      mkdirSync(join(proj, dir), { recursive: true });
      // A broken stylesheet: if the walker picked it up as the fallback
      // theme, the render would fail.
      writeFileSync(join(proj, dir, "a.scss"), ".x { color: $nope; }");
    }
    writeFileSync(join(proj, "._a.scss"), ".x { color: $nope; }"); // macOS metadata
    symlinkSync("me@host.123", join(proj, ".#deck.qmd")); // Emacs lock: a dangling link
    const { code } = await cli(["render", "deck.qmd"], proj);
    expect(code).toBe(EXIT_OK);
  }, 60_000);
});

describe("built artifact", () => {
  test("dist/slipway.mjs renders the golden deck as a subprocess, offline", async () => {
    const proj = tempCopy(DEMO);
    const { stdout } = await run(process.execPath, [BUNDLE, "render", "demos/slide.qmd"], {
      cwd: proj,
      // Any network use would have to go through these; point them nowhere.
      env: { ...process.env, HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "" },
    });
    expect(stdout).toBe(`Output created: ${join("demos", "slide.html")}\n`);
    expect(sha(join(proj, "demos/slide.html"))).toBe(GOLDENS["demo-slide"].sha256);
  }, 60_000);

  test("dist/slipway.mjs --version, and exit code 2 for a missing deck", async () => {
    const { stdout } = await run(process.execPath, [BUNDLE, "--version"]);
    expect(stdout.trim()).toBe(pkg.version);
    await expect(run(process.execPath, [BUNDLE, "render", "nope.qmd"], { cwd: tempDir() })).rejects.toMatchObject({
      code: EXIT_USAGE,
    });
  }, 30_000);

  test("the bundle has no bare-package imports left (installs without a registry)", () => {
    const src = readFileSync(BUNDLE, "utf8");
    const imports = [...src.matchAll(/^import\s[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    for (const spec of imports) expect(spec, spec).toMatch(/^node:/);
    expect(pkg).not.toHaveProperty("dependencies");
  });

  test("the npm tarball ships exactly the bundle, the wasm, the README and the manifest", async () => {
    const { stdout } = await run("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: CLI_ROOT });
    const files = (JSON.parse(stdout)[0].files as Array<{ path: string }>).map((f) => f.path).sort();
    expect(files).toEqual(["README.md", "dist/pandoc.wasm", "dist/slipway.mjs", "package.json"]);
  }, 60_000);
});
