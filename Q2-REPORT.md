# Could Quarto 2 power Slipway's core?

29 December 2026. Tested with q2 2.0.55 (native, from PyPI) and a WASM build of
q2 `main` at `8f5fa16`, against Slipway `0655185`.

**Status, end of December 2026:** steps 1 and 2 of the plan are done
(`slipway render -e quarto`, increment 51), and Imago is fixed on pandoc. Existing
decks may be adapted in time. `try.quarto.org` is not live yet. Papers in Typst are
wanted eventually, through q2 only. They need pandoc 3.13 as well, so "drop pandoc"
below would then no longer hold.

## Verdict

**Yes, it is now possible, and I recommend doing it in stages: add q2 as a second
engine behind a flag now, and make it the default only once the gaps below are closed.**
Don't replace pandoc in one go.

I built q2's WASM module and ran it outside Quarto's own app. It rendered the three
demo decks and the workshop fixture to self-contained HTML. In Chromium, one of
those decks ran in a null-origin sandboxed iframe, like the PWA preview, with
no network requests and no errors.

The main reason to move is fidelity, not speed. Slipway approximates Quarto, and it
shows: the bundled Imago theme sets its font and heading colour through Quarto
variables, which Slipway ignores. Imago decks therefore render today in fallback
fonts with near-black headings. q2 gives Figtree and navy with no theme changes.

## What changed in q2

- `format: revealjs` is a real pipeline now (work began in June), on reveal.js 6.0.2.
- The full 2.0 release is expected by January 2027, and the README says no breaking
  changes are expected before then.
- It already runs in the browser for Quarto Hub: a WASM module with an in-memory file
  system and a `render_qmd(path)` call that returns HTML. The five calls Slipway
  could use have kept the same signatures since v0.9.0 (July).

## Measurements

| | Slipway today (pandoc) | q2 WASM |
|---|---|---|
| WASM size, raw / gzip | 58.4 MB / 16.0 MB | 48.4 MB / 15.6 MB |
| First render, in Node | 961 ms | 426 ms |
| Later renders, in Node | 194–281 ms | 50–105 ms |

The q2 times exclude the finalise step. In Chromium with that step included, the first
render took 566 ms and later ones 40–90 ms. The download saving is negligible, and q2's
module is growing: its own notes record 26.9 MB in August.

## What we would gain

