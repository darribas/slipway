// What a Quarto slide deck can do, one small deck per feature, judged in a
// browser. Every check here passes with Quarto 1, so a "no" is q2's gap (or a
// bug it has), not a doubtful check. Add one whenever a deck of ours trips
// over something.
//
//   name    the row in RESULTS.md
//   qmd     the deck's body, or the whole file if it starts with ---
//   yaml    extra lines under `format: revealjs:`; `top`: extra top-level lines
//   files   other files next to the deck
//   test    async (deck) => boolean. deck.eval runs a function in the page,
//           deck.boxes(text) finds text a reader can see, deck.pixel(x, y) is
//           a colour on screen, deck.html the file, and deck.requests the web
//           addresses it asked for

const text = (deck) => deck.eval(() => document.querySelector(".slides").innerText);
const has = (selector) => (deck) => deck.eval((s) => !!document.querySelector(s), selector);
const plugin = (name) => (deck) => deck.eval((n) => Object.keys(Reveal.getPlugins()).some((p) => p.toLowerCase().includes(n)), name);
const config = (key, value) => (deck) => deck.eval(([k, v]) => Reveal.getConfig()[k] === v, [key, value]);
const THEME = (rules, defaults = "") => ({ "t.scss": `/*-- scss:defaults --*/\n${defaults}\n/*-- scss:rules --*/\n${rules}\n` });

