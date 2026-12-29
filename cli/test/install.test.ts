// install.sh — the a-Shell installer / updater, run for real under `sh`
// (dash on Linux, as in a-Shell) against a folder laid out like /slipway/cli/.

import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { afterAll, describe, expect, test } from "vitest";

const run = promisify(execFile);
const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../install.sh");

const scratch: string[] = [];
afterAll(() => scratch.forEach((d) => rmSync(d, { recursive: true, force: true })));
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "slipway-install-"));
  scratch.push(dir);
  return dir;
}

function setup() {
  const site = tempDir();
  const engineSite = tempDir();
  const home = tempDir();
  mkdirSync(join(home, "Documents"));
  const publish = (js: string, wasm: string) => {
    writeFileSync(join(site, "slipway-ashell.js"), js);
    writeFileSync(join(site, "README.md"), "readme");
    writeFileSync(join(site, "pandoc.wasm"), wasm);
    writeFileSync(join(site, "pandoc.wasm.sha256"), `sha-of-${wasm}\n`);
    copyFileSync(SCRIPT, join(site, "install.sh"));
  };
  const publishEngine = (version: string) => {
    for (const name of ["quarto.wasm", "quarto-sync.js", "quarto.version"]) writeFileSync(join(engineSite, name), `${name} ${version}`);
  };
  const env = { PATH: process.env.PATH!, HOME: home, SLIPWAY_SITE: pathToFileURL(site).href, SLIPWAY_ENGINE_SITE: pathToFileURL(engineSite).href };
  const bin = join(home, "Documents/bin");
  return {
    site, engineSite, bin, publish, publishEngine,
    profile: join(home, "Documents/.profile"),
    sh: (script: string, ...args: string[]) => run("sh", [script, ...args], { env, cwd: home }),
    read: (name: string) => readFileSync(join(bin, name), "utf8"),
  };
}

describe("install.sh", () => {
  test("installs, then updates through the copy it leaves behind", async () => {
    const s = setup();
    s.publish("js1", "wasm1");
    await s.sh(SCRIPT);
    expect(readdirSync(s.bin).sort()).toEqual([
      "pandoc.wasm", "pandoc.wasm.sha256", "slipway-README.md", "slipway-ashell.js", "slipway-update.sh",
    ]);
    expect(s.read("slipway-ashell.js")).toBe("js1");
    expect(existsSync(s.profile)).toBe(false);

    // Same pandoc: not downloaded again (the inode is untouched).
    const inode = statSync(join(s.bin, "pandoc.wasm")).ino;
    s.publish("js2", "wasm1");
    expect((await s.sh(join(s.bin, "slipway-update.sh"))).stdout).toContain("pandoc.wasm is up to date");
    expect(s.read("slipway-ashell.js")).toBe("js2");
    expect(statSync(join(s.bin, "pandoc.wasm")).ino).toBe(inode);

    s.publish("js3", "wasm3");
    await s.sh(join(s.bin, "slipway-update.sh"));
    expect(s.read("pandoc.wasm")).toBe("wasm3");
  });

  test("a failed download leaves the installed version alone", async () => {
    const s = setup();
    s.publish("js1", "wasm1");
    await s.sh(SCRIPT);
    s.publish("js2", "wasm2");
    rmSync(join(s.site, "pandoc.wasm"));
    await expect(s.sh(SCRIPT)).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining("could not download") });
    expect(s.read("slipway-ashell.js")).toBe("js1");
    expect(s.read("pandoc.wasm")).toBe("wasm1");
    // … and the next run still knows pandoc is out of date.
    s.publish("js2", "wasm2");
    await s.sh(SCRIPT);
    expect(s.read("pandoc.wasm")).toBe("wasm2");
    expect(readdirSync(s.bin).filter((f) => f.endsWith(".part"))).toEqual([]);
  });

  test("`quarto` adds the engine; later updates keep it current without being asked", async () => {
    const s = setup();
    s.publish("js1", "wasm1");
    s.publishEngine("1");
    await s.sh(SCRIPT);
    expect(existsSync(join(s.bin, "quarto"))).toBe(false);
    await s.sh(join(s.bin, "slipway-update.sh"), "quarto");
    expect(readdirSync(join(s.bin, "quarto")).sort()).toEqual(["quarto-sync.js", "quarto.version", "quarto.wasm"]);

    const inode = statSync(join(s.bin, "quarto/quarto.wasm")).ino;
    expect((await s.sh(join(s.bin, "slipway-update.sh"))).stdout).toContain("Quarto engine is up to date");
    expect(statSync(join(s.bin, "quarto/quarto.wasm")).ino).toBe(inode);

    // A download that breaks off leaves the old engine whole, and is retried.
    s.publishEngine("2");
    rmSync(join(s.engineSite, "quarto.wasm"));
    await expect(s.sh(join(s.bin, "slipway-update.sh"))).rejects.toMatchObject({ stdout: expect.stringContaining("engine was not changed") });
    expect(s.read("quarto/quarto.wasm")).toBe("quarto.wasm 1");
    expect(s.read("quarto/quarto-sync.js")).toBe("quarto-sync.js 1");
    s.publishEngine("2");
    await s.sh(join(s.bin, "slipway-update.sh"));
    expect(s.read("quarto/quarto.wasm")).toBe("quarto.wasm 2");
    expect(readdirSync(join(s.bin, "quarto")).filter((f) => f.endsWith(".part"))).toEqual([]);
  });

  test("`alias` adds the short command once; anything else is a usage error", async () => {
    const s = setup();
    s.publish("js1", "wasm1");
    writeFileSync(s.profile, "export EDITOR=vim\n");
    s.publishEngine("1");
    await s.sh(SCRIPT, "alias");
    await s.sh(SCRIPT, "quarto", "alias");
    expect(readFileSync(s.profile, "utf8")).toBe(`export EDITOR=vim\nalias slipway='jsc ${s.bin}/slipway-ashell.js'\n`);
    await expect(s.sh(SCRIPT, "bogus")).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining("usage:") });
  });
});