- Real Quarto theming: SCSS layers and variables, not an approximation.
- Per-slide footnotes, code line highlighting, `date: today`, and footer and logo
  (Slipway doesn't render `footer:` today).
- Callouts and cross-references (seen working in native q2, not tried in WASM).
  `SPEC.md` rules cross-references out, so that needs a decision.
- Errors with line and column, useful in VS Code's Problems panel.
- Source positions on headings (`source-location: full`), which could replace our
  `slide-map.ts` line scanner for cursor sync.

## What breaks or is missing

| Gap in q2 | Effect | Way round |
|---|---|---|
| `title-slide-attributes` ignored | Title background lost | Finalise step (prototyped) |
| No speaker-notes plugin | `S` does nothing | Inject reveal's plugin (loads in the prototype; speaker window not tested) |
| Sections lack pandoc's `slide` class | `.dark` slides are not full-bleed | Finalise step (prototyped) or theme edit |
| Extra wrapper around figures; auto-stretch | Travelogue's `{.right}` and `{.side}` break | Update theme selectors (not done) |
| `. . .` pauses print literally | Visible dots on slides | Use `.fragment`, or preprocess |
| Only a fixed list of reveal options is passed on | `auto-slide`, `preview-links` dropped silently | Our existing `Reveal.configure()` override |
| Deck links its CSS and JS; theme imports Google Fonts; math loads from a CDN | Not offline | Inline assets, strip the import, use MathML (prototyped) |
| No menu, search or chalkboard | Search and zoom lost | Inject the plugins, as for notes |

Slide layout also shifts throughout: text is smaller, slides are left-aligned, and
bullet markers disappear on Imago's dark slides. Every golden would be re-recorded.

**Existing decks may need edits.** q2's Markdown is stricter than pandoc's. These stop
the render: `$5 and $10`, `_quarto.yml` in prose, `{width=70% .right}` (classes must
come first), grid tables and indented code. Reference-style links only warn, but come
out broken. `[...]` loses its brackets, which happens in the workshop deck. File paths
are also resolved strictly, where Slipway falls back to matching by file name.

## What it would depend on

1. **An internal component.** The WASM module is built for Quarto Hub. It is not on
   npm and carries no API promise. q2's release notes describe a signed tarball per
   release; I couldn't download it from this session, so I compiled it. We would pin a
   version and checksum, as with pandoc.
2. **Upstream goodwill.** q2 accepts bug reports but not outside code yet. Gaps get
   fixed on their schedule, or patched in our finalise step.
3. **Four small JS bridge files** (Sass, cache, fetch, rasterise), copied from q2 at the
   same version. Sass is the one that matters, and it uses the Dart Sass we already ship.

## What the work looks like

The surfaces barely change. `core/` still takes a project and returns one HTML file.

- **Replaced:** the pandoc glue, Sass compile, most of `preprocess.ts` and, later,
  `slide-map.ts`.
- **Kept:** `ProjectFS`, sandbox shims, reveal overrides, asset and font inlining, and
  the golden tests.
- **New:** a q2 loader, copying the project into q2's file system, and a finalise step.
  My throwaway prototype of all three is under 100 lines.

Suggested increments, each mergeable alone:

1. Add an engine interface to core, with pandoc as the only engine. Goldens unchanged.
2. Add the q2 engine and its own goldens. Expose it as `slipway render --engine q2`.
3. Fix the three themes so they look right under both engines.
4. Add a compatibility check that lists what a deck needs changed for q2.
5. **Device check on the iPad**: PWA, Blink Code and a-Shell. This is the go/no-go.
6. Offer it as an opt-in in the PWA and VS Code, then switch the default and drop pandoc.

Shipping both engines doubles the WASM download, so step 6 should load only the chosen
one and stay short.

## Not tested

- **iOS Safari, Blink Code and a-Shell.** Safari is the platform of record, so this is
  the biggest unknown. One good sign for a-Shell: q2 renders finish without needing
  timers or real async work, which its `jsc` requires.
- PDF/print output on reveal.js 6, and the VS Code extension host.
- Your real decks. Only the demos and the workshop fixture were tried.

## Alternatives

- **Stay on pandoc.** Safe and working. The cost is hand-copying Quarto behaviour for
  good, while Quarto itself moves to q2's stricter Markdown.
- **Use Quarto Hub instead of Slipway.** Not a ready replacement: see the next section.

## Quarto Hub as a replacement

**Not today.** It overlaps a lot on editing, but falls short on offline use, iPad and
presenting. It is worth using to co-write decks. This comes from reading Hub's code in
q2 `8f5fa16` and its site's source (`quarto-dev/quarto-hub` `e394951`). I haven't run
Hub or signed in.

There are two versions:

- **Hosted Hub** is an experimental, invite-only preview. It needs an approved Google
  account, and its sign-in page says to use test data only.
- **A local editor** needs no account or server and keeps projects in the browser. It is
  built and tested, and planned for `try.quarto.org`. I couldn't confirm it is live.

| | Slipway | Quarto Hub |
|---|---|---|
| `.qmd` editing with preview, file tree, zip import/export | Yes | Yes |
| Custom SCSS themes | Yes | Yes; our themes are untested there |
| Slide preview offline | Yes | Not after a reload in the local editor; hosted Hub's docs conflict |
| iPad | Main target | Local editor's plan claims desktop browsers only |
| Vim keys | Always on | None found |
| Presenting | Present mode with menu, search, zoom and notes | Full-screen preview without those |
| Deck options such as slide size and transitions | Followed | Fixed values in the preview |
| Single-file HTML deck | Yes | No download found; there is a printable tab |
| Live collaboration, comments, history | No | Yes, in hosted Hub |
| Word, PowerPoint and similar import/export | No | Yes |

- **Offline** is the blocker. Hub's own test (`e2e-local-editor/offline.chromium.spec.ts`)
  confirms that after an offline reload of the local editor, editing works but the
  preview does not come back.
- **Sharing:** a hosted Hub project link gives permanent edit access and can't be revoked.

This doesn't change the recommendation above. Hub runs on q2, so a q2 engine in Slipway
should make decks easier to move between the two by zip.

Look again once the local editor is public. If it gains offline preview and iPad
support, much of Slipway's editor would be redundant, leaving mainly the themes, vim
keys and presenting features.

## Decisions for you

1. Go ahead with increments 1 and 2? They are low-risk and reversible.
2. Can existing decks need small edits? If they must render untouched, pandoc has to
   stay available.
3. Separately from q2: should Imago be fixed now on pandoc? It is a small theme edit.

## Appendix: reproducing the test

- Native: `pip install quarto2`, then `q2 render deck.qmd`.
- WASM: in a q2 checkout, `hub-client/scripts/build-wasm.js`. It needs the pinned nightly
  Rust, `wasm-bindgen-cli` 0.2.114 and binaryen. On 15 GB of RAM, set
  `CARGO_BUILD_JOBS=2` or it runs out of memory.
- Bundle the generated JS with esbuild, resolving `/src/wasm-js-bridge/*` to
  `ts-packages/wasm-js-bridge/src/*`.
- Call `init({ module_or_path: bytes })`, `setVfsCallbacks(...)` from `sass.js`,
  `vfs_add_file` / `vfs_add_binary_file` for each file under `/project/`, then
  `render_qmd("/project/deck.qmd", undefined)`. Read generated assets back with
  `vfs_read_file("/.quarto/project-artifacts/...")`.
- Include a `_quarto.yml` with `html-math-method: mathml`, both for offline math and so
  `../assets/` paths resolve.
