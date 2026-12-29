// How far is q2 with slides? Renders one small deck per feature (features.mjs)
// with a released `q2`, looks at each in a browser, and compares with the last
// recorded release in RESULTS.md. See ../README.md.
//
//   node quarto/progress/check.mjs                 the newest release
//   node quarto/progress/check.mjs 2.0.55          that release
//   node quarto/progress/check.mjs recorded        the release in RESULTS.md
//   node quarto/progress/check.mjs --with <cmd>    any `quarto`-like command, e.g. Quarto 1
//   … --record                                     write RESULTS.md
//
// Exit code: 0 as recorded (or recorded now), 1 something changed, 2 it didn't run.
// Needs python3 with pip (q2 comes from PyPI) and Playwright's Chromium: `npm ci`
// and `npx playwright install chromium` in cli/test-webkit, or a global install.

import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { features } from "./features.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(HERE, "RESULTS.md");
const run = promisify(execFile);
const args = process.argv.slice(2);
const record = args.includes("--record");
const withCmd = args.includes("--with") ? args[args.indexOf("--with") + 1] : null;
const wanted = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--with") ?? "latest";

function die(message) {
  console.error(`progress: ${message}`);
  process.exit(2);
}

/** RESULTS.md as { version, rows: Map(feature → works) }. */
function recorded() {
  const md = existsSync(RESULTS) ? readFileSync(RESULTS, "utf8") : "";
  const rows = [...md.matchAll(/^\| (.+) \| (yes|no) \|$/gm)].map(([, name, works]) => [name, works === "yes"]);
  return { version: /q2 (\d[\w.]*)/.exec(md)?.[1] ?? null, rows: new Map(rows) };
}

/** The released q2 command, from PyPI, kept in quarto/.q2-releases/. */
async function installed(version) {
  if (version === "latest") {
    version = (await (await fetch("https://pypi.org/pypi/quarto2/json")).json()).info.version;
  }
  const dir = resolve(HERE, "../.q2-releases", version);
  const bin = join(dir, "bin/q2");
  if (!existsSync(bin)) execFileSync("python3", ["-m", "pip", "install", "--quiet", "--no-deps", "--target", dir, `quarto2==${version}`], { stdio: "inherit" });
  return { bin, version };
}

function playwright() {
  for (const from of [resolve(HERE, "../../cli/test-webkit/package.json"), import.meta.url]) {
    try {
      return createRequire(from)("playwright");
    } catch { /* try the next */ }
  }
  die("Playwright is not installed (npm ci in cli/test-webkit)");
}

const indent = (lines) => lines.split("\n").map((l) => `    ${l}\n`).join("");
function source({ qmd, yaml, top }) {
  const format = yaml ? `format:\n  revealjs:\n${indent(yaml)}` : "format: revealjs\n";
  return `---\n${top ? `${top}\n` : ""}${format}---\n\n${qmd.startsWith("#") ? "" : "## Slide\n\n"}${qmd}`;
}

async function check(feature, cmd, browser, work) {
  const dir = mkdtempSync(join(work, "deck-"));
  for (const [path, content] of Object.entries({ "deck.qmd": source(feature), ...feature.files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  try {
    await run(cmd, ["render", "deck.qmd"], { cwd: dir, timeout: 90_000 });
  } catch (e) {
    return { works: false, why: `did not render: ${String(e.stderr || e.message).trim().split("\n")[0].slice(0, 160)}` };
  }
  const page = await browser.newPage({ viewport: { width: 1050, height: 700 } });
  try {
    // Nothing is fetched: results must not depend on the network.
    const requests = [];
    await page.route(/^https?:/, (route) => (requests.push(route.request().url()), route.abort()));
    await page.goto(pathToFileURL(join(dir, "deck.html")).href);
    await page.waitForFunction(() => globalThis.Reveal?.isReady(), null, { timeout: 15_000 });
    await page.evaluate(() => Reveal.configure({ backgroundTransition: "none" }));
    await page.waitForTimeout(300);
    const deck = {
      page,
      requests,
      html: readFileSync(join(dir, "deck.html"), "utf8"),
      eval: (fn, arg) => page.evaluate(fn, arg),
      // Text for screen readers only sits in a 1-pixel or clipped box.
      boxes: (text) => page.evaluate((text) => {
        const found = [];
        const walk = document.createTreeWalker(document.querySelector(".slides"), NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          if (walk.currentNode.data.trim() !== text) continue;
          const own = walk.currentNode.parentElement.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(walk.currentNode);
          if (own.width > 1 && own.height > 1) found.push(range.getBoundingClientRect().toJSON());
        }
        return found;
      }, text),
      async pixel(x, y) {
        const png = (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString("base64");
        return page.evaluate(async (src) => {
          const img = Object.assign(new Image(), { src: `data:image/png;base64,${src}` });
          await img.decode();
          const ctx = document.createElement("canvas").getContext("2d");
          ctx.drawImage(img, 0, 0);
          return ctx.getImageData(0, 0, 1, 1).data.slice(0, 3).join(",");
        }, png);
      },
    };
    return { works: Boolean(await feature.test(deck)) };
  } catch (e) {
    return { works: false, why: String(e.message).split("\n")[0].slice(0, 160) };
  } finally {
    await page.close();
  }
}

const before = recorded();
if (wanted === "recorded" && !before.version) die("RESULTS.md records no release");
const { bin, version } = withCmd
  ? { bin: withCmd, version: null }
  : await installed(wanted === "recorded" ? before.version : wanted).catch((e) => die(e.message));

const work = mkdtempSync(join(tmpdir(), "q2-progress-"));
const results = new Map();
const browser = await playwright().chromium.launch().catch((e) => die(e.message));
try {
  const queue = [...features];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let f; (f = queue.shift()); ) results.set(f.name, await check(f, bin, browser, work));
  }));
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}

const works = features.filter((f) => results.get(f.name).works).length;
const lines = [`${withCmd ?? `q2 ${version}`}: ${works} of ${features.length} features work.`, ""];
let changed = 0;
for (const { name } of features) {
  const { works: now, why } = results.get(name);
  const was = before.rows.get(name);
  const note = withCmd ? "" : was === undefined ? "new check" : was === now ? "" : now ? "**now works**" : "**stopped working**";
  if (note) changed++;
  lines.push(`- ${now ? "yes" : "no "}  ${name}${note ? ` — ${note}` : ""}${why ? ` (${why})` : ""}`);
}
if (!withCmd) lines.push("", changed ? `${changed} differ from the record (q2 ${before.version}).` : `Same as the record (q2 ${before.version}).`);
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");

if (withCmd) process.exit(0);
if (record) {
  writeFileSync(RESULTS, `# What works in slides with q2 ${version}

Written by \`node quarto/progress/check.mjs --record\`; don't edit. The checks are in
[features.mjs](features.mjs). All of them pass with Quarto 1.

| Feature | Works |
|---|---|
${features.map(({ name }) => `| ${name} | ${results.get(name).works ? "yes" : "no"} |`).join("\n")}
`);
  console.log(`Recorded in ${RESULTS}`);
}
process.exit(changed && !record ? 1 : 0);