export const features = [
  // Structure and text
  { name: "Title slide: title, subtitle, author, date", top: "title: Big title\nsubtitle: Small\nauthor: A. Person\ndate: 2026-01-02", qmd: "## x\n",
    test: async (d) => /Big title[\s\S]*Small[\s\S]*A\. Person[\s\S]*2026/.test(await text(d)) },
  { name: "Title slide background (`title-slide-attributes`)", top: 'title: T\ntitle-slide-attributes:\n  data-background-color: "#ff0000"', qmd: "## x\n",
    test: async (d) => (await d.pixel(5, 5)) === "255,0,0" },
  { name: "Section title slides are centred vertically", qmd: "# Section\n\n## x\n",
    test: (d) => d.eval(() => { const r = document.querySelector(".slides h1").getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 / innerHeight - 0.5) < 0.1; }) },
  { name: "Columns", qmd: ':::: {.columns}\n::: {.column width="50%"}\n[L]{#l}\n:::\n::: {.column width="50%"}\n[R]{#r}\n:::\n::::\n',
    test: (d) => d.eval(() => { const [l, r] = ["l", "r"].map((i) => document.getElementById(i).getBoundingClientRect()); return r.left > l.left + 200 && Math.abs(r.top - l.top) < 5; }) },
  { name: "Incremental lists", qmd: "::: {.incremental}\n- one\n- two\n:::\n", test: (d) => d.eval(() => document.querySelectorAll(".slides li.fragment, .slides li .fragment").length === 2) },
  { name: "Pauses (`. . .`)", qmd: "before\n\n. . .\n\nafter\n", test: async (d) => !(await text(d)).includes(". . .") && has(".fragment")(d) },
  { name: "Fragment classes", qmd: "[a]{.fragment .fade-up}\n", test: has(".fragment.fade-up") },
  { name: "Footnotes and asides at the bottom of the slide", qmd: "T[^1]\n\n::: aside\nside\n:::\n\n[^1]: foot\n",
    test: (d) => d.eval(() => { const e = document.querySelector(".slides aside"); return /side/.test(e?.innerText) && /foot/.test(e.innerText) && e.getBoundingClientRect().top > innerHeight / 2; }) },
  { name: "Tabsets", qmd: "::: {.panel-tabset}\n\n### A\n\nfirst\n\n### B\n\nsecond\n\n:::\n",
    test: async (d) => { const before = await text(d); await d.page.click("[role=tab] >> nth=1"); const after = await text(d); return /first/.test(before) && !/second/.test(before) && /second/.test(after) && !/first/.test(after); } },
  { name: "Callouts: icon beside the title, title once", qmd: '::: {.callout-tip title="Mine"}\nBody\n:::\n',
    test: async (d) => {
      const [title, tip] = [await d.boxes("Mine"), await d.boxes("Tip")];
      const icon = await d.eval(() => document.querySelector(".callout-icon").getBoundingClientRect().toJSON());
      return title.length === 1 && !tip.length && title[0].left >= icon.right - 5 && title[0].top < icon.bottom && icon.top < title[0].bottom;
    } },
  { name: "Tables, with captions and cross-references", qmd: "| a | b |\n|---|---|\n| 1 | 2 |\n\n: Cap {#tbl-x}\n\nSee @tbl-x.\n", test: async (d) => /Table.1: Cap/.test(await text(d)) && /See Table.1\./.test(await text(d)) },
  { name: "Absolute positioning", qmd: '::: {.absolute top="300" left="100"}\n[P]{#p}\n:::\n', test: (d) => d.eval(() => document.getElementById("p").getBoundingClientRect().top > 250) },
  { name: "Includes", qmd: "{{< include _part.qmd >}}\n", files: { "_part.qmd": "Included text\n" }, test: async (d) => /Included text/.test(await text(d)) },
  { name: "Citations and bibliography", top: "bibliography: r.bib", qmd: "See [@k].\n", files: { "r.bib": "@book{k, author={Doe, Jane}, title={A Book}, year={2020}, publisher={P}}\n" }, test: async (d) => /See \(Doe,? 2020\)/.test(await text(d)) && /A Book/.test(await text(d)) },

  // Code, maths, diagrams, media
  { name: "Code: highlighting and line steps", qmd: '```{.python code-line-numbers="1|2"}\nx = 1\ny = 2\n```\n', test: (d) => d.eval(() => !!document.querySelector("pre code span span") && document.querySelectorAll("code.fragment, pre.fragment, .sourceCode .fragment").length > 0) },
  { name: "Maths", yaml: "html-math-method: mathml", qmd: "$x^2$\n", test: has("math msup") },
  { name: "Mermaid diagrams", qmd: "```mermaid\nflowchart LR\n  A --> B\n```\n\n```{mermaid}\nflowchart LR\n  A --> B\n```\n", test: async (d) => { await d.page.waitForSelector(".slides svg", { state: "attached", timeout: 4000 }).catch(() => {}); return has(".slides svg")(d); } },
  { name: "Slide backgrounds: colour, image, video", qmd: '## a {background-color="#00ff00"}\n\n## b {background-image="i.png"}\n\n## c {background-video="v.mp4"}\n', test: (d) => d.eval(() => ["color", "image", "video"].every((k) => document.querySelector(`.slides section[data-background-${k}]`))) },
  { name: "Video from image syntax (`![](v.mp4)`)", qmd: "![](v.mp4)\n", test: (d) => d.eval(() => !!document.querySelector(".slides video, .slides iframe, .slides embed")) },
  { name: "Video shortcode", qmd: "{{< video v.mp4 >}}\n", test: has(".slides video") },
  { name: "`kbd` shortcode shows the key once", qmd: "{{< kbd Ctrl-C >}}\n", test: async (d) => (await d.boxes("Ctrl-C")).length === 1 },

  // Themes and extension points
  { name: "Theme variables and rules (SCSS)", yaml: "theme: t.scss", files: THEME(".reveal p { letter-spacing: 3px; }", "$body-bg: #0000ff;"), qmd: "p\n",
    test: async (d) => (await d.pixel(5, 5)) === "0,0,255" && d.eval(() => getComputedStyle(document.querySelector(".slides p")).letterSpacing === "3px") },
  { name: "A theme can fill the page through a slide's class (Imago's `.dark`)", yaml: "theme: t.scss", files: THEME(".reveal .slide.dark, .reveal section.dark { background-color: #0000ff; height: 100%; }"), qmd: "## x {.dark}\n", test: async (d) => (await d.pixel(5, 350)) === "0,0,255" },
  { name: "Lua filters", top: "filters: [f.lua]", files: { "f.lua": 'function Str(e) if e.text == "FOO" then return pandoc.Str("BAR") end end\n' }, qmd: "FOO\n", test: async (d) => /BAR/.test(await text(d)) },
  { name: "Extensions (a shortcode from `_extensions/`)", qmd: "{{< hello >}}\n",
    files: { "_extensions/hello/_extension.yml": 'title: Hello\nauthor: x\nversion: 1.0.0\ncontributes:\n  shortcodes:\n    - hello.lua\n', "_extensions/hello/hello.lua": 'return { ["hello"] = function() return pandoc.Str("HELLO-EXT") end }\n' }, test: async (d) => /HELLO-EXT/.test(await text(d)) },

  // Presenting
  { name: "Footer and slide number", top: 'footer: "Foot"', yaml: "slide-number: true", qmd: "x\n", test: (d) => d.eval(() => /Foot/.test(document.querySelector(".footer")?.innerText) && /\d/.test(document.querySelector(".slide-number")?.innerText)) },
  { name: "Speaker notes view", qmd: "x\n\n::: {.notes}\nsay this\n:::\n", test: plugin("notes") },
  { name: "Slide menu", qmd: "x\n", test: plugin("menu") },
  { name: "Search", qmd: "x\n", test: plugin("search") },
  { name: "Zoom (alt-click)", qmd: "x\n", test: plugin("zoom") },
  { name: "Option `transition`", yaml: "transition: zoom", qmd: "x\n", test: config("transition", "zoom") },
  { name: "Option `loop`", yaml: "loop: true", qmd: "x\n", test: config("loop", true) },
  { name: "Option `auto-slide`", yaml: "auto-slide: 5000", qmd: "x\n", test: config("autoSlide", 5000) },

  // What Slipway does around q2 today, or needs before it can do more
  { name: "One self-contained file (`embed-resources`)", yaml: "embed-resources: true", qmd: "x\n", test: async (d) => !/<(?:link|script)\b[^>]*\s(?:href|src)="(?!data:|#)[^"]*\.(?:css|js)\b/.test(d.html) },
  { name: "The default theme brings its font instead of fetching it", qmd: "x\n", test: async (d) => !d.requests.some((url) => /font/.test(url)) },
];
