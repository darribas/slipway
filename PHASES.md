# Development phases

Running log of what each phase shipped, what it proved, what was caught along the way, and what's deferred. New phases are appended at the bottom.

See [`SPEC.md`](./SPEC.md) for the unchanging project spec.

-----

## Phase 0 — Validation prototype

**Status:** ✓ shipped
**Commits:** `7d27dae`, `d9e1cbc`
**Tree:** [`phase0/`](./phase0/)

### Goal

Prove the core pipeline — Dart Sass + pandoc-wasm + a sandboxed iframe — can render a real Quarto-flavoured `.qmd` deck close enough to native Quarto output that Phases 1–3 are worth building.

### What's on the branch

```
phase0/
  index.html          single-file, build-step-free browser prototype
  smoke.js            Node-side mirror that asserts on rendered HTML
  sample-output.html  pre-rendered Imago deck for offline review
  assets/             slide.qmd, imago.scss, references.bib, attention_paper.png
```

Seeded with the actual Imago `embeddings_workshop` deck so validation is against production-shape content, not a synthetic exemplar.

### Stack picks

- **`pandoc-wasm@1.0.1`** (Pandoc 3.9, official `pandoc/pandoc-wasm` package by John MacFarlane, George Stagg, Johannes Wilm). Loaded via `core.js` from jsDelivr (not the bundler-only `index.browser.js`), with the wasm binary fetched separately so we get a progress hook on the ~56 MB download.
- **`@bjorn3/browser_wasi_shim@0.4.2`** via esm.sh (matches pandoc-wasm's pin).
- **`sass@1.83.0`** (JS-compiled Dart Sass) via esm.sh.
- **Reveal.js 5.x** loaded from the unpkg CDN by pandoc's default standalone template.

Alternatives considered and rejected: `tweag/pandoc-wasm` (superseded by the official package); building from `jgm/pandoc`'s `make pandoc.wasm` (reimplements the WASI glue the package already ships).

### Pipeline (validated end-to-end)

1. Compile `imago.scss` → CSS with Dart Sass.
2. Preprocess `.qmd`: strip `theme:` and `bibliography:` from YAML (re-supplied via pandoc options); rewrite local image refs to data URIs; expand `{{< include >}}` shortcodes (one-pass).
3. Run pandoc with `--from markdown --to revealjs --standalone --citeproc --html-math-method=katex`, theme CSS and bib delivered through the WASI VFS.
4. Inject the resulting HTML into a sandboxed iframe via `srcdoc`.

### Real bugs the smoke test caught

- **`katex: true` is not a valid option** — the pandoc-wasm JSON-options API uses `"html-math-method": "katex"`.
- **`highlight-style: "github"` is not built into pandoc** — it's a Quarto-supplied style. Built-ins are pygments / tango / espresso / zenburn / kate / monochrome / breezedark / haddock. Phase 0 dropped the explicit setting; Phase 1+ should bundle a GitHub theme JSON file.
- **`slide-level` defaults to 1 on decks that mix direct-content `#` slides with `##` subsections**, collapsing every `##` into its parent `#`. Quarto defaults to 2; the prototype now passes `"slide-level": 2` to match.

### Validation outcome

12/12 smoke-test checks pass (10 against the real workshop deck, 2 against a synthetic mini-deck that exercises math + speaker notes):

- reveal.js loaded; compiled theme CSS injected; dark slide class present; columns class present; incremental fragments; `.hlg` highlight class; footnote markers; bibliography rendered in `#refs`; local PNG inlined as data URI; external Wikimedia URL left intact; KaTeX assets injected for `$math$`; `::: notes` → `<aside class="notes">`.

Render time ~2 s after pandoc instantiation. Pandoc cold start ~5–8 s in a desktop browser.

### Known caveats (intentionally deferred)

- `{{< include >}}` shortcode is recognised and stamped out but doesn't actually splice content (no OPFS yet — Phase 1 wires real resolution).
- `--embed-resources` was rejected in favour of selective preprocessor-side data-URI inlining, because WASI pandoc can't fetch remote URLs (so it would otherwise blank out the Wikimedia images).
- The Sass `darken()` / `lighten()` calls in `imago.scss` are deprecated in modern Dart Sass; they still compile (with warnings) and produce correct CSS.

### Visual observations from rendered screenshots

Three things looked off in the first round of screenshots and were fixed in Phase 1:

1. **Imago theme only half-applied** — pandoc loaded `black.css` first, then `theme.css`, so the imago SCSS (designed assuming a `white.css` base) lost the cascade. Phase 1 passes `variables: { theme: "white" }` so imago.scss wins.
2. **Figtree font** doesn't load in the headless test sandbox (no network egress to `fonts.googleapis.com`). Loads fine in a real browser.
3. **YAML `format: revealjs:` block stripping was too aggressive** — Phase 0's regex pass dropped `navigation-mode`, `controls-layout`, `center: false` along with `theme:`. Phase 1 uses a real YAML parser to remove keys surgically.

### Seed assets (provided by user)

- `.qmd`: <https://github.com/Imago-SDRUK/embeddings_workshop/blob/main/slides/imago_embeddings_workshop.qmd>
- `.scss`: <https://github.com/Imago-SDRUK/embeddings_workshop/blob/main/assets/imago.scss>

-----

## Phase 1 — MVP (Vite + CodeMirror + OPFS + zip I/O + Review pane)

**Status:** ✓ shipped
**Commits:** `3858b9e`
**Tree:** [`app/`](./app/)

### Goal

Wrap the Phase 0 pipeline in a real authoring UI: edit `.qmd` in CodeMirror, files live in OPFS, import/export via zip, button-triggered render, single Review pane. Renders existing EMBED2Social-style decks end-to-end.

### What's on the branch

```
app/
  index.html, vite.config.ts, tsconfig.json, package.json
  src/
    main.ts                       wires editor ↔ render ↔ storage
    core/
      pandoc.ts                   loads pandoc.wasm with progress hook
      pandoc-core.js              vendored MIT glue from pandoc-wasm
      render.ts                   sass → preprocess → pandoc → HTML
      preprocess.ts               YAML-aware (uses `yaml` parser, not regex)
      sass.ts, types.ts
    storage/
      opfs.ts                     native OPFS read/write/list
      project.ts                  active deck model + render-input builder
      zip.ts                      import/export via fflate
      seed.ts                     first-run imago workshop template
    ui/
      editor.ts                   CodeMirror 6 + markdown + YAML + keymap
      preview.ts                  sandboxed iframe via srcdoc
      layout.ts                   toolbar + split pane + draggable splitter
      styles.css
    templates/imago-workshop/     bundled seed (qmd/scss/bib/png)
```

### Spec items shipped

- CodeMirror 6 editor with markdown + YAML highlighting (vim bindings deferred to Phase 2).
- OPFS storage; `navigator.storage.persist()` requested on first launch.
- Zip import + export via `fflate`. Import wipes OPFS and writes the entries, with shared-top-level-directory detection so zips of `mydeck/...` and zips of `slide.qmd, assets/...` both look the same on disk.
- Button-triggered render (`Cmd/Ctrl+R`), manual save (`Cmd/Ctrl+S`), 2 s debounced autosave.
- Single Review pane with a draggable splitter; stacks vertically below 700 px width.
- Stale-render indicator (orange dot on Render button after edits).
- "Present" button opens the rendered HTML in a new tab for full-screen presenting.
- First-run seed populates the imago workshop deck so the app boots into something real.

### Architecture decisions worth flagging

- **`pandoc-wasm` access** — the npm package's `exports` field blocks `pandoc-wasm/src/core.js` and `pandoc-wasm/src/pandoc.wasm?url` deep imports. Solved with a small Vite plugin (`vite.config.ts`) that exposes the wasm via `virtual:pandoc-wasm-url`: dev serves it through middleware, build emits a hashed asset. `core.js` is vendored verbatim with attribution (the JS glue is MIT, separate from pandoc.wasm's GPL). The vendoring keeps a download-progress hook the package's own browser entry doesn't expose.
- **YAML preprocessing is now a real parse** (the `yaml` package) instead of regex, so directives like `navigation-mode`, `controls-layout`, `center: false` survive. Fixes the over-aggressive stripping noted in Phase 0.
- **Pass `variables: { theme: "white" }`** so reveal.js loads `white.css` as the base; `imago.scss`'s `.dark`/`.light` overrides now win the cascade instead of fighting `black.css`. Fixes the muted-palette issue noted in Phase 0.
- **OPFS layer uses native FileSystem APIs** (no library). Safari 17+ and Chromium support it.
- **`fflate` chosen over `jszip`** for zip handling: ~10 KB, ESM-native, no worker required.

### Numbers

- Build: 4.0 MB JS (940 KB gzip), 58 MB pandoc.wasm (16 MB gzip), ~3 KB app CSS.
- End-to-end render of the imago workshop deck: ~1.8 s after pandoc is loaded.
- Pandoc cold start (download + instantiate): tens of seconds on first visit; cached thereafter.

### Local development

```
cd app && npm install
npm run dev                  # dev server with HMR
npm run build                # production build to app/dist/
npm run preview              # serve the production build
npm run typecheck            # tsc --noEmit only
```

### Out of scope (deferred to Phase 2+)

- Vim bindings.
- File tree manager (currently just a `<select>` dropdown of `.qmd` files in the project).
- Image insertion flows (paste / picker / drag-drop).
- Three pane modes (Write / Review / Present) — only Review pane in Phase 1.
- In-app presenter view (current slide + next + notes + timer). "Present" today is just "open the rendered HTML in a new tab".
- Service worker + offline, web app manifest, PDF export — all Phase 3.
- Plugin opt-in (Menu / Search / Chalkboard) per-deck via YAML — Phase 3.
- Bundled templates beyond the imago workshop seed (imago-light, imago-dark, journal, workshop scaffold) — Phase 3.

### Post-release fixes

- **iPad Safari hangs on "Seeding project…"** — root cause: `FileSystemFileHandle.createWritable()` (the async OPFS write API we used everywhere) only landed in Safari 18.4 (March 2025). On older Safari it throws, and `main()` had no `.catch`, so the rejection vanished and the status bar froze. Fix: `opfs.ts` now tries `createWritable` first, falls back to `createSyncAccessHandle` (supported on Safari main thread since 17.4, April 2024). `main.ts` got a top-level `.catch` that paints any startup error into the toolbar (or a full-page banner if the toolbar itself never mounted), and warning details from the render path are now exposed as a tooltip on the status text (long-press on iPad, hover on desktop) and logged to `console.warn`.
- **Sync-access-handle write failure on Safari** — first round of the above fix exposed a second Safari-specific issue: `sync.truncate(0)` followed by `sync.write()` on a brand-new file threw the generic `"The operation failed for an unknown reason"`. Reordered to write-then-truncate (write at offset 0, then truncate to exact byte length) which has been more reliable on iPadOS. The toolbar's status text would also truncate the error to "for an un…", so startup errors now render as a full-width dismissable banner that shows the message, a capability probe (UA, `createWritable` / `createSyncAccessHandle` / `persisted` flags), and the stack — with a Copy button so users can paste the diagnostics back. `writeBytes` also wraps thrown errors with the file path and byte count so we know exactly which write failed.
- **Main-thread `createSyncAccessHandle` is unreliable on iOS Safari 26.4 / iOS 18.7** — even when the API is exposed, `sync.write()` throws `"operation failed for an unknown transient reason"` on regular browser tabs, and the OPFS subsystem gets into a stuck state where subsequent file-handle creation also fails. First attempt: keep `createWritable` on the main thread (Chromium / Firefox / Safari 18.4+ fast path) and delegate to a worker for the createSyncAccessHandle fallback, trying multiple write-call shapes. Didn't help — see next entry.
- **Storage backend swapped from OPFS to IndexedDB** — second round of iPhone diagnostics revealed the actual failure was at `getFileHandle({create: true})` itself (the probe's `getHandle` error path), so neither write API ever gets a chance. iOS Safari in regular browser tabs (not Home-Screen-installed PWAs) appears to deny full storage to web apps and OPFS fails opaquely as a consequence (`persisted: false` even after `navigator.storage.persist()`). IDB has none of these constraints — it's been reliable on every browser including Safari for over a decade, supports binary data via `Uint8Array` values, and respects `navigator.storage.persist()`. `storage.ts` replaces `opfs.ts` (and `opfs-worker.ts` is gone); the public API is unchanged (`writeText` / `writeBytes` / `readText` / `readBytes` / `exists` / `remove` / `clearRoot` / `listFiles`) so no other module needed to be touched beyond import paths. Chromium e2e confirms no regression: render still finishes in ~1.5s.

-----

## Phase 2 — Full UX

**Status:** 🚧 mostly shipped — see Outstanding below
**Goal (per `SPEC.md`):** three pane modes (Write / Review / Present), vim bindings, file tree manager, image insertion flows (paste / picker / drag-drop). Plus, beyond the original spec: tabbed and flexibly resizable panes (VS Code / Jupyter Lab style) as the foundation the pane modes sit on top of.

**Shipped:** the Dockview tabbed/dockable layout, vim bindings, the file-tree manager, and all three image-insertion flows. **Outstanding:** the three *named* pane modes (Write / Review / Present) as discrete one-key views — the app ships a free Dockview layout instead — and the in-app presenter view (current slide + next + notes + timer); "Present" opens the rendered deck but without a presenter pane.

### Increment 1: Smoke test in CI

The regression net that gates everything else in Phase 2. Before any new UI work touches the renderer's neighbours (preprocessor, sass, asset inlining), the deck has to keep rendering correctly.

- `vitest` added as a devDep; `app/test/smoke.test.ts` drives `src/core/render.ts` directly against the bundled imago workshop template and asserts on the output. Mirrors the spirit of `phase0/smoke.js` but exercises the *current* code path, not the frozen Phase 0 inline copy.
- 9 assertions: end-to-end render produces ≥50KB of HTML with empty stderr; reveal.js + compiled theme.css present; `.dark` / `.columns` / `.hlg` classes survive; footnotes + bibliography in `#refs` + citeproc entries render; local PNGs inlined as data URIs; external Wikimedia URLs left intact; `::: {.incremental}` becomes reveal.js fragments. Two synthetic-mini-deck probes cover features the workshop doesn't exercise: KaTeX assets injection on `$math$`, `::: notes` → `<aside class="notes">`.
- `PandocInstance` interface moved from `core/pandoc.ts` (which has a Vite-only `virtual:pandoc-wasm-url` import) to `core/types.ts` so the test can import it in a node-only context without dragging the Vite virtual module into the test runner. `pandoc-wasm`'s `convert()` is shape-compatible with `PandocInstance.convert` and is used as the renderer's pandoc dependency in tests.
- New `.github/workflows/ci.yml` runs `npm test` + `npm run build` on every PR to main and on manual dispatch.
- The existing `deploy.yml` got a `npm test` step before `npm run build`, so a regression on a direct push to main also fails the deploy before publishing.

Runs in ~9s locally. CI should finish under a minute including the npm cache restore.

### Increment 2: Dockable pane layout (Dockview)

Foundation for the rest of Phase 2 — three pane modes, file tree, image insertion, presenter view — all sit on top of this. Hand-rolled split grid replaced with `dockview-core` (vanilla TS, ~80 KB gz). The editor and preview are now Dockview panels with tabs, drag-to-dock, drag-to-tab, and free splitting in any direction.

- `dockview-core@6.3.0` added as a dependency.
- `layout.ts` shrank: removed the bespoke split grid + pointer-driven splitter. The pane area is now just a host div that main.ts attaches a `DockviewComponent` to.
- `main.ts` builds the editor and preview into plain `HTMLDivElement` containers, then registers them with Dockview via the `createComponent` factory hook. Each `IContentRenderer` just exposes its pre-built container; Dockview moves it between groups during dock/tab/split operations and CodeMirror's `lineWrapping` handles the size changes.
- Initial layout: editor panel on the left, preview panel on the right (tab title tracks the active `.qmd`). Both panels are drag-rearrangeable; resize is built in. Smoke test still 9/9, browser e2e confirms render still produces 178 KB of HTML in ~1.5 s.
- Bundle cost: ~100 KB of Dockview CSS (9 KB gz) + ~250 KB JS (60 KB gz). Negligible next to the 58 MB pandoc.wasm.

Known cosmetic gap (deferred to a small polish increment): Dockview's theme is currently scoped to the pane host element and applied via `prefers-color-scheme`, but the cascade doesn't always win against Dockview's own default dark styling. Result: in light-mode environments the toolbar is light while the dock chrome stays dark. Functional but visually inconsistent.

### Increment 3: Inline reveal.js for offline-capable rendering

Pandoc 3.9's revealjs-standalone template hardcodes `unpkg.com/reveal.js@^5/...` for the deck's CSS, JS, and plugins. Two problems with that: (1) every render is at the mercy of unpkg's resolution of `^5` at fetch time, so reveal.js can silently change behaviour between visits; (2) the app stops working offline (the spec's plane-friendly goal) because the iframe still needs network to load the slide framework.

- `reveal.js@^5.2.1` added as a devDep (we resolved 5.2.0; matches pandoc 3.9's `^5/plugin/notes/notes.js`-style paths).
- New `core/inline-assets.ts` imports the 8 files pandoc's template references (`reset.css`, `reveal.css`, `theme/white.css`, `theme/black.css`, `reveal.js`, `plugin/notes/notes.js`, `plugin/search/search.js`, `plugin/zoom/zoom.js`) via Vite's `?raw` and exports `inlineRevealAssets(html)` which rewrites every matching `<link href="…">` / `<script src="…">` into an inline `<style>` / `<script>` block, preserving the original URL in a `data-from` attribute for traceability.
- `render.ts` runs the inliner on pandoc's output before returning it.
- Smoke test gets a new assertion: the rendered HTML must contain no external `<link>` / `<script>` references (KaTeX excluded — see deferred items). 10/10 passing.
- Verified end-to-end: the headless Chromium e2e, run inside this sandbox where unpkg is blocked, now shows the deck slide-by-slide with the navigation controls visible. Previously this hit `PAGE ERROR: Reveal is not defined` and rendered as a flat document.
- Bundle cost: ~265 KB of inlined reveal.js source baked into the JS chunk (~60 KB gz). Acceptable next to the 58 MB pandoc.wasm.
- Upgrade path: bump `reveal.js` in `package.json`, redeploy. Once the Service Worker arrives in Phase 3, this is the same "new version available — reload to apply" banner that'll surface pandoc.wasm updates.

### Increment 4: File tree manager

Replaces the toolbar's `<select>` dropdown with a proper file tree in a left-side Dockview panel. Full CRUD on project files: click to open, rename, delete; per-folder "New file" / "New folder"; project-root buttons at the top of the panel.

- New `ui/file-tree.ts` builds a hierarchical view from `listFiles()`'s flat path list and renders an indented tree with hover-revealed action buttons (visible-by-default on touch via `@media (hover: none)`). Folders track expand/collapse state across refreshes; the active file's ancestors auto-expand so it's always visible.
- `storage.ts` gains a `rename(oldPath, newPath)` helper that does a get/put/delete inside one IDB transaction and refuses overwriting an existing key.
- IDB has no real directories — empty folders are modelled with a `.placeholder` stub so the tree can show them; the placeholder (and any other dot-prefixed name like the `.seeded` marker) is filtered from the displayed list.
- File-tree actions wire through `main.ts` callbacks: rename / delete autosave first if affecting the active file and update the editor title; new file opens in the editor if it's a `.qmd`. Zip import now refreshes the tree and opens the first `.qmd` it finds instead of populating a dropdown.
- Toolbar's `<select>` removed (along with its `refreshFileList` helper); navigation is the tree from here on.
- Initial layout: Files panel at 220 px width, Editor and Preview to its right. All three are tab-draggable / dock-rearrangeable like before.

Smoke test: 10/10 still passing (no renderer-touching changes). Build clean; Chromium e2e renders the workshop deck in ~1.5 s.

UX notes worth flagging:

- Rename / new-file / new-folder use `window.prompt()`. Functional, but ugly on iOS. Inline rename via swap-to-input is a Phase 2 polish item.
- Delete uses `window.confirm()`. Same comment.
- No drag-and-drop reorder / move yet — would build on Dockview's DnD primitives but is its own increment.

### User-testing backlog (Phase 2)

Reported during testing, queued for individual increments. Tick off as they ship.

- ✓ **[5a]** Editor unreadable in light mode — see increment 5a below.
- ✓ **[5b]** Editor only opens `.qmd` files — see increment 5b/d below.
- [ ] **[5c]** Zip import appears to drop non-`.qmd` files. User reports only the `.qmd` survives the import. Possibilities: real bug in `importZip` or its filtering, an auto-collapsed folder hiding what's actually there, or a missing tree refresh. Needs investigation with a real Quarto project zip + better post-import diagnostics ("Imported N files across M folders").
- ✓ **[5d]** Renderer wasn't picking up the theme at all (not just the `.css` case). Real root cause was that pandoc emitted a `<link>` referencing the WASI VFS path which the iframe couldn't resolve — see increment 5b/d below.
- ✓ **[5e]** Renderer ignored the YAML's `theme:` declaration and just globbed for the first `.scss`. The seed deck declared `theme: ../assets/imago.scss` but the renderer never read that — it accidentally worked because there was only one `.scss` in the project. Fragile if multiple stylesheets exist or one gets renamed. Fixed by `resolveDeclaredPath` (see increment 5e below).
- ✓ **[7a]** iPad PWA viewport overflow — toolbar scrolled off-screen when editor scrolled to bottom. See increment 7.
- ✓ **[7b]** YAML `format.revealjs.*` options (notably booleans like `controls: false`) silently ignored. See increment 7.
- ✓ **[wish-1]** A subtle UI affordance to toggle vim bindings on/off — shipped in increment 29 as a circled-"V" toggle in the toolbar.
- ✓ **[wish-2]** Offline-readiness indicator in the chrome — a small plane icon that goes green when everything's cached locally. Shipped across Phase 3 increments 19 / 20 / 24.

### Increment 4.1: File-tree actions always visible

User feedback: "how do I rename on touch?" The action icons (✎ rename, × delete, + new-file-in-folder) were hidden by default and only revealed on hover, with a `@media (hover: none)` fallback meant to keep them visible on touch devices. iOS Safari reports `hover: none` inconsistently (especially when an iPad is paired with a keyboard or trackpad), so on the user's iPhone the icons weren't appearing at all and there was no obvious way to discover them.

Fix: drop the hover gate entirely. Actions are now always-visible at 0.45 opacity, brightening to full on row hover / focus. Touch-target size bumped to 28×28 px. ~10 lines of CSS, no logic change. Smoke test still 10/10.

### Increment 5a: Editor readable in light mode

User report: editor was "not just unaesthetic, but unusable" in light mode — couldn't edit the `.qmd` at all. Root cause: CodeMirror's `defaultHighlightStyle` is designed for white backgrounds, but the editor's element had no explicit background, so Dockview's dark panel chrome bled through. Result: dark syntax colours on a dark background, illegible.

Fix:

- `@codemirror/theme-one-dark` added as a dependency — the standard community dark theme for CodeMirror, ~5 KB.
- `editor.ts` now snapshots `prefers-color-scheme` at construction. Dark mode loads `oneDark` (which brings its own background + highlight palette). Light mode keeps `defaultHighlightStyle` on an explicit white background.
- Explicit `EditorView.theme` block sets background, foreground, caret, gutter, active-line, and selection colours for both modes so the editor chrome stays coherent with the rest of the app.
- Live theme switching deferred — snapshot at load is enough for now; a reload picks up an OS appearance flip. Wire to a live `matchMedia` listener if it becomes an annoyance.

Verified by light and dark screenshots: both modes legible, syntax highlighting visible, file tree / toolbar / preview palettes coherent. Smoke test still 10/10.

### Increment 5b/d: Edit any text file + theme actually applies

Two user-testing reports landed in the same area of the codebase, bundled into one increment.

**5d — theme files weren't being picked up at all.** Bigger bug than the report suggested. We compile the project's SCSS to CSS and put it in pandoc's WASI VFS at path `theme.css`, and tell pandoc `css: ["theme.css"]`. Pandoc dutifully emits `<link rel="stylesheet" href="theme.css">` in the output — but the iframe receiving that HTML via `srcdoc` has no way to resolve `theme.css` (the VFS is invisible to it). So every render since Phase 1 has been silently missing its theme; the smoke test was passing on "link tag exists" without checking the CSS ever reached the browser.

Same fix shape as the reveal.js inlining (increment 3): post-process pandoc's output to swap the `<link>` for an inline `<style data-from="theme.css">` block carrying the compiled CSS. New `inlineThemeCss(html, css)` in `core/inline-assets.ts`; `render.ts` calls it right after `inlineRevealAssets`.

Stylesheet picker in `project.ts` now also accepts `.css` natively — prefers `.scss` when both exist (so source edits keep applying), falls back to `.css` for projects that ship pre-compiled themes. New `stylesheetIsPrecompiled` flag on `RenderInputs` tells the renderer whether to run Sass or pass through.

Smoke test gets two new assertions: rendered HTML contains the imago navy colour (`#24226f`) and the Figtree font reference, plus a synthetic deck with a `.css` stylesheet round-trips through unchanged. 12 tests now.

**5b — edit any text file.** The file tree's `onOpen` previously bailed for non-`.qmd` paths. Two changes:

- `project.ts` separates `activeEditor` (whatever's in the editor — `.qmd`, `.scss`, `.bib`, `.yaml`, etc.) from `activeQmd` (what Render targets, last-touched `.qmd`). Autosave and `Cmd+S` write to `activeEditor`; the Render button still targets `activeQmd`, which persists when the user navigates to a non-`.qmd` to tweak the theme.
- New `isTextFile(path)` helper with an extension allowlist (qmd, md, scss, css, bib, csl, yaml, json, txt, svg, html, lua, tex, js, ts). Binary opens are still refused — no point shoving a PNG's bytes into a text editor.
- `main.ts` callbacks reworked: rename / delete / create / fileTree highlight all key off `activeEditor`. Delete-of-active-qmd falls back to the next available `.qmd`; delete-of-non-qmd-editor-file falls back to whichever `.qmd` is currently the active deck.

Old `readQmd` / `saveQmd` helpers in `project.ts` are now thin wrappers superseded by `readFile` / `saveFile`.

Smoke test still 12/12. Browser e2e confirms: clicking the imago `.scss` in the tree opens it in the editor; the toolbar's deck status survives the navigation; hitting Render still renders the last-touched `.qmd`.

### Increment 8: Multi-tab editor + CSS syntax for `.scss` / `.css`

User asked for multiple files open at once, plus syntax highlighting for non-`.qmd` text files. Both ship together — they're adjacent to each other and to the editor refactor either one needs.

**Multi-tab editor.** `main.ts` now manages an `opens: Map<path, OpenEditor>` instead of a singleton editor. Each open file gets its own Dockview panel with its own CodeMirror instance, its own undo history, scroll position, vim state, and autosave timer. Tabs live in the editor group; user can drag-reorder, drag-out-to-split, or close them with the × button. Active-tab change is wired through Dockview's `onDidActivePanelChange`; panel removal through `onDidRemovePanel` (with a best-effort save flush on close so a quick edit-then-close doesn't lose keystrokes). Rename of an open file updates its tab title in place; delete closes the tab; zip import closes every open tab before clearing storage.

A subtle nuance worth flagging: switching tabs to a `.qmd` updates the *active deck* (what Render targets) too. Switching to a `.scss` / `.bib` / `.yaml` does not — so you can pop over to the theme file, tweak it, and hit Render to see the deck you were just looking at, the way Phase 2 / 5b already promised.

**Syntax highlighting.** `@codemirror/lang-css` added. New `languageFor(path)` helper in `editor.ts` picks the right CodeMirror language: markdown for `.qmd` / `.md`, CSS for `.scss` / `.css` / `.sass` (SCSS is a CSS superset; lang-css highlights selectors, properties, values, hex colours, and `@import` rules — the Sass-only `$var` syntax doesn't get a special colour but everything else does), YAML for `.yaml` / `.yml`. `.bib` opens as plain text — no maintained CodeMirror language pack exists. New `language` option on `createEditor` so each open editor picks the right one.

**Regression caught + locked down.** First version of the override-script injector (from increment 7) used `html.replace(/<\/body>/i, …)` to insert before `</body>`. Reveal.js's notes plugin embeds the literal string `"</body>\n</html>"` in its source (used when constructing the speaker-view popup), so the regex matched *inside* the inlined notes plugin source — splitting it in half and breaking the whole bundle, producing JS syntax errors and a preview pane showing literal JS as text. Fixed by switching to `lastIndexOf("</body>")` (the real close tag is always the last `</body>`). New smoke-test assertion locks this down: the override script's offset must come *after* the last inlined reveal.js asset.

Smoke test: 25/25 passing.

### Increment 7: iPad viewport + YAML reveal.js options

Two issues from deployed testing.

**7a — iPad PWA viewport overflow.** When installed to Home Screen, scrolling to the bottom of the editor pushed the toolbar off-screen because `#app { height: 100vh }` is taller than the visible viewport on iOS (vh counts the off-screen URL bar even when there isn't one in PWA mode). Fix:

- `index.html` gets `viewport-fit=cover` on the viewport meta + the `apple-mobile-web-app-capable` / `apple-mobile-web-app-status-bar-style` / `apple-mobile-web-app-title` tags so iOS recognises this as a PWA.
- `styles.css` switches `#app` to `100dvh` (dynamic viewport height — accounts for actual visible area on iOS), with a `100vh` fallback. `html, body` pinned with `position: fixed; inset: 0` so touch scrolls in CodeMirror can't bubble up to the document.
- `overscroll-behavior: contain` on the toolbar, pane area, and CodeMirror's `.cm-scroller` to stop swipe-scroll leak.
- Safe-area-inset padding on `#app` so toolbar / file tree / preview don't sit under the iPad status bar or home indicator.

**7b — YAML reveal.js options weren't applying.** User couldn't disable navigation arrows via `controls: false`. Two root causes:

1. The user's options live under `format.revealjs.*` (nested), but pandoc's revealjs template reads metadata at top level. Some keys (e.g., `controls-layout: 'bottom-right'`) come through anyway because pandoc inherits them down, but plain top-level reads miss the nested form.
2. More fundamentally, pandoc's template uses `$if(controls)$` to decide whether to emit `controls: $controls$,` in the `Reveal.initialize()` call. `$if$` treats YAML boolean `false` as "not set", so `controls: false` is silently dropped and reveal.js falls back to its default (`true`).

Fix: `extractDeclarations` now also returns a `revealjsOptions` map containing every `format.revealjs.*` key (excluding `theme`), with kebab-case converted to camelCase. `render.ts` calls a new `injectRevealConfigOverride(html, opts)` post-pandoc, which inserts a small `<script>` before `</body>` that runs `Reveal.configure(opts)` once Reveal is ready. Reveal.configure applies whatever we hand it unconditionally — `controls: false` actually disables the arrows.

Smoke test gains an end-to-end assertion: rendered HTML must contain the override script with the workshop deck's `center: false`, `navigationMode: "linear"`, `controlsLayout: "bottom-right"`. Frontmatter unit tests updated to cover the new `revealjsOptions` field. 24/24 passing.

### Increment 6: Vim bindings

Per the spec's editor section: vim bindings always-on, via `@replit/codemirror-vim`.

- The package's `vim()` extension is prepended to CodeMirror's extension array so its keymap binds before the standard one. Single-key normal-mode bindings (`hjkl`, `i`, `:`, `/`, …) win; modifier shortcuts (`Cmd+S`, `Cmd+R`) keep working because vim doesn't intercept those.
- Ex commands wired to our existing save handler: `:w`, `:write`, `:up`, `:update`, `:wq`, `:x` all call `opts.onSave`. We have no buffer-close concept, so the `:q`-variants are effectively save aliases — useful for keyboard users who type `:wq` reflexively.
- Status line is built into the extension; it appears at the bottom of the editor only when you type `:` or `/`, so it stays out of the way otherwise.
- Snapshot-at-construction approach for themes / vim — a reload picks up changes; no live runtime toggle needed.

Smoke test: no new assertions (vim is editor-only, doesn't touch the render pipeline). 23/23 still passing. Build + light/dark e2e screenshots show the vim normal-mode block cursor present and the editor chrome unchanged.

### Increment 5e: Honour the YAML's theme: / bibliography: declarations

User caught a fragility: the seed `.qmd` declares `theme: ../assets/imago.scss` but the actual file lives at `assets/imago.scss` (the seed flattened the workshop's `slides/` directory). The renderer was accidentally working because `buildRenderInputs` ignored the YAML declarations entirely and globbed for the first `.scss` it found — fine with one stylesheet, surprising as soon as a project has two.

New modules:

- `core/frontmatter.ts` — `extractDeclarations(qmd)` parses YAML frontmatter and returns `{ theme, bib }`, handling both top-level `theme:` / `bibliography:` and the nested `format: revealjs: theme:` form.
- `core/path-resolve.ts` — `resolveDeclaredPath(declared, allPaths)` tries (a) exact match, (b) match after stripping leading `./` and `../` segments, (c) unambiguous basename match anywhere in the tree. Returns null when ambiguous so the caller can fall back to a glob.

`buildRenderInputs` now extracts the declarations, resolves them, and only falls back to "first `.scss` / `.css` / `.bib`" when nothing's declared *or* the declared path can't be resolved.

Smoke test added 11 new unit-level assertions:

- 4 for `extractDeclarations`: top-level, nested-format, missing frontmatter, malformed YAML.
- 7 for `resolveDeclaredPath`: exact match, single/multiple `../` stripping, `./` stripping, unambiguous basename, ambiguous basename → null, unknown → null, exact match preferred over basename when ambiguous would otherwise apply.

Total now 23/23 passing. The existing imago workshop end-to-end render still hits the same `assets/imago.scss` it always did, but now via the declaration-driven path rather than by accident.

### Increment 10: Default workspace layout

Two commits getting the opening pane arrangement right. The app previously opened as three columns (Files | Editor | Preview). The new default puts the editor full-height on the left and splits the right column between Preview (top) and Files (bottom) — more horizontal room for editing while keeping both the deck preview and the file tree visible.

The first cut docked the Files panel "below preview" while preview was still the only panel, so Dockview placed it below the *entire root* and it spanned the full bottom width. Fix: dock Files lazily — only after the first editor has opened to the left of preview and split the grid into two columns — so "below preview" resolves to just the right column.

Result: Editor (full left) | Preview (top right) / Files (bottom right). Subsequent editors stack as tabs in the editor group wherever the user has dragged it. `main.ts` only; smoke test 25/25.

### Increment 11: Image insertion — paste, drag-drop, file picker

The three image-insertion flows from `SPEC.md`. All save the image to `assets/YYYYMMDD-HHMMSS.ext` and insert `![](assets/...)` at the cursor in the active editor.

- New `core/image-insert.ts`: `timestampFilename()`, `saveImageToAssets()`, `readFileBytes()`.
- `ui/editor.ts`: paste and drop handlers wired through `EditorView.domEventHandlers`; an `onImageFile` callback on `EditorOptions` and an `insertImageMarkdown(path)` method on `EditorHandle`.
- `ui/layout.ts`: an "Insert image…" toolbar button backed by a hidden `<input type="file" accept="image/*">`.
- `main.ts`: `handleImageFile()` wires all three entry points — picker change, editor paste, editor drag-drop — to `saveImageToAssets`, refreshes the file tree, then inserts the markdown at the active tab.

Smoke test 25/25 (editor-only, no renderer change).

### Increment 12: Drag files onto the file tree

Complements increment 11's editor flow: dropping files on the Files panel saves them under their *original* filename (no timestamp rename) — for adding files you'll reference manually by name. Targeting rules:

- Drop on a folder row → that folder.
- Drop on a file row → the file's parent folder.
- Drop on the panel body → `assets/` for images, project root for everything else.

A dashed outline highlights the drop target during the drag. Multiple files can be dropped in one gesture, each saved independently so a per-file error doesn't abort the rest. `file-tree.ts` + `main.ts` + a little CSS. Smoke test 25/25.

### Increment 13: Vim visual-mode highlight + iOS keyboard viewport

Two fixes from testing.

**Selection highlight.** Vim's visual-mode selection was tracked internally but never painted — `cm-selectionBackground` had nothing to attach to. Fix: add CodeMirror's `drawSelection()` to the extension list.

**Keyboard viewport.** When the on-screen keyboard appears (e.g. typing `:` in vim command mode) iOS shrinks the visual viewport; `dvh` alone is unreliable across Safari versions. Added a `visualViewport` resize listener that pins `#app`'s pixel height to `window.visualViewport.height` — a harder guarantee that the toolbar stays on-screen.

Smoke test 25/25.

### Increment 14: App chrome palette aligned with the icon

Cosmetic pass bringing the app's light/dark chrome into line with the icon palette (sky `#B8D6EE` · sand `#F0D5B5` · charcoal `#3a4a52`).

- Light mode: accent navy → charcoal `#3a4a52`; toolbar plain white → sky-blue wash `#daeaf5`; neutral greys → cool blue-tinted variants.
- Dark mode: pure-grey backgrounds → charcoal-blue; accent orange → sky blue `#8fc5df`.
- Editor (CodeMirror): background / gutter / active-line / selection colours updated to match.

`editor.ts` + `styles.css`. Smoke test 25/25.

### Increment 15: slipway-demo seed template replaces imago-workshop

The first-run seed was the real Imago workshop deck — production content tied to a specific project. Replaced with `slipway-demo`, a showcase deck designed to demonstrate every feature the app supports: editor shortcuts and file management, inline formatting and in-slide headings, incremental lists and fragments, two/three-column layouts, syntax-highlighted code and KaTeX math, slide attributes and `{{< include >}}`, citations and the `.bib` workflow.

- `assets/theme.scss` — clean Slipway-palette SCSS (sky/sand/charcoal), a system font stack (works offline, no Google Fonts dependency), blockquote / code / table styling.
- `_snippet.md` — a small include file demonstrating `{{< include >}}`; named `.md` (not `.qmd`) so `listQmds()` doesn't surface it ahead of `slide.qmd` on first launch.
- `seed.ts` simplified — no PNG fetch, all text files inlined via `?raw`.
- `smoke.test.ts`: primary suite retargeted at `slipway-demo`; the imago-workshop deck kept as a secondary suite for PNG-inlining + external-URL assertions.

Smoke test 25/25.

### Increment 16: Insert-image button moved into the Files panel

Small UX correction following increment 11: the "Insert image…" button conceptually belongs with file operations, not document operations. It now sits next to "+ File" / "+ Folder" in the file-tree toolbar, styled to match; the hidden `<input type="file">` is owned by the file tree and `onImageFile` joins `FileTreeCallbacks` so `main.ts` keeps the save/insert logic. Toolbar and `LayoutHandle` shed the now-unused button.

### Increment 17: Presentation UI slide in the demo deck

Content-only addition to `slide.qmd`: a slide documenting the `controls` / `progress` / `slide-number` YAML knobs, noting the hamburger menu plugin isn't built in yet, and listing the always-available reveal.js keyboard shortcuts (`F` / `Esc` / `S` / `?`).

### Increment 18: Slide navigation fix — sandbox storage/history polyfill

Navigation stalled after the last fragment on a slide fired. Root cause: the preview iframe runs `sandbox="allow-scripts allow-popups"` (no `allow-same-origin`), giving it a *null* origin. Accessing `localStorage` / `sessionStorage` or calling `history.replaceState` from a null origin throws `SecurityError`. reveal.js's notes plugin reads `localStorage` on every keydown; the uncaught throw killed the Reveal keyboard handler.

Fix: a small synchronous polyfill (`slipway:sandbox-compat`) injected right after `<body>` opens, before any reveal.js code loads. It detects storage-access failures and swaps in lightweight in-memory `localStorage` / `sessionStorage` fallbacks, and wraps `history.replaceState` / `pushState` in try-catch so null-origin `SecurityError`s are silent. Present mode (blob URL, no sandbox) is unaffected. New smoke assertion: the polyfill must appear before the inlined reveal.js bundle.

### Increment 21: Rendered presentation included in the export zip

`exportZip()` now takes an optional `renderedHtml` string. When the deck has been rendered at least once, the export zip carries a `rendered/index.html` entry alongside the source files — fully self-contained (all assets inlined), opens directly in any browser with no server. The status bar confirms it ("Exported (… + rendered/index.html)"); decks never rendered export source-only as before.

-----

## Phase 3 — Polish & PWA

**Status:** 🚧 in progress
**Goal (per `SPEC.md`):** service worker + offline, web app manifest, PDF export, presenter view, plugin opt-in (Menu / Search / Chalkboard), KaTeX, templates, app icon.

Several Phase 3 deliverables shipped interleaved with Phase 2 work rather than as a separate push, so the increment numbers here are not contiguous — they're a single global sequence across the project. **Shipped:** the service worker + offline precache, the offline-readiness indicator, the SW update prompt, the PWA manifest + app icon, inlined KaTeX, and PDF export. **Outstanding:** the in-app presenter view, per-deck plugin opt-in (Menu / Search / Chalkboard), and bundled templates beyond `slipway-demo`. Increments 25–26 are cross-cutting repo/doc housekeeping that landed during this phase.

### Increment 9: App icon + PWA manifest

Replaces the placeholder data-URI favicon (a generic navy-and-orange "document" mark, the only icon Slipway has ever had) with a designed-for-the-app one, and wires the manifest tags so iOS Add-to-Home-Screen / Android install picks it up properly.

**Design.** Sky-blue background, a shallow sand-toned slipway ramp along the bottom (~18° slope), a charcoal-outlined slide poised on the ramp. Pastel palette `#B8D6EE` / `#F0D5B5` / `#3a4a52`. Two rounds of user review: first picked direction (D — "diagonal split") from four concepts, then picked the sky-and-sand pastel pair from four variants, then picked no-shadow over offset-ghost-shadow / filled-with-drop-shadow alternatives.

**Files.**

- `public/icon.svg` — rounded-corner master (used by browser favicons; the SVG has its own 22%-radius rounding so it looks right in tabs and bookmarks regardless of OS).
- `public/icon-180.png`, `icon-192.png`, `icon-512.png` — square (no corner radius) PNGs for apple-touch-icon and the PWA manifest. iOS rounds the apple-touch-icon automatically; Android applies its adaptive-icon mask; either way our design fits inside the inner ~80% safe zone so no clipping. Generated by `scripts/render-icons.mjs` — a one-shot Playwright-driven renderer that takes a square-bleed variant of the design (kept inline in the script as the single source-of-truth alongside `icon.svg`) and writes PNGs at the three target sizes.
- `public/manifest.webmanifest` — PWA manifest declaring name / short_name / description / display: standalone / start_url / scope, the three icons (192 and 512 with `purpose: "any maskable"`, SVG with `any`), and matching theme/background colours.

**`index.html` updates.** Old data-URI favicon removed. New `<link rel="icon" type="image/svg+xml">`, `<link rel="apple-touch-icon">`, `<link rel="manifest">`. Added `<meta name="theme-color" content="#B8D6EE">` for iOS Safari status-bar tint when the PWA is open — keeps visual continuity with the icon's background.

Total icon + manifest footprint: ~8 KB across five files. Smoke test still 25/25.

### Increment 19: Service worker for full offline support (PWA)

The plane-friendly goal from `SPEC.md`. Uses `vite-plugin-pwa` (Workbox `generateSW` strategy) to precache the entire build output on install — including the ~56 MB `pandoc.wasm` (Workbox's per-file size cap raised to 100 MB so the wasm isn't silently dropped from the precache manifest).

- `vite.config.ts`: `VitePWA` plugin; `manifest: false` keeps the hand-crafted `public/manifest.webmanifest`; `navigateFallback` → `index.html`.
- `main.ts`: `registerSW()` after layout mounts; `onOfflineReady` reports cache completion.
- `vite-env.d.ts`: references `vite-plugin-pwa/client` for the `virtual:pwa-register` types.

First load installs the SW in the background and caches every asset (JS, CSS, WASM, images); subsequent visits — including with no network — serve entirely from cache. Present mode's blob URL is unaffected.

### Increment 20: Offline-readiness indicator in the toolbar

Replaces increment 19's ephemeral "Ready to work offline" status text with a permanent toolbar signal — a plane icon (✈) to the left of the status text. Grey with a red diagonal slash while the SW is installing / still caching; green once all assets (including `pandoc.wasm`) are precached. The `title` attribute carries a one-line explanation. State driven by `registerSW`'s `onOfflineReady` callback.

### Increment 22: Inline KaTeX for offline math

Closes the last hole in the offline story. With `html-math-method=katex`, pandoc emits two `cdn.jsdelivr.net/npm/katex@latest/...` tags — broken offline and floating on `@latest` resolution.

- New `katexInlinePlugin()` in `vite.config.ts` builds a `virtual:katex-inlined` module at build time, exporting `katex.min.js` verbatim and `katex.min.css` with all 20 woff2 fonts replaced by data URIs (so they resolve in the null-origin `srcdoc` iframe); woff/ttf fallback entries stripped since woff2 is universal.
- New `inlineKatexAssets()` in `inline-assets.ts` swaps both CDN tags for inline `<script>` / `<style>` — a third post-pandoc pass in `render.ts`, between reveal.js inlining and theme inlining.

Smoke test: the "no external CDN refs" assertion now covers KaTeX, plus two new assertions check the inlined markers are present and no `url(fonts/KaTeX_*)` strings survive in the rendered HTML.

### Increment 23: Service-worker update notification

Switches `registerType` from `autoUpdate` to `prompt` so a waiting service worker raises `onNeedRefresh` instead of swapping itself silently with no user signal. An amber "↻ Update ready" button appears in the toolbar when an update is waiting; clicking it calls `updateSW(true)` (skipWaiting + reload) and shows "Reloading…" while the reload is in flight. The button is hidden until needed. Independent of the green/grey plane indicator from increment 20 — the two signals (offline ready, update available) are separate.

### Increment 24: Offline indicator fixed on PWA relaunch

`onOfflineReady` only fires the first time the SW installs. On every later page load — including every launch of the installed iPad PWA — the SW already controls the page, the callback never fires, and the plane indicator stayed grey-and-crossed despite the app being fully cached and working offline. Fix: check `navigator.serviceWorker.controller` synchronously at startup; if it's non-null a SW is already in control and the precache is populated, so the indicator goes green immediately. `onOfflineReady` still handles the genuine first-install case.

### Increment 25: Repo cleanup

Housekeeping at a natural stopping point — clearing the deferred list below and catching documentation up to the code.

- **Removed `phase0/`.** The Phase 0 validation prototype was fully superseded by `app/` and the smoke test; it lives on in git history (`7d27dae`, `d9e1cbc`).
- **Relocated the imago-workshop deck** from `app/src/templates/imago-workshop/` to `app/test/fixtures/imago-workshop/`. It stopped being a template when `slipway-demo` became the seed (increment 15) — it is now purely a smoke-test fixture (PNG inlining + external-URL coverage the demo deck doesn't exercise), and `src/templates/` shouldn't imply otherwise. `smoke.test.ts`'s one path constant updated; no app code referenced it (`seed.ts` imports `slipway-demo` explicitly, so the fixture was never bundled into `dist`).
- **Backfilled this log.** Increments 10–24 above were shipped but never written up; reconstructed from commit messages.
- **Refreshed `CLAUDE.md` and the deferred list below** — corrected the layout tree (seed deck is `slipway-demo`; fixture moved) and dropped the now-done items (`phase0/` removal; KaTeX inlining, done in increment 22).

No code or behaviour change beyond the test's fixture path. Smoke test 27/27.

### Increment 26: PHASES.md phase-structure reconciliation

Increment 25 backfilled the increment-by-increment log, but the higher-level structure still lagged: several Phase 3 deliverables (app icon, service worker, offline indicator, KaTeX inlining, SW update prompt) had been logged as increments under the "Phase 2 — Full UX" heading, because that was the only section that existed when they shipped.

This increment splits them out:

- New `## Phase 3 — Polish & PWA` section; increments 9, 19, 20, 22, 23, 24 moved under it. Increment numbers are a single global sequence, so they read non-contiguously within each phase section — that's expected.
- Phase 2's status line changed from a bare "in progress" to "mostly shipped" with an explicit Outstanding note: the three *named* pane modes and the in-app presenter view never shipped (the app has a free Dockview layout instead).
- Phase 3 gets a status line spelling out shipped vs outstanding (PDF export, presenter view, per-deck plugin opt-in and extra templates still to come).
- `[wish-2]` (offline-readiness indicator) ticked off the user-testing backlog — it shipped across increments 19 / 20 / 24.

Documentation-only; no code change.

### Increment 27: iPad keyboard avoidance without reflowing the app

Daily-use friction on the installed iPad PWA: opening the on-screen keyboard — or triggering the vim command line — resized and shoved the whole interface, unlike native apps (e.g. Obsidian).

Root cause was increment 13's own keyboard handling. A `visualViewport` resize listener pinned `#app`'s height to `visualViewport.height`, so the keyboard shrank the entire app: `#app` is a `toolbar / 1fr` grid, so every pane (editor, preview, file tree) reflowed into the smaller box. The listener also ignored `visualViewport.offsetTop`, so when iOS scrolled the visual viewport to lift the caret above the keyboard, `#app` wasn't repositioned and the toolbar rode off the top.

Fix — inset only the focused editor, the way native apps do:

- `main.ts`: the `#app`-resizing listener is gone. `#app` stays `100dvh` (which doesn't shrink for the keyboard), and `html` / `body` are already `position: fixed`, so the toolbar can't scroll away. A small `visualViewport` `resize` + `scroll` listener computes the keyboard overlap (`innerHeight − visualViewport.height − offsetTop`) and writes it to the `--keyboard-inset` CSS variable.
- `styles.css`: `.cm-editor` gets `padding-bottom: var(--keyboard-inset, 0px)` with a 150 ms transition. The focused editor's content — text area and the vim command line, which is a CodeMirror bottom panel inside `.cm-editor` — lifts above the keyboard; the toolbar, preview and file tree don't move. CodeMirror keeps the caret inside the now-shorter scroller itself, so iOS no longer force-scrolls the viewport.

Side effect: the Dockview re-layout jank goes too — `resizeDock` was bound to `window.resize`, which the keyboard doesn't fire, so panels used to go stale-sized mid-reflow. With `#app` no longer resizing there's nothing to re-lay-out.

Editor-only; smoke test unaffected (27/27). Needs verification on a real iPad — keyboard behaviour can't be exercised in the headless sandbox.

### Increment 28: iPad keyboard avoidance — pin #app to the visual viewport

Increment 27 was tested on a real iPad and didn't hold up. The deployment iPad uses a *hardware* keyboard, so the failing case isn't the full on-screen keyboard but the accessory/shortcuts bar iOS shows along the bottom (microphone, language picker). When it appears, iOS shrinks the visual viewport and shifts the layout up by roughly the bar's height — the app keeps its full height but its top, toolbar included, rides off the top of the screen.

Increment 27's fix (inset `.cm-editor` by the keyboard overlap) addressed the wrong thing: it kept the app full-height and only padded the editor, so the whole layout still got shoved up. The wanted behaviour is the opposite — let the app *lose* that height off the bottom and keep the top pinned.

Fix:

- `main.ts`: the `--keyboard-inset` listener is replaced by one that pins `#app` to the visual viewport — `height` tracks `visualViewport.height` (so the lost space comes off the bottom) and a `translate(offsetLeft, offsetTop)` transform re-anchors the top edge to the visible area, undoing the iOS shift. Driven by `visualViewport`'s `resize` + `scroll` events.
- `styles.css`: `#app` becomes `position: fixed` (`top`/`left`/`right: 0`) so the transform has a stable anchor; the `100dvh` height stays as the pre-sync fallback. The increment-27 `.cm-editor` padding rule is reverted.
- `main.ts`: the Dockview re-layout is now driven by a `ResizeObserver` on the pane host instead of the `window` `resize` event — `window` doesn't fire when only `#app`'s inline height changes, so the dock used to go stale-sized whenever the keyboard opened.

Editor/shell-only; smoke test 27/27. Still needs confirming on the iPad.

### Increment 29: Vim on/off toggle + shorter Import/Export labels

Two toolbar tweaks from user testing.

**Vim toggle (closes `wish-1`).** The spec said vim is always-on, but on a phone it's worth switching off. A circled "V" button now sits left of the offline-readiness plane: tinted green when vim is on, muted with a red slash when off — the same visual language as the plane.

- `editor.ts`: the `vim()` extension moves into a CodeMirror `Compartment`, and the editor handle gains `setVim(on)`, which dispatches a `reconfigure` effect — so toggling is live, with no editor rebuild or page reload. A new `EditorOptions.vimEnabled` seeds the initial state.
- `main.ts`: the preference is read from / written to `localStorage` (`slipway:vim`), defaulting on. Toggling updates every open editor tab and the button in one go.
- `layout.ts` / `styles.css`: the `.vim-toggle` button and its on/off styling (a `data-on` attribute drives the colour + slash, mirroring the offline indicator).

**Import / Export labels.** "Import zip…" → "Import" and "Export zip" → "Export"; the ".zip" detail moves to the buttons' `title` tooltips.

Editor/UI-only; smoke test 27/27. The toggle's live behaviour wants a quick check on device.

### Increment 30: Export PDF

A dedicated "Export PDF" button right of Export opens the deck in a new tab with reveal's print layout and triggers Safari's print sheet, where the user picks "Save as PDF" / "Save to Files". Three pieces, matching the investigation in the prior commit:

- **Force `view: "print"` without a URL query.** reveal.js 5.2 paginates a deck for PDF when initialized with `view: "print"` — the `?print-pdf` URL query just sets that option. Our deck runs from a `srcdoc` / blob URL, so `injectPrintView` in `inline-assets.ts` regex-inserts `view: "print",` as the first key inside the deck's `Reveal.initialize({…})` call (a post-pandoc pass like the existing reveal / KaTeX / theme inliners).
- **Inline reveal's print stylesheet.** reveal ships `css/print/pdf.scss` as uncompiled SCSS — there's no `dist/…/pdf.css`. A new `revealPrintCssPlugin` in `vite.config.ts` compiles it once at build (the file is standalone, no `@import` / `@use`) and exposes it via `virtual:reveal-print-css`. `inlinePrintAssets` injects the compiled CSS plus a small auto-print script before the last `</body>` — the script listens for reveal's `pdf-ready` / `ready` events with a 2 s `setTimeout` fallback, then calls `window.print()`.
- **Composer + button.** `core/print.ts` exports `buildPrintVariant(html)` that runs both passes. `layout.ts` adds the `Export PDF` button next to Export (disabled until first render); `main.ts` wires it to open the print variant in a new tab via the same blob-URL mechanism as Present.

Smoke test gains three assertions on `buildPrintVariant`: it injects `view: "print"` (without losing existing options), inlines the print-CSS + auto-print markers, and places both blocks before the last `</body>`. 30 tests now passing.

Tested headlessly only — Safari's print dialog can't be exercised in the sandbox; the actual "Save as PDF" round-trip needs iPad verification.

### Increment 30.1: PDF export — force landscape

Device testing of increment 30 confirmed the suspected iOS Safari quirk: it ignores reveal's runtime `@page { size: WIDTHpx HEIGHTpx }` injection, so slides defaulted to whatever paper the print sheet picked (A4 portrait in practice). The result: each 16:9 slide letterboxed as a small rectangle at the top of a portrait page, overflowing into a second page — a ~22-slide deck rendered as 37 pages.

iOS Safari does honor the `landscape` / `portrait` *keyword*, though. `inlinePrintAssets` now prepends an `@page { size: landscape; margin: 0 }` rule before reveal's print CSS. Landscape A4 (297×210mm) fits a default reveal slide (960×700px) comfortably, so most decks now print one slide per page.

The "blob:…" URL and "Page X of Y" strip across the top of each PDF page is Safari's print-dialog "Show Headers and Footers" option — purely a print-sheet preference, nothing we can suppress from CSS. The PDF button's `title` and the on-click status message both surface that as a one-line tip.

Smoke test gains a new assertion that the `@page { size: landscape … }` rule is present in the print variant. 31 tests now.

### Increment 30.2: PDF export — iPad workaround documented

Increment 30.1's `@page { size: landscape; margin: 0 }` rule turned out to be a no-op on iOS Safari (which ignores `@page` size/orientation entirely), and tapping the print sheet's Landscape button while it was in place produced *worse* output — 74 pages from a 22-slide deck — because reveal's own px-based `@page` rule and ours were getting tangled.

Grepping reveal's bundled source confirmed the URL `?print-pdf` flow and our `view: "print"` config injection land in the same code path: both add the `reveal-print` class and inject the same `@page { size: ${n}px ${r}px; margin: 0 }` rule that iOS Safari then ignores. So neither approach can side-step Safari's quirk. Chrome / Firefox / Brave for iPadOS share the WebKit engine (Apple's App Store rule) so they don't help either.

The user found that **Paper Size = US Letter + Orientation = Landscape** in Safari's print sheet gives an acceptable result — slides fill the page, with a small "blob:…" URL + date strip at the bottom (Safari's "Show Headers and Footers" preference, suppressible there). The PDF button's `title` and the on-click status message now spell out that recipe so the next iPad user doesn't have to discover it.

The fuller fix — bypass reveal's print mode entirely and lay slides out ourselves with viewport-relative CSS, freeing us from the `@page { size }` dance — is deferred to a future increment in case the workaround becomes annoying. UI text only; smoke test still 31/31.

### Increment 31: Tap-to-expand details modal for render warnings

The toolbar's status text shows "(N warnings)" after a render, with the full text in the element's `title` attribute. That's hard to use on iPad — long-press is undiscoverable, the tooltip truncates on small screens, and copying text out of a tooltip isn't really possible.

A render-warnings modal now opens on tap. When the latest render has warnings, the status text picks up `data-has-details="true"`, which styles it as a tappable hint (dotted underline + a "›" chevron + pointer cursor). Tapping pops a centred modal with:

- the warnings in a scrollable `<pre>` block (text-selectable on iPad);
- a **Copy** button that puts the full list on the clipboard (with a manual selection fallback for environments where `navigator.clipboard.writeText` is unavailable);
- × button, click-outside, and Escape all dismiss.

Wiring:

- `layout.ts`: a new `buildDetailsModal()` builds the modal DOM and appends it to `document.body` so it sits above `#app` (which has a transform from the keyboard-avoidance fix) and Dockview's z-indexed chrome. `LayoutHandle` grows `setStatusDetails(details)`; non-empty arrays arm the affordance, empty arrays clear it and hide the modal if it's open.
- `main.ts`: `runRender` calls `setStatusDetails([])` when the render starts and `setStatusDetails(result.warnings)` after it lands, so the chevron tracks the current render's state.

The existing `title`-tooltip path stays (cheap, occasionally useful on desktop hover). Smoke test still 31/31 — no render-pipeline change.

### Increment 32: Quarto round-trip — seed theme.scss carries layer markers

A user exporting a Slipway project and running `quarto render slide.qmd` locally hit a hard error:

```
ERROR: The file assets/theme.scss doesn't contain at least one layer boundary
(/*-- scss:defaults --*/, /*-- scss:rules --*/, /*-- scss:mixins --*/,
 /*-- scss:functions --*/, or /*-- scss:uses --*/)
```

Quarto's reveal.js theme pipeline refuses any SCSS that doesn't declare the layer it should be merged into. Slipway uses Dart Sass to compile the file standalone and never needed these markers, but their absence blocks round-tripping a project between Slipway and a real Quarto install.

Fix: the seeded `theme.scss` now wraps the variable block under `/*-- scss:defaults --*/` and the rules under `/*-- scss:rules --*/`. Dart Sass treats both as plain CSS comments, so Slipway's compiled output is unchanged — the smoke suite's "compiles to expected hex codes" assertion still passes. A header comment in the file explains what the markers are for so a user editing the theme inside Slipway doesn't strip them by accident. New smoke assertion locks both markers in: 32 tests.

This gets the round-trip "renders without erroring" — not visual parity. Quarto's theme system layers user defaults on top of its own `$body-color` / `$presentation-*` cascade, while Slipway compiles the SCSS verbatim, so the same source can produce visually different decks under each tool. Closing that gap would mean overriding Quarto's reveal vars from the defaults layer and seeding the same vars on the Slipway side before compile — a much bigger change, deferred until / unless users ask for it.

Other Quarto-native bits in the demo (`title-slide-attributes`, `format.revealjs.*`, `{{< include _snippet.md >}}`, `bibliography:`, `assets/` paths) were already valid in both tools, so no other source edits were needed for the basic round-trip to work.

### Increment 33: `{{< include >}}` — Quarto warning + latent Slipway no-op

User-tested the increment-32 round-trip in real Quarto and reported one remaining warning:

```
WARNING (/opt/quarto/share/filters/main.lua:21973) Shortcode 'include' not found
```

Two distinct problems shared the same surface:

1. **Quarto side.** Quarto's `include` shortcode runs as a pre-processor and only accepts `.qmd` files. The seeded snippet was `_snippet.md`, so Quarto's pre-processor skipped it, the shortcode survived into the Lua filter pass, and the filter chain warned. Fix: rename `_snippet.md` → `_snippet.qmd` in the demo template + update the reference in `slide.qmd` + update `seed.ts`.

2. **Slipway side, latent since Phase 1.** `preprocess.ts`'s `expandIncludes()` was implemented to look up a basename in a map, but `RenderInputs` had no `includes` field, `buildRenderInputs()` never built such a map, and `render.ts` called `preprocessDeck(qmd, { assetUris })` with no `includes`. Every shortcode in every deck was silently replaced with `<!-- include … not found -->` (an invisible HTML comment), so the demo's "include shortcode" slide had been rendering only its heading + explainer paragraph — not the snippet content — since the demo deck shipped. No smoke test caught it. Fix:

   - `types.ts`: `RenderInputs` gains a required `includes: Map<string, string>` field, matching the `assets` pattern (always present, empty when irrelevant).
   - `project.ts`: `buildRenderInputs()` collects every `.qmd` / `.md` / `.markdown` in the project except the active deck and registers each under both its project-relative path and its basename. Path-key always uniquely resolves; basename-key is first-wins on collisions, matching the existing lookup in `expandIncludes()`.
   - `render.ts`: `preprocessDeck` call now threads `inputs.includes`.
   - Smoke test: a new assertion renders the demo deck and confirms the snippet's distinctive phrase appears in the output (and the "not found" comment doesn't). Plus three test-only sites updated to pass empty maps. 33 tests.

Same caveat as the increment-32 fix: existing users with a pre-rename project in IDB still have `_snippet.md` on disk and `{{< include _snippet.md >}}` in their `slide.qmd`. Slipway's basename lookup still finds the file (so the in-app render now works for them too — the wire-up fix alone unblocks them), but exporting and running `quarto render` would still warn. A one-shot migration to rename old seed artifacts is deferred; for now, affected users can clear the project and re-seed, or hand-rename in the Files panel.

### Increment 34: Bundled Imago + Journal themes with self-hosted fonts

The two real-world themes Slipway exists to author — Imago and Journal — both pulled their typefaces from the network. Imago's `imago.scss` did `@import url('https://fonts.googleapis.com/css2?family=Figtree…')`; the Journal theme referenced `et-book/…` font files by relative path. Neither works in Slipway's preview: the compiled theme is inlined into a **null-origin sandboxed `srcdoc` iframe**, where both CDN `@import` and relative `url()` silently fail to resolve — the same constraint that already forces image and KaTeX-font inlining. So a user couldn't just write `theme: assets/imago.scss` and get going.

Fix bundles both themes, fonts and all, into the seed project and adds a font-inlining render pass:

- **`inlineFontUrls(css, fontUris)`** (`core/inline-assets.ts`): rewrites every `url(…woff2|woff|ttf|otf)` in the compiled theme CSS to a base64 `data:` URI, matched by font-file basename. Mirrors the existing image inlining. `render.ts` now sorts binary assets into images (→ markdown) and fonts (→ theme CSS), and runs this pass before `inlineThemeCss`. `buildRenderInputs()` collects font files into the assets map alongside images.
- **Imago** (`assets/imago.scss`): the canonical Imago theme, byte-for-byte except the Google-Fonts `@import` is replaced with four self-hosted `@font-face` blocks pointing at the bundled Figtree variable woff2 (latin + latin-ext, normal + italic; SIL OFL 1.1, ~62 KB total). `darken()`/`lighten()` and everything else left intact for exact `quarto render` fidelity.
- **Journal** (`assets/journal.scss`): the user's Journal theme, with ET Book (MIT) self-hosted under `fonts/et-book/`. The upstream `@font-face` listed eot/woff/ttf/svg fallbacks per face; trimmed to **woff only** (4 faces, ~177 KB) since woff is universally supported and the others would just bloat the inlined deck.
- **Fonts ship in the bundle.** A new `seedFontsPlugin` (`vite.config.ts`) base64-encodes everything under `src/templates/slipway-demo/assets/fonts/` into a `virtual:seed-fonts` module; `seedIfEmpty()` decodes and writes the woff/woff2 files (plus the OFL/MIT licence texts) into IDB on first run. No network fetch — works offline, first run included.

**Quarto round-trip preserved** (the explicit ask): both `.scss` files keep their `/*-- scss:defaults --*/` / `/*-- scss:rules --*/` layer markers, and the `@font-face` paths are relative to the stylesheet (`fonts/figtree/…`, `fonts/et-book/…`), so an exported project resolves the bundled fonts on disk under `quarto render` offline and renders identically in either tool. Slipway only swaps those same relative paths for data URIs at preview time.

New smoke assertions: Imago self-hosts (no `fonts.googleapis.com`, woff2 inlined as data URIs, no surviving relative `fonts/` URL), Journal inlines ET Book woff and carries no eot/ttf/svg, layer markers present in both, plus `inlineFontUrls` unit tests. 41 tests, `tsc` clean, production build green.

Caveat (same shape as 32/33): seeding only runs on first launch, so existing installs with a `.seeded` marker won't gain `assets/imago.scss` / `assets/journal.scss` / the fonts automatically. They can clear the project and re-seed, or import the files manually. A re-seed / "add bundled theme" affordance is deferred. Note also that this is parity-of-rendering, not Quarto-var parity — same caveat recorded in Increment 32.

### Increment 34.1: Top-up bundled themes for existing installs

Increment 34 only delivered the bundled themes to *new* installs: `seedIfEmpty()` bails the moment the `.seeded` marker exists, so anyone who'd already opened Slipway would never receive `assets/imago.scss` / `assets/journal.scss` / the fonts. This closes that gap with a non-destructive top-up.

- `seed.ts` gains `topUpBundledThemes()`, gated on a new `.bundled-themes` version marker. It writes only the bundled theme files that **don't already exist** (never overwrites a user's edited or same-named file), then stamps the marker. Idempotent — at most one missing-file pass per generation, so a file the user deletes stays deleted across reloads. The bundled file list (imago/journal SCSS + figtree/et-book licences + the `virtual:seed-fonts` binaries) is now shared via `writeMissingBundledFiles()`, used by both `seedIfEmpty()` (fresh installs, which also stamp the marker) and the top-up.
- `main.ts` calls `topUpBundledThemes()` right after `seedIfEmpty()` when the install wasn't freshly seeded, and surfaces an "Added bundled themes (N files)" status when it writes anything.

Net effect: a deployed update reaches every existing install on next load — the themes appear in the Files panel and `theme: assets/imago.scss` / `theme: assets/journal.scss` just work, with the user's own deck untouched. Bump `BUNDLED_VERSION` when shipping a future bundled theme to trigger another top-up pass. 41 tests (unchanged — seed.ts is IDB-backed and outside the node test harness), `tsc` clean, build green.

### Increment 34.2: Seed decks into demos/ + an Imago showcase deck

The seed put `slide.qmd` and `_snippet.qmd` at the project root, which started to clutter the default space once the bundled themes landed. Reorganised the seed so demo decks live under `demos/` and the root stays clean:

- Template decks moved to `src/templates/slipway-demo/demos/` (`slide.qmd`, `_snippet.qmd`), and a new **`imago-showcase.qmd`** added there — a full tour of the Imago theme (palette swatches, text-colour / highlighter / background classes, light vs dark slides, layout helpers, captions, lists/fragments, code, tables, math, citations). Verified end-to-end through `renderDeck` (fonts inlined, `#refs` resolved, `.dark` slide present, no pandoc errors).
- The decks reach shared files via `../assets/…` (e.g. `theme: ../assets/theme.scss`, `bibliography: ../assets/references.bib`, `theme: ../assets/imago.scss`). Slipway's `resolveDeclaredPath` strips the leading `../` against its flat store, and `quarto render` resolves it relative to the deck on disk — so the round-trip still holds with the new nesting.
- `seed.ts` writes `demos/slide.qmd`, `demos/_snippet.qmd`, `demos/imago-showcase.qmd`; assets stay at `assets/`.
- `main.ts` boot-open now prefers the deck whose basename is `slide.qmd` (wherever it lives) instead of the alphabetically-first `.qmd`, so users still land on the getting-started deck rather than `demos/imago-showcase.qmd`.
- Smoke test reads the decks from their new `demos/` paths. 41 tests, `tsc` clean, build green.

Existing-install note: this reorg is seed-only (first run). Installs created earlier keep their root `slide.qmd`; they won't get the `demos/` layout or the showcase deck automatically, and — until an in-tree "move file to another folder" action exists (the file tree can rename within a folder but not move across folders yet) — can't reshuffle it through the UI. The showcase is available to them by import. A move action / demo-deck top-up is deferred. (The move action landed in Increment 34.3.)

### Increment 34.3: Move files (and folders) across the tree

The file tree's rename only swapped a file's last path segment, so there was no way to move a file into another folder — exactly what an existing install needs to reshuffle into `demos/`. Generalised the action into move/rename:

- `file-tree.ts`: the `✎` action (now titled "Move / rename") prompts with the **whole path** pre-filled. Edit the name to rename in place; edit the folder portion to move — e.g. `slide.qmd` → `demos/slide.qmd`. Leading/trailing slashes are trimmed; an empty or unchanged path is a no-op.
- `main.ts`: `onRename` handles both cases. A file (an exact storage entry) goes through a new `moveOne()` that renames in storage and keeps in-memory state in sync — the open editor tab's path/title and the active-editor / active-deck pointers. A folder (no exact entry, just an implicit prefix) re-keys every descendant: it lists `dir/*`, pre-checks the whole subtree for collisions before touching anything, then `moveOne()`s each child so open tabs follow the move too.
- The sub-path math is a pure helper, `rebaseChildPath(oldDir, newDir, child)` in `path-resolve.ts`, with unit tests covering the graft, single-segment moves, non-children, and the sibling-prefix trap (`demos` must not match `demos-old/…`). Storage's existing `rename()` already throws on an occupied target, so individual file moves are collision-safe on top of the folder pre-check.

45 tests, `tsc` clean, build green. Folders are still implicit prefixes (no real directory entries), so moving an empty folder modelled only by a `.placeholder` moves the placeholder; moving onto an existing path is refused rather than merged.

### Increment 34.4: Fix the +Folder button (empty folders were invisible)

Creating a folder appeared to do nothing. The write succeeded — `onCreateFolder` stores `folder/.placeholder` to model an otherwise-empty directory — but `refreshTree()` filtered out every path whose **leaf** starts with `.`, dropping the placeholder *path entirely*. Since folders exist only implicitly (derived from the paths of files inside them), nothing then established `folder/`, so it never rendered. The dot-leaf filter and the empty-folder model were in direct conflict.

Fix moves the hiding into `buildTree`: a dot-prefixed leaf (the `.placeholder`, or root markers like `.seeded` / `.bundled-themes`) is still hidden, but its **ancestor directories are materialised** first, so an empty folder shows up as an expandable (empty) directory. `refreshTree()` now passes the unfiltered list and lets `buildTree` own the hiding. `buildTree` + `TreeNode` are exported so the behaviour is unit-tested directly: empty-folder-from-placeholder, root markers hidden, nested file keeps folder+file nodes, and a folder with both a real file and a placeholder shows only the file. 49 tests, `tsc` clean, build green.

(Verified through the render/test harness and a production build; the live UI click-through wasn't run — this remote environment has no browser/DOM, and the fix is covered by the pure `buildTree` tests that reproduce the bug.)

### Increment 34.5: Imago default text colour on light slides

Default (un-classed) Imago slides rendered with reveal.js's white-theme text colour (`#222`) instead of imago-grey. The theme set `$body-color: $imago-grey`, but that variable only feeds Quarto's reveal template — Slipway compiles the SCSS standalone with Dart Sass, so the assignment emitted no CSS and the colour fell through to the white base; only the explicit `.slide.light` / `.dark` rules set a colour. Added an explicit `.reveal { color: $imago-grey; }` rule (which `.dark` still overrides to white), so default and light slides use imago-grey in both Slipway and Quarto. New smoke assertion checks the compiled `.reveal` colour rule is present. 50 tests.

### Increment 34.6: Imago H1 sized down

Imago set no explicit H1 size, so section/title headings inherited reveal.js's oversized `2.5em`. Added `.reveal h1 { font-size: 1.8em; }` (easy to tweak in-app). New smoke assertion. 51 tests.

### Increment 34.7: Imago headings keep their authored case

reveal.js's white base uppercases every heading via `--r-heading-text-transform: uppercase`; Imago didn't override it, so headings were auto-capitalised. Added a scoped `.reveal h1, … h6 { text-transform: none; }` rule, which wins by source order (the theme is inlined after the base). New smoke assertion. 52 tests.

### Increment 34.8: Reveal newly-added images in the file tree

Adding an image — via **+ Image**, drag-drop, or editor paste/drop — appeared to do nothing. The file *was* written to `assets/` correctly (all three paths funnel through `handleImageFile` → `saveImageToAssets` → `writeBytes`), but the tree only auto-expands folders along the *active* file's path, so a fresh image dropped into a collapsed `assets/` (the active deck lives at the root or under `demos/`) was saved-but-hidden — reading as "nothing gets added to the assets folder."

Fix adds a `reveal(path)` method to the file-tree handle: it expands the path's ancestor folders, re-renders, scrolls the row into view, and briefly flashes it (`.ft-flash` keyframe). `handleImageFile()` and the `onDropFiles` handler call it after `refreshTree()`, so a new file is always surfaced (and the flash makes clear which one). 52 tests, `tsc` clean, build green. (Diagnosed by reading the expand logic against the write path; the live UI wasn't run — no browser/DOM in this environment.)

### Increment 34.9: Self-healing export for bundled-theme fonts (issue #37)

Reported via issue #37: exporting a project that uses the Imago or Journal theme produced a zip that `quarto render` couldn't typeset offline because the `@font-face` files weren't in it. A freshly-seeded install *does* have the woff/woff2 files in IDB (Increment 34 + 34.1 add them to every project), so `exportZip()` was already including them in the normal path — the bug surfaced when fonts weren't in IDB at export time. Two routes lead there: importing a foreign zip via **Import** (which `clearRoot()`s and writes only the imported entries, never the bundled fonts), or the user deleting a font by mistake from the file tree. In either case, `assets/imago.scss` (or `assets/journal.scss`) ends up in the export but the woff/woff2 files it references don't, and `quarto render` falls back to the browser default font.

Fix makes the export self-healing: at zip time, for any bundled-theme SCSS that's present in the project, `exportZip()` adds any of its required font / licence files that aren't already in the zip. The user's own edits to the SCSS are preserved (we only add the *accompanying* assets, never overwrite the SCSS); IDB is untouched (only the export sees the augmentation). A new `src/storage/bundled-themes.ts` catalog centralises the per-theme metadata (SCSS path + asset paths, each with a lazy reader) so both `seed.ts` and `zip.ts` share one source of truth — `writeMissingBundledFiles()` in `seed.ts` now iterates `allBundledFiles()`, so the seed and the export-side self-heal can never drift.

Tests: catalog assertions (Imago lists Figtree fonts + OFL; Journal lists ET Book fonts + licence; the two themes' asset paths don't overlap so a project using one isn't dragged into the other's bundle) plus two integration tests over a fake IndexedDB — a project with `assets/imago.scss` but no fonts exports a zip containing the four Figtree woff2 files and OFL.txt without touching IDB or pulling in ET Book; a project with neither bundled SCSS exports without any bundled fonts at all. `fake-indexeddb` added as a dev dep for the integration coverage. 57 tests, `tsc` clean, build green.

The vitest run currently can't validate the SCSS content of the bundled catalog (Vite's css plugin compiles `.scss?raw` to empty CSS before the raw query plugin sees it — a long-standing Vite quirk), but the production build is verified by a `grep` of `dist/assets/index-*.js` for each SCSS file's signature strings ("Imago Color Palette", "Slipway starter theme", "Tufte's style"). The seed pipeline's behaviour was already production-correct before this increment; the catalog refactor doesn't change which strings end up in the bundle.

-----

## Phase 4 — Shared core + two new surfaces (issue #41)

**Status:** 4.0–4.6 shipped on the branch; 4.7 (iPad acceptance) waits on the merge and on Dani
**Spec:** issue #41 — extract the renderer into a shared `core/` package and ship it through two more surfaces besides the PWA: a VS Code web extension and a `slipway` CLI. All three must render the same deck to the same HTML.

### Increment 4.0a: Golden outputs + generated assets module

First step of the extraction, still entirely inside `app/`.

**Goldens.** New `test/golden.test.ts` renders four fixture decks — the demo `slide.qmd`, the Imago showcase, the `imago-workshop` fixture, and a synthetic Journal-theme probe (math + `controls: false`) — plus the print variant of the demo, and compares each against `test/goldens/goldens.json`. The rendered HTML is ~0.5–1.1 MB per deck, so the goldens are SHA-256 + byte length rather than the documents; on a mismatch the actual HTML is written to `test/goldens/.actual/` (git-ignored) for diffing. `UPDATE_GOLDENS=1 npm test` re-records. Inputs are assembled by `test/helpers/project.ts`, a directory-backed mirror of `buildRenderInputs()` (it goes away in 4.0c when the real one moves to core behind `ProjectFS`). Renders were confirmed deterministic across runs (`date: today` passes through literally; nothing is time-dependent).

**Generated assets.** `scripts/gen-assets.mjs` writes `src/generated/assets.ts` (git-ignored, ~930 kB): reveal.js reset/reveal/white/black CSS, `reveal.js`, the notes/search/zoom plugins, KaTeX JS + CSS with woff2 fonts as data URIs, and reveal's `print/pdf.scss` compiled with Sass. It reproduces what `katexInlinePlugin`, `revealPrintCssPlugin` and the eight `?raw` imports produced, and replaces them — both plugins are deleted from `vite.config.ts`, and `inline-assets.ts` / `print.ts` import the plain module. Wired as `predev` / `prebuild` / `pretest` / `pretypecheck`, and skips the write when the content is unchanged so watchers don't churn. The renderer now has no bundler-specific imports except `virtual:pandoc-wasm-url` in the PWA's loader (which stays per surface).

**What the goldens caught: the tests had been rendering with empty reveal CSS.** The goldens captured before the change did *not* match after it. Cause: under vitest, Vite's CSS plugin wins over the `?raw` query for `.css` files (the same quirk increment 34.9 noted for `.scss?raw`), so `reset.css`, `reveal.css` and `theme/white.css` were imported as **empty strings** in every test run since the assets were first inlined. Production builds were always correct (verified: the pre-change `dist/` bundle contains the real stylesheets). So "byte-identical before and after" was checked in the only way that is meaningful: the before/after HTML of three decks and their print variants were dumped, the three empty `<style>` blocks in the "before" files were filled with the package's CSS files, and the results are byte-identical to the "after" output — i.e. the generated module changes nothing except making the test environment see what production ships. The committed goldens are the post-change (production-equivalent) hashes, and a new smoke assertion checks the three reveal `<style>` blocks have real content.

62 tests (57 + 4 golden + 1 new), `tsc` clean, build green.

### Increment 4.0b: Renderer moves to `core/` (`@slipway/core`)

The renderer is now its own package, a sibling of `app/`, and the PWA consumes it as a dependency.

**Layout.** `core/src/` holds `render`, `sass`, `preprocess`, `inline-assets`, `frontmatter`, `path-resolve`, `print`, `types`, the vendored `pandoc-core.js`, plus two new files: `index.ts` (the public API) and `host.ts`. `scripts/gen-assets.mjs`, the goldens, the `imago-workshop` fixture and the render assertions moved with it (`core/test/render.test.ts`, `core/test/golden.test.ts`). `app/src/core/` is gone: the PWA's fetch-with-progress pandoc loader is now `app/src/pandoc.ts` and `image-insert.ts` (storage-coupled, PWA-only) moved to `app/src/storage/`. The demo deck stays in `app/src/templates/slipway-demo/` (it is the PWA's seed) and core's tests read it from there.

**No root workspace**, per the spec and the existing root `.gitignore` guard (now anchored to the root so package manifests elsewhere are tracked normally). `app` depends on `"@slipway/core": "file:../core"`; npm symlinks it and Vite bundles core's TypeScript source directly (`exports` → `./src/index.ts`). Consequences: a consumer needs `npm ci` in `core/` first (CI and deploy do this), and Vite's dev server needs `server.fs.allow` to include `../core` (verified: dev server serves `/@fs/…/core/src/*` with 200). `sass`, `yaml`, `katex` and `reveal.js` left `app/package.json` — they are core's now, and everything that affects rendered bytes is pinned to an exact version there (sass 1.99.0, yaml 2.9.0, reveal.js 5.2.1, katex 0.16.47, pandoc-wasm 1.0.1 — the versions the app lockfile already resolved to).

**DOM-free by construction.** `core/tsconfig.json` uses `lib: ["ES2022"]` with `types: []` — no DOM lib, no Node types — so a stray `window`/`document`/`fetch`/`node:` reference fails `npm run typecheck`. To get there: `PandocInstance` takes files as `string | Uint8Array` instead of `Blob` (vendored `pandoc-core.js` gained a three-line `Uint8Array` branch in `addFile`, marked `Slipway:`), and `host.ts` provides `now()` (`performance.now()` → `Date.now()` fallback) and `base64Encode()` (host `btoa` when present, pure-JS encoder otherwise — a-Shell's `jsc` may lack `btoa`). A test checks the pure encoder against Node's for every tail length.

**Tests.** Core: 54 (render assertions + 4 goldens + base64), now driving pandoc through core's own `createPandocInstance` with the wasm read from disk, rather than `pandoc-wasm`'s Node entry — i.e. the exact glue every surface uses. Goldens unchanged from 4.0a. App: 10 (bundled-theme catalog, zip self-heal, file tree) including a new one that renders the seed deck through the app's `@slipway/core` dependency and asserts the SHA-256 equals core's `demo-slide` golden — each surface will carry the same check. Production bundle re-verified (`dist/` still carries the seed SCSS signature strings; JS bundle 5.68 MB, same as before).

**CI/deploy.** `ci.yml` has `core` and `app` jobs (both always run, so a core change always re-tests every consumer); `deploy.yml` installs and tests core before the app. `CLAUDE.md` layout and conventions updated.

**Caught:** `npm install` crashes on a fresh resolve with npm 10.9.9 (`Cannot read properties of null (reading 'edgesOut')`, in arborist's peer-set loading for vitest — reproducible with a bare `vitest` dependency in an empty folder). `npm install --legacy-peer-deps` generates the lockfile; plain `npm ci` from it works. Noted in `CLAUDE.md`.

### Increment 4.0c: `buildRenderInputs` + `ProjectFS` in core

The rules for turning "a deck path in a project" into `RenderInputs` (declared-theme / bibliography resolution with `../` tolerance, first-`.scss`-then-`.css` fallback, basename-keyed image + font assets, include candidates) moved from `app/src/storage/project.ts` to `core/src/project.ts`, behind a three-method interface:

```ts
interface ProjectFS {
  listFiles(): Promise<string[]>;   // POSIX paths relative to the project root, sorted
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
}
buildRenderInputs(qmdPath: string, fs: ProjectFS): Promise<RenderInputs>
```

The PWA keeps its one-argument `buildRenderInputs(qmdPath)`, now a three-line wrapper passing an IndexedDB-backed `ProjectFS`. The body moved verbatim; the one thing made explicit in the interface docs is that **list order is part of the contract** (it decides the fallback theme and which of two same-named assets wins), so adapters must return a sorted list like `storage.listFiles()` does.

The test-side mirror of this logic that 4.0a introduced (`test/helpers/project.ts`) is deleted in favour of a directory-backed `ProjectFS` driving the real function — and the goldens are unchanged, which confirms the mirror and the original agreed. Five new unit tests over an in-memory `ProjectFS` cover traversal resolution, the fallback chain, an unresolvable declaration, asset collection, and include keying. Core 59 tests, app 10, build green.

### Increment 4.0d: `prepareRender` / `finalizeRender` split + `slideMap`

**Render split.** `renderDeck` is now literally `prepareRender → pandoc.convert → finalizeRender`:

- `prepareRender(inputs): PandocJob` — Sass compile, font + image data URIs, preprocessing, and the exact pandoc invocation (`options`, `stdin`, `files`), plus a `ctx` with what the second half needs (compiled CSS, the deck's `format.revealjs.*` overrides, pre-pandoc warnings, start time).
- `finalizeRender(job, { stdout, stderr, warnings }): RenderResult` — warning normalisation and the five post-pandoc passes (sandbox compat, reveal assets, KaTeX, theme CSS, `Reveal.configure()` override).

This is what lets pandoc run out of process (the a-Shell route: `job.options` is a valid pandoc defaults file once serialised) and gives tests a seam. One deviation from the issue's sketch of `PandocJob.ctx`: it also carries `css`, because `finalizeRender` inlines the compiled theme and re-reading it out of `files["theme.css"]` would be a hidden coupling. Tests: the job's options/files are locked down for the demo deck; a theme-less, bib-less deck asks pandoc for neither; doing the three steps by hand yields the same HTML as `renderDeck`; warning shapes are normalised. Goldens unchanged.

**`slideMap(qmd, includes?)`** → `{ h, v, startLine, endLine }[]` (0-based, inclusive lines), with `slideAtLine` / `slideAtIndex` lookups, for editor ↔ preview sync in the extension. It is a line scanner mirroring pandoc's revealjs layout at slide-level 2: `title:` in the frontmatter makes slide h=0; a level-1 heading starts a horizontal slide and the level-2 headings and horizontal rules after it stack vertically beneath it; a level-2 heading or rule with no level-1 above is its own horizontal slide; `###`+ stay inside; code fences (with fence-length matching), fenced divs and HTML comments are skipped; setext headings and the "`#` inside a paragraph isn't a heading" rule are honoured. The optional `includes` map (the one `RenderInputs` carries) expands `{{< include >}}` so slides from an included file all map to the shortcode's line; without it the line is plain content. (The issue's signature was `slideMap(qmd)`; the second, optional parameter is the only way to *count* slides that come from includes, which the indices after the include depend on.)

Rather than hand-writing expectations, `test/slide-map.test.ts` renders each deck with real pandoc, reads the `<section>` nesting out of the HTML and requires the same `(h, v)` sequence: all three fixture decks plus 20 synthetic edge cases (rules in and out of h1 groups, rule-then-heading, content before the first heading, content on an h1 slide, no title, fences, divs, comments, setext, empty headings…) agree. Two things this surfaced, both documented in the source: pandoc appends a trailing `#footnotes` slide that no source line maps to (the map simply ends before it), and pandoc promotes a div whose *first block* is a heading into a slide of its own — unusual markup, not modelled.

**End-to-end acceptance for 4.0 (PWA unchanged).** Beyond the vitest goldens, the production build was served with `vite preview` and driven in headless Chromium: the seeded project's `demos/slide.qmd`, rendered by clicking Render in the real PWA (browser Sass build, browser wasm, IndexedDB `ProjectFS`), produces HTML whose SHA-256 equals core's `demo-slide` golden computed under Node — 919 031 bytes, identical — and reveal.js boots inside the sandboxed preview iframe (29 slides, no page errors). The driver is kept as `app/scripts/check-pwa-golden.cjs` (manual; needs a Playwright install). What this does not cover is the iPad itself — that is the 4.7 manual run.

Core 91 tests, app 10, typechecks and build green.

### Increment 4.1: `slipway` CLI (Node)

New package `cli/` — the smallest consumer of core, built first to prove the API before the extension.

```
slipway render <deck.qmd> [-o out.html] [--root <dir>] [--print] [--verbose]
slipway --version | --help
```

- **Same bytes as the PWA.** The CLI calls `buildRenderInputs` (over a `node:fs` `ProjectFS`) → `prepareRender` → `createPandocInstance(wasm).convert` → `finalizeRender`; `--print` adds `buildPrintVariant`. Its tests render the demo deck, the Imago showcase, the `imago-workshop` fixture and the print variant and compare SHA-256 against **core's `goldens.json`** — the same file the PWA check uses.
- **Project root:** `--root`, else the nearest ancestor with `_quarto.yml`, else cwd if the deck is under it, else the deck's folder. Hidden folders and `node_modules` are never walked (a test plants a broken `.scss` in `.git/`, `.quarto/` and `node_modules/` and requires the render to succeed).
- **Output and exit codes:** stdout carries only `Output created: <path>`; warnings go to stderr; `0` rendered, `1` pandoc or Sass error (nothing written), `2` usage error / file not found — all covered by tests.
- **Packaging:** esbuild bundles everything (core's TS, Dart Sass, yaml, the WASI shim) into `dist/slipway.mjs` (7.4 MB) with `pandoc.wasm` copied beside it; `npm pack` gives `slipway-cli-0.1.0.tgz`, **17.6 MB**, with no dependencies, so `npm install -g <url>` touches no registry. Dart Sass's Node build is CommonJS inside and calls `require()`, so the ESM bundle gets a `createRequire` banner. Tests assert the bundle has only `node:` imports and that the tarball contains exactly `dist/slipway.mjs`, `dist/pandoc.wasm`, `README.md`, `package.json`.
- **Verified by hand as well:** packed the tarball, `npm install -g --offline` into a scratch prefix, ran the installed `slipway render imago-showcase.qmd --root ..` — output hash equals the golden. A render takes ~2.4 s wall (wasm instantiate + render) on this machine.

**Two small additions to core, both additive (goldens unchanged):**

- `RenderResult.ok` — false when pandoc produced no document (it reports why on stderr, e.g. `Error reading bibliography file`); and `RenderResult.diagnostics`, the pandoc messages with their verbosity kept (`info` vs `warning`). `warnings: string[]` is untouched, so the PWA's status line behaves as before.
- **Sass messages are captured instead of printed.** Dart Sass's default logger writes straight to stderr/console; the bundled Imago theme alone produced ~80 lines of deprecation notices per CLI render. `compileScss` now takes a logger that records deprecations as `info` and `@warn` as `warning` diagnostics (with the theme line where Sass gives one). The CLI shows warnings always and info notes with `--verbose`. Side effect for the PWA: those notices no longer land in the browser console; its visible warning count is unchanged because Sass messages are only in `diagnostics`.

`ci.yml` gains a `cli` job. Core 96 tests, CLI 18, app 10.

**Deferred to 4.6:** publishing the tarball under `/slipway/cli/` on Pages and attaching it to `cli-v*` releases.

### Increment 4.2: a-Shell spikes — prepared, desk findings in; device run pending

Findings only; no shipped code changed. An agent can't run a-Shell, so this increment (a) settles what can be settled from primary sources and local experiments, and (b) prepares a spike kit for Dani to run on the iPad. **4.3 stays blocked until the device results are back**; 4.4 onwards continues meanwhile.

**Desk finding 1 — a-Shell's `jsc` is a WKWebView, not the JavaScriptCore API.** The issue assumed `jsc` embeds JavaScriptCore (no JIT → no Wasm). a-Shell's source says otherwise: in the main app, `jsc` calls `executeJavascript`, which runs the script with `WKWebView.evaluateJavaScript` in the terminal's own page (`wasm.html`); only the app-extension / background path falls back to a `JSContext` (`ExtraCommands.swift`, `SceneDelegate.swift`). The `jsc.readFile` / `writeFile` / `readFileBase64` / `system` API is a JS object in that page whose methods are synchronous `prompt("jsc\n<op>\n<args>")` calls answered natively. And a-Shell's own `wasm` command runs in the *same page* with `new WebAssembly.Module(bytes)` + `new WebAssembly.Instance(...)`. So WebAssembly should be available to a `jsc` script, compiled synchronously — to be confirmed on the device (spike S3).

Consequences read off the same source: the script is evaluated synchronously and `jsc` returns when that evaluation does (an async path exists but is disabled with `if #available(iOS 15.0, *), false`), so the render must not depend on awaiting real async work; every run shares the page's global scope, so a script must be an IIFE (a second run of top-level `const`s would throw) — and, usefully, a pandoc instance stored on `globalThis` survives between runs until `jsc --reset`.

**Desk finding 2 — the shipped `pandoc.wasm` cannot double as a `pandoc` command.** The issue calls it a reactor with no `_start`. It does export `_start` (exports: `memory, __wasm_call_ctors, _start, convert, query, malloc, hs_init_with_rtsopts`), and upstream's cabal file shows it is `pandoc-cli` built for `wasm32` with `convert`/`query` exported on top. But running `_start` under two WASI runtimes (Node's `node:wasi` and `browser_wasi_shim`) with `--version`, `-t latex` on stdin, a bogus flag, and `input.md -o out.html` gives exit 0 after ~1.5 s with **no output and no files** every time. So `_start` is inert in this build and the conclusion stands by a different route: the "external `pandoc` command" design (S1) would need a separately built WASI command module (GHC wasm backend, a long CI job). That is only worth doing if running pandoc inside `jsc` fails.

**Revised plan for the a-Shell route.** Because of finding 1, the primary candidate is simpler than the issue's design: one bundled script run by `jsc` does everything — `prepareRender`, pandoc via a *synchronous* variant of `pandoc-core` (sync `Module`/`Instance`, no Blob), `finalizeRender`, write the HTML — with no temp job folder, no defaults file and no `jsc.system('pandoc …')`. S1 (command build) is **parked, not prepared**: per the issue, "if Wasm does work, skip S1", and every indication is that it does. If S3/S3b fail on the device, S1 is the next thing to prepare.

**Spike kit** (`cli/spikes/ashell/`, throw-away): `build.mjs` produces three self-contained IIFE scripts and a fixture deck in `slipway-ashell-spike.tar.gz` (2.3 MB, committed so it can be fetched from `raw.githubusercontent.com`):

- `s3-wasm.js` — S3 plus the host half of S2: `typeof WebAssembly`, synchronous compile of a tiny module, 512 MB memory growth, a globals inventory (`TextEncoder`, `btoa`, `performance`, …), `jsc` text and binary round-trips, relative paths, what a missing file returns, `jsc.system` exit codes and blocking, and whether promise / timer callbacks run after the script returns.
- `s2-stages.js` — S2: `prepareRender` (Dart Sass) and `finalizeRender` on the fixture, fed pandoc's canned output for that exact job, SHA-256 compared with core's `demo-slide` golden; plus whether core's promise-based `buildRenderInputs` resolves under `jsc`.
- `s3b-render.js` — the full route: read the 58 MB wasm through `readFileBase64`, decode, compile + instantiate synchronously, render, compare with the golden; a second run checks the cached-instance path.

Each prints PASS/FAIL lines with timings and saves `report-*.txt`. Step-by-step instructions are in a comment on issue #41.

**Local emulation** (`emulate.cjs`): a headless Chromium page with the same `jsc` object, its `prompt()` messages answered from Node with the same semantics as the Swift side. All three scripts pass there: the full render is byte-identical to the golden (first run ~4–5 s including a 2.3 s base64 read of the wasm; cached-instance re-run ~0.5 s). The emulation also caught something worth probing on the device: Chromium truncates a `prompt()` message at ~10 kB, which silently truncated `jsc.writeFile` of the 919 kB deck. WebKit's limit, if any, is unknown, so the scripts now write through a verified path — write, read back, compare, and fall back to appending chunks with `cat` — and report which strategy was needed. This is emulation of the bridge protocol only: it is Chromium, not WebKit, and says nothing about iPadOS memory limits.

**Open questions only the device can answer:** WebAssembly present and synchronous compile of a 58 MB module allowed; memory headroom for a 78 MB base64 string + the module + pandoc's heap inside the web view; compile and render times; whether large `prompt()` payloads survive in both directions; whether the cached instance persists between `jsc` runs.

**Outcome so far:** S2 and S3 pass in emulation; device run pending. Per the issue's decision rule, nothing further is built on the a-Shell route (4.3) until Dani has run the kit and the results are recorded here. *(Update: run on 2026-11-11 — see "4.2 device results" below.)*

### Increment 4.2 — device results (Dani, a-Shell on iPad, 2026-11-11)

Posted on issue #41. Every probe passed.

- **S3 (environment):** `WebAssembly` is there; synchronous `Module` + `Instance` works; memory grows to 512 MiB. The page is `https://localhost:8443/wasm.html` with a Safari user agent, confirming the web-view reading of a-Shell's source. `TextEncoder`, `btoa`/`atob`, `performance`, `fetch`, `Blob`, `Worker` all exist. `jsc` text and binary round-trips, relative paths, `listFiles`/`isFile`/`getFileSize` behave; a missing file's `readFile` returns the error *text* (so callers must check `isFile` first). `jsc.system` returns the exit code as a string (`"0"`, `"2"` for `false`) and blocks. **A 2 MB `writeFile` goes through in one message** — the chunked fallback the emulator needed is not needed on WebKit. Promise and timer callbacks do run after a script returns. (`jsc` shows as "undefined" in the globals list only because it is a lexical `const` in the page, not a property of `globalThis`.)
- **S2 (JS stages):** Dart Sass compiles (19 ms cold, 3 ms warm); the pandoc job matches the build machine's; `finalizeRender` on the canned output is **identical to the golden**; core's promise-based `buildRenderInputs` resolved.
- **S3b (full render):** **identical to the golden**, with the instance cached on the web view reused: `pandoc.convert` 94 ms, whole render **281 ms**.

**Gaps in what came back:** `report-s3b.txt` is overwritten by each run, and the kit asked for two, so only the second (cached) run was captured. The first run evidently worked — the cached instance exists and nothing crashed — but how long reading, decoding and compiling the 58 MB module takes on the device, and how close it comes to the memory ceiling, was not recorded. Device model, iPadOS and a-Shell versions weren't posted either. Also not exercised on the device: a theme that triggers Sass deprecation notices (the fixture used `theme.scss`, which has none).

**Decision, per the issue's rule:** S3b identical → build 4.3 as a single `jsc` script. S1 (a pandoc command build) is dropped.

### Increment 4.3: a-Shell adapter

`slipway render` now runs fully offline in a-Shell on iPad, as one script for `jsc`: `cli/dist/slipway-ashell.js` (4.2 MB) with `pandoc.wasm` beside it.

**Core gained a synchronous path** (additive; goldens unchanged):

- `createPandocInstanceSync(wasm)` (`core/src/pandoc-sync.js`) — the spike's driver promoted: `new WebAssembly.Module` + `Instance`, and a `convert()` that takes strings / `Uint8Array`s and returns directly. Same WASI setup and convert protocol as the vendored async glue.
- `buildRenderInputsSync(qmdPath, fs: ProjectFSSync)` and `renderDeckSync(pandoc, inputs)`. To avoid two copies of the resolution rules, `project.ts` was split into a pure `planRenderInputs` (which files does this deck need?) plus an assemble step; the async and sync functions differ only in how they read.
- A new golden test renders three fixture decks through the fully synchronous path and requires the same hashes as the async one.

**The adapter** (`cli/src/ashell/`): a `ProjectFSSync` over `jsc.listFiles` / `readFile` / `readFileBase64` with the same ignore rule and sort as every other surface; the same project-root rule as the desktop CLI; usage text and argument parsing shared with it (`src/args.ts`, split out of `cli.ts`). Shaped by what the spikes showed:

- **Pandoc stays loaded.** The instance is kept on `globalThis` (keyed by CLI version, wasm path and size), so only the first render in an a-Shell window reads and compiles the module; `jsc --reset` drops it.
- **IIFE bundle**, since every `jsc` run shares the page's global scope.
- **Base64 decoding is hand-rolled** rather than `atob`, to avoid a second 58 MB string while loading the wasm; the loaded bytes are checked against the file size and the wasm magic.
- **Writes are verified** by comparing the file's size with the HTML's byte length (one `writeFile` suffices on the device; the check is there in case that ever stops being true).
- **No exit status.** A `jsc` script cannot set one, so the issue's exit codes don't apply on this surface: errors and warnings are printed, a failed render writes nothing and prints no `Output created:` line. Documented in the README and SPEC.

**Deviation from the issue's 3b design:** no external `pandoc` command, no temp job folder, no defaults file, no `jsc.system` — the 4.2 findings made them unnecessary.

**Tests** (`cli/test/ashell.test.ts`, 8): the *built* script evaluated the way a-Shell evaluates it — in a persistent `node:vm` global scope offering `jsc`, `prompt` and `process.argv`, with a-Shell's return conventions (`listFiles` ending in an empty entry, the argv preamble). Demo deck, Imago showcase (fonts through `readFileBase64`, `--root ..`), the PNG fixture, `-o` and `--print` all match core's goldens; a second run in the same window does not re-read the wasm; `_quarto.yml` root; ignored folders; warnings / `--verbose`; Sass and pandoc errors write nothing; usage errors; a clear message when `pandoc.wasm` is missing. This is a Node stand-in, not WebKit: what it adds over the device spike is coverage of the adapter's own logic, and what the device spike adds is that the host really behaves this way. **The shipped adapter itself has not yet run on the iPad** — that is on the 4.7 list.

**Distribution:** `assemble-site.sh` publishes `slipway-ashell.js` and `pandoc.wasm` under `/slipway/cli/` (the site grows to ~215 MB, three raw copies of the wasm); `cli/index.html` and `cli/README.md` carry the install steps. Neither file is in the npm tarball.

**Install guide:** `cli/README-ashell.md` (install, an optional `slipway` alias in `~/Documents/.profile`, use, update, uninstall) is published as `/slipway/cli/README.md` beside the files, and the install step saves a copy to `~/Documents/bin/slipway-README.md` so it can be read offline. The alias is untested on the device; the guide falls back to the full `jsc …` form if a-Shell doesn't recognise `alias`.

**Cleanup:** the spike kit (`cli/spikes/ashell/`, including its committed 2.3 MB tarball) is removed now that the route is decided; it remains in history at `c7d80b1`.

Core 97 tests, CLI 26, app 10, vscode 42.

### Increment 4.4: VS Code web extension — scaffold, pandoc at activation, preview, render-on-save

New package `vscode/`: a web extension (`"browser": "./dist/extension.js"`, `"main"` pointing at the same bundle for desktop), publisher `darribas`, `engines.vscode ^1.85.0`, activation on `onLanguage:quarto` and `onWebviewPanel:slipway.preview`, contributing the `quarto` language for `.qmd` (no grammar).

- **Build.** esbuild `platform: "browser"`, `format: "cjs"`, `external: ["vscode"]`, plus a plugin that fails the build on any Node built-in import anywhere in the graph. Output: `dist/extension.js` (4.2 MB — core, Dart Sass, reveal.js, KaTeX and fonts inline) and `dist/pandoc.wasm` copied beside it.
- **Pandoc at activation.** `activate()` awaits `workspace.fs.readFile(extensionUri/dist/pandoc.wasm)` + `createPandocInstance` under a "Slipway: loading renderer…" notification, falling back to `fetch` of the same URL if the host doesn't expose the extension folder through `workspace.fs` (still at activation). Nothing is loaded lazily afterwards. The load time is logged to a "Slipway" output channel.
- **Project files.** A `ProjectFS` over `workspace.fs`: root = the workspace folder containing the deck (else the deck's folder); file list via `findFiles` with a fallback to walking `workspace.fs.readDirectory` when the file system has no search provider; the same ignore rule as the CLI (hidden folders, `node_modules`) and the same sort, so all surfaces see the same project. The list is cached and dropped by a `FileSystemWatcher`, but the cache is only trusted on `file:` roots — on virtual file systems (blink-fs) every render re-lists, since watchers may not fire there. Open editors are read from their buffers.
- **Preview.** One `WebviewPanel` per deck (`retainContextWhenHidden`, scripts on, no local resource roots). `webview.html` is the rendered deck plus two injections (`src/webview.ts`): the CSP meta from the issue, first in `<head>`, and a bridge script before the last `</body>` that posts `ready` / `slideChanged {h,v}`, obeys `goto {h,v}`, and restores the slide the previous render was on. A failed render (Sass or pandoc) leaves the last good render on screen.
- **Commands and trigger.** `slipway.previewToSide` (editor title button on `.qmd`), `slipway.preview`, `slipway.render`; `slipway.renderOn` = `save` (default) or `manual`. Saving *any* non-ignored file in a deck's project re-renders that deck (so saving the theme updates the preview); requests arriving mid-render collapse into one follow-up render.

**Tests.**

- `vscode/test/unit.test.ts` — paths and the webview HTML builder (CSP position and content, bridge placement after an inlined `"</body>"` literal, the deck left byte-for-byte intact).
- `vscode/test/extension.test.ts` — the **built bundle** loaded in Node against a fake `vscode` module (`fake-vscode.ts`: real Uris, a workspace over a temp copy of the demo project, documents, panels, commands). Covers: pandoc.wasm read exactly once during `activate()`; every contributed command registered; `previewToSide` opens one panel and the rendered HTML's SHA-256 equals **core's golden** (demo deck and the Imago showcase with its `../assets` theme + fonts); one render per save; theme save re-renders; a burst of four saves → two renders; `manual` mode ignores saves and renders the unsaved buffer on command; a Sass error keeps the last good render; slide position survives a re-render. 21 tests.
- `vscode/scripts/check-webview.cjs` (manual, Playwright) — the preview document in headless Chromium under its CSP with every network request refused: reveal.js boots (29 slides), the start position is restored, `slideChanged` is posted, `goto` moves the deck, KaTeX's `data:` fonts load, the theme applies, no requests are attempted, no page errors. One CSP violation is reported and is expected: reveal's own `white.css` begins with `@import url(./fonts/source-sans-pro/…)`, a relative URL that cannot resolve once the stylesheet is inlined (it fails the same way in the PWA's iframe). The CSP refusing it is the wanted behaviour. Stripping that dead import in core would change the goldens for every surface, so it is left alone and noted under cleanup.
- `vscode/test-web/` — a separate small package running the bundle inside **real VS Code for the Web** with `@vscode/test-web` (headless Chromium, the demo project mounted as a virtual file system): activation loads pandoc; after activation the suite replaces `fetch` / `XMLHttpRequest` / `importScripts` / `WebSocket` in the extension host with functions that throw and record; `previewToSide` opens a panel and renders the golden HTML; the Imago showcase resolves through the virtual FS; saving triggers exactly one render; nothing touched the network. **This suite could not be run in the authoring sandbox** (VS Code's download hosts are blocked by its network policy); it runs in the new `vscode` CI job. See 4.4a for its first CI run.

`ci.yml` gains the `vscode` job (unit + bundle tests, then test-web).

**Not in this increment (4.5):** export commands, cursor sync and its toggle, diagnostics in the Problems panel, the remaining settings (`type` trigger, `debounceMs`, `exportPath`, `projectRoot` is already read), the panel serializer.

### Increment 4.4a: first run in real VS Code for the Web (CI)

The `CI` workflow was dispatched on the branch to run what the sandbox can't. `core`, `app`, `cli` and the extension's unit + bundle tests were green on GitHub's runners. In the `@vscode/test-web` step — real VS Code for the Web, headless Chromium, the extension served over HTTP exactly as Pages will serve it — the extension **activated in 888 ms, of which loading + instantiating the 58 MB `pandoc.wasm` took 646 ms** (localhost, so no real network latency; the iPad number comes in 4.7).

The step then failed for a reason in the test, not the extension: the suite's "cut the network after activation" replaced `fetch` in the extension host, but in `@vscode/test-web` the workspace's virtual file system is itself an extension in that same worker, serving files with `fetch()` from the test server's `/static/mount`. Opening the deck therefore failed. The cut now lets exactly those workspace-mount reads through (and counts them) and refuses and records everything else. Fix shipped with 4.5.

### Increment 4.5: Extension — export, cursor sync, diagnostics, settings, serializer

- **Export.** `slipway.exportHtml` (palette; editor and explorer context menus on `.qmd`) renders the deck fresh and writes the self-contained HTML through `workspace.fs` to `slipway.exportPath` (default `${fileDirname}/${fileBasenameNoExtension}.html`; supports `${fileDirname}`, `${fileBasename}`, `${fileBasenameNoExtension}`, `${fileExtname}`, `${workspaceFolder}`; relative paths are relative to the deck). It works with or without an open preview and doesn't count as a preview render. `slipway.exportPrintHtml` (the issue's v1.x item — it was one call to `buildPrintVariant`) writes `<name>.print.html` beside it. A failed render writes nothing and reports why.
- **Cursor sync.** `onDidChangeTextEditorSelection` → `slideMap` (with the include map from the deck's last render) → `slideAtLine` → `goto {h,v}` to the preview, sent only when the slide changes. `slipway.toggleSync` (preview title bar) flips `slipway.syncCursor`.
- **Diagnostics.** A `slipway` `DiagnosticCollection` on the deck: a failed render (Sass error, pandoc error) is an Error; pandoc and Sass warnings are Warnings; informational notes (loaded bibliography, Sass deprecations) stay in the output channel. Neither pandoc nor the pipeline reports source lines, so everything sits on line 1. A clean render clears them.
- **Settings.** `slipway.renderOn` gains `"type"` (debounced by `slipway.debounceMs`, default 1000, floor 200); `slipway.syncCursor`, `slipway.exportPath`, `slipway.projectRoot` (relative to the workspace folder, absolute, or a full URI; ignored if it doesn't contain the deck).
- **Serializer.** The bridge keeps `{deck, h, v}` in the webview's persisted state; a `WebviewPanelSerializer` re-adopts the panel after a window reload, re-renders, and returns to the slide. A panel with no usable state is closed rather than left blank. (After a reload the extension activates again and re-reads `pandoc.wasm`, which is why this only helps online, as the issue says.)

**Tests** (fake-`vscode` bundle suite, now 38 with the unit tests): the exported file's hash equals core's golden and contains no external script, stylesheet or CSS `url(http…)`; `exportPath` and the explorer-menu Uri argument; print export; failed export writes nothing; cursor moves produce exactly one `goto` per slide change with the indices pandoc would assign, and none when sync is off or the deck has no preview; an error diagnostic appears and clears; a missing citation is a Warning while "Loaded references.bib" is not shown; `type` mode renders once per burst and saving doesn't double it; the serializer restores deck and position. The test-web suite also exports through the virtual file system and checks the same properties.

### Increment 4.5a: only re-render decks a saved file actually affects

Second CI run in real VS Code for the Web: activation 675 ms (pandoc 496 ms); `previewToSide` rendered HTML **identical to the golden through the virtual file system**; the Imago showcase resolved its `../assets` theme, fonts and bibliography the same way. Then the suite's "saving triggers exactly one render" failed with two — and that was the extension, not the test: with two previews open in one folder, saving `slide.qmd` also re-rendered the showcase, because 4.4 treated every file in the project as a dependency of every open deck (another `.qmd` *might* be an include).

New rule (`affectsDeck` in `src/paths.ts`): the deck itself, and themes / bibliographies / images / fonts anywhere in the project, always trigger a re-render (those are resolved forgivingly project-wide, so any may matter); another markdown file only does if the deck's source includes it with `{{< include >}}` (matched by path or basename, like the renderer does); ignored folders and exported `.html` never do. Unit-tested, plus a bundle test with two previews open: saving one deck renders only it, and saving `_snippet.qmd` renders only the deck that includes it. The test-web assertion now checks which deck rendered, not just how many. vscode: 42 tests.

### Increment 4.6: Pages layout, release jobs, READMEs

**One Pages site, three surfaces.** `deploy.yml` now builds and tests `core`, `app`, `cli` and `vscode`, then `.github/scripts/assemble-site.sh` assembles:

```
_site/
  …            app/dist — the PWA at the root; its URLs are unchanged
  vscode/      package.json, dist/extension.js, dist/pandoc.wasm, README.md, LICENSE, icon.png
  cli/         slipway-cli-<version>.tgz, index.html (install command + link)
```

The script refuses to run if a package isn't built or if `app/dist` ever grows a `vscode/` or `cli/` folder of its own, and checks the tarball name against `cli/package.json`. Assembled locally: 153 MB. The PWA's service worker got `navigateFallbackDenylist` for `/vscode/` and `/cli/` so a browser with the PWA installed doesn't answer a visit to those paths with the app shell (verified in the built `sw.js`). `/slipway/vscode/` and `/slipway/cli/` are permanent addresses; a test channel would go under `/vscode/next/`.

**Releases.** New `release.yml`: pushing a tag `vscode-v<version>` builds, tests and packages `slipway-<version>.vsix` (`vsce package --no-dependencies` — everything is bundled; the only dependencies are dev ones, including the `file:` link to core); `cli-v<version>` does the same for `slipway-cli-<version>.tgz`. The tag must match that package's `package.json` version or the job fails. Each package keeps its own version. Packaging was tried locally: the `.vsix` is 16.7 MB with exactly `package.json`, `dist/extension.js`, `dist/pandoc.wasm`, `README.md`, `LICENSE`, `icon.png` (`vscode/.vscodeignore`).

**Docs.** `vscode/README.md` (install from the URL in VS Code for the Web / Blink Code, `.vsix` on desktop, what "offline" means, commands, settings); `cli/README.md` gained update and release notes; `SPEC.md` has a new **Surfaces** section; the Deployment section of this file describes the new pipeline and the bandwidth picture.

**CI, all green on the branch** (run 42998723647, dispatched manually): `core`, `app`, `cli`, `vscode`, and the `@vscode/test-web` suite in real VS Code for the Web — activation 973 ms (pandoc.wasm 715 ms, served from localhost), `previewToSide` output identical to the golden, the Imago showcase resolved through the virtual file system, exactly one render on save, `exportHtml` wrote a self-contained 999 560-byte file, and nothing in the extension host touched the network after activation (17 workspace-file reads went through the harness's own mount, which is exempt).

**Not verified here, and why:**

- The deploy and release workflows only run on `main` / on tags, so they have not executed. The assembly script they call was run locally; `release.yml`'s packaging commands were run locally; the workflow YAML itself is unexercised until the first merge and the first tag.
- **CORS check (`curl -I` on the extension URL)** — the issue asks for it once. It can only be done after the first deploy to Pages, and this sandbox's network policy blocks `darribas.github.io` anyway. GitHub Pages sends `access-control-allow-origin: *` on every response, which is what VS Code for the Web needs; to confirm after merging: `curl -sI https://darribas.github.io/slipway/vscode/package.json | grep -i access-control`. It is on the 4.7 checklist.

### Increment 4.6a: the first deploy after #41 failed — `assemble-site.sh` with a relative output dir

Found by Dani in a-Shell: `jsc ~/Documents/bin/slipway-ashell.js --version` gave `SyntaxError: Unexpected token '<'`. Nothing was wrong with the script: `/slipway/cli/` had never been published, so `curl -L -O` saved GitHub's 404 page under the script's name.

The merge's Deploy run (#40) failed at "Assemble the site". `deploy.yml` calls `assemble-site.sh _site` (relative), and the script runs `npm pack --pack-destination "$OUT/cli"` from inside `cli/`, so npm looked for `cli/_site/cli/`. Run locally in 4.6 it had used the absolute default and passed. Pages kept serving the previous deploy (#39), which has no `/cli/` or `/vscode/`.

- `assemble-site.sh` makes `$OUT` absolute (relative to the caller's cwd) before anything `cd`s.
- `ci.yml` gains a `site` job that builds app/CLI/extension and runs the script exactly as `deploy.yml` does, then checks every permanent path exists, so this fails the PR rather than the deploy.

After merging: re-download the three files from the a-Shell README (curl -L saves an error page silently; `head -c 40 ~/Documents/bin/slipway-ashell.js` should show `"use strict"`).

### Increment 4.3b: a-Shell prints the script's result, not its console

The first real run (Dani, after 4.6a published the files) printed only `jsc: Error in file ./bin/slipway-ashell.js : JavaScript execution returned a result of an unsupported type`. No version line came out.

a-Shell's `executeJavascript` (`SceneDelegate.swift`) prints the completion value of `evaluateJavaScript`, and only if that value is a string or a number. Our bundle ended in an IIFE whose value is `undefined`, which WKWebView reports as an unsupported result type. Everything the adapter wrote with `console.log` / `console.error` was lost. The 4.2 spikes behaved the same way, but they also saved report files, and their results came from those, so this went unnoticed. The `node:vm` stand-in in `ashell.test.ts` captured `console` and ignored the completion value, so it tested the wrong channel.

- `main.ts` collects every line it prints. An esbuild `footer` makes the bundle's last statement evaluate to that text and removes the temporary global it passed through.
- `ashell.test.ts` now requires every run's completion value to be a string, as a-Shell does, and checks the printed text for `--version`, a usage error and a render.
- README: output appears when a run ends. The first render (loading pandoc) is silent until it finishes.

### Increment 4.3c: each line printed once

With 4.3b on the device, `--version` worked but printed the version twice. The 4.3b reading was wrong on one point: a-Shell's page does show `console` output, at least for `console.log`. The second copy came from the completion value. (Why the first run showed no console line is not known. It may be lost when evaluation ends in an error.) The adapter now prints only through the completion value, the channel `executeJavascript` documents, and never calls `console`. The `node:vm` harness fails any run that touches `console`, so a duplicate can't come back unnoticed, and its assertions now read the printed text instead of a separate stdout and stderr.

### Increment 4.7: Manual iPad acceptance — pending (Dani)

Not run yet; it needs things an agent can't do and that don't exist until this branch is merged.

- **Extension in Blink Code** — needs the extension live at `https://darribas.github.io/slipway/vscode/`, i.e. after the first deploy from `main`. The checklist is posted on issue #41: install from the URL and survive a Blink relaunch; preview the Imago showcase with theme, fonts, math and images; cursor sync; exported HTML opens from Files in Safari with Wi-Fi off; the 10-minute airplane test; plus the activation time on the iPad and the `curl -I` CORS check.
- **a-Shell** — the 4.2 spike kit was run and passed (see "4.2 — device results"); what remains is running the shipped adapter (4.3) itself: install from `/slipway/cli/`, render a deck that uses the Imago theme (Sass deprecation path, fonts), note the time of the first render in a fresh window, and repeat with Wi-Fi off.
- **PWA on iPad** — unchanged output is proven by the goldens and by the headless-browser check of the built PWA (4.0d), but "still works offline on iPad as before" is a device check; it is on the same checklist.

Results to be recorded here when they come back.

-----

### Increment 35: Bundled Travelogue theme

A third bundled theme, `assets/travelogue.scss`, next to Imago and Journal: sepia paper, near-black ink, a seal-red accent, typed-notes feel (after the And Other Stories cover of *Taiwan Travelogue*). Headings in Fraunces at display size; body in Courier Prime (`$body-style: "typed"`, default) or Fraunces' own text cut (`"print"`) — Newsreader was tried for "print" and dropped to keep the deck to one serif. A slide can switch alone with `## Title {.print}` / `{.typed}`.

- **Page**: asymmetric, like a printed page — content in a left text column (`$text-measure`, 75%) under a top margin (`$page-top`), wide right margin. `# Section` dividers set low on the page.
- **Images**: greyscaled and multiplied onto the paper, hairline edge, typed plate captions. `:::: {.columns}` for text-left/image-right; `{.right}` places a lone image in the margin (absolutely positioned beside the text, which narrows to `$text-measure-beside-image`); `{.wide}` spans the page; `{.colour}` / `{.full}` opt out of the treatment. Uses `:has()` (Safari 15.4+).
- **Marking**: `[x]{.mark}` highlighter (aliased `.hlg`, so Imago decks keep theirs), `[x]{.ul}` red-pencil underline (pandoc emits `<u>`), `[x]{.red}`; `::: {.passage}` running text; `::: {.note}`.
- **Fonts** self-hosted under `assets/fonts/{fraunces,courier-prime}/` (latin woff2 from Fontsource, OFL.txt each); no network `@import`.

Registered in `BUNDLED_THEMES` (`TRAVELOGUE`), so seed, top-up and export self-heal cover it. New `BUNDLED_DEMOS` list in `seed.ts` ships `demos/travelogue-showcase.qmd` and its plate (`assets/travelogue-plate.svg` — SVG so it is a `?raw` text import and inlines as a data URI) to new *and* existing installs; kept out of the theme catalog so export self-heal never adds a demo deck. `BUNDLED_VERSION` → 2.

Caught while rendering through the CLI: Slipway layers a theme over plain reveal.js, so Quarto's `$presentation-*` / `$font-family-sans-serif` variables alone left Source Sans, uppercase headings and the default title block. The theme sets base type, headings and `#title-slide` explicitly in `scss:rules`, which also holds under `quarto render`. Also: a `#`+`##` vertical stack is a wrapping `<section>`, so per-slide padding must skip `.stack` or it applies twice.

Found, not fixed here (#49): images in a subfolder of `assets/` aren't inlined (the renderer keys assets by basename, the markdown rewrite matches the path after `assets/`), so they stay relative links — why the showcase plate sits directly in `assets/`. `footer:` isn't rendered by Slipway. Tests: Travelogue catalog test, a no-shared-asset-paths test across all bundled themes, new `demo-travelogue-showcase` golden (existing goldens unchanged). 98 core / 12 app / 26 cli.

### Increment 36: Bundled themes move to a top-level `themes/` (#48)

The three bundled themes lived in the PWA's seed template (`app/src/templates/slipway-demo/assets/`) — historical, from when the app was the only surface. They now live in `themes/<name>/`, one self-contained folder each (`<name>.scss` + `fonts/<family>/` with the licence). A folder's contents map onto a project's `assets/`, so nothing changes inside a project: decks still say `theme: ../assets/imago.scss`, and installs see the same paths.

- **App**: `bundled-themes.ts` imports from `../../../themes/…`; the `virtual:seed-fonts` plugin walks `themes/*/fonts/` and keys each font by its project path (`assets/fonts/…`); Vite's `server.fs.allow` gains `../themes`.
- **Tests**: the seed template no longer carries theme files, so it isn't a complete project on its own. `themes/install.mjs` (plain Node ESM, no deps — importable from any package without a root workspace) builds it as one: `demoProject()` copies the template to a temp dir and installs the themes into `assets/`. core (render, golden, slide-map), cli (cli, a-Shell), vscode (unit, test-web) use it in place of the template path.
- `themes/README.md`: the layout, who reads it, and how to add a theme. `CLAUDE.md` layout updated.

A pure move: goldens are byte-identical (not re-recorded). Bundle checked to carry every font under its old `assets/fonts/…` key. core 98, app 12, cli 26, vscode 42.

### Increment 37: Images in `assets/` sub-folders are inlined (#49)

`![](../assets/images/plate.jpg)` stayed a relative link in the rendered HTML — broken in the app preview (null-origin iframe) and anywhere the HTML travels alone (e.g. one `index.html` on GitHub Pages). Two halves of the cause: `buildRenderInputs` keyed assets by **basename**, while the markdown rewrite looked them up by the path left after stripping `../` and `assets/` (`images/plate.jpg`) — so anything in a sub-folder never matched; and basename keys made two same-named files in different folders collide.

- `buildRenderInputs` now registers each image/font under three keys, least to most specific: basename (the old forgiving lookup — kept, and still what font `url()`s match), project path (`assets/images/plate.jpg`), and the path relative to the deck (`../assets/images/plate.jpg` from `demos/`). New exported helper `relativeTo(fromDir, to)`.
- `preprocessDeck` resolves an image reference as written first, then forgivingly (stripped of any number of leading `../` and `assets/`, under `assets/`, by basename). The regex now accepts a `../../` chain.
- `prepareRender` encodes each distinct file once (cache by bytes identity) — a file under three keys isn't base64'd three times — and feeds only basename keys to the font map.
- `RenderInputs.assets` is documented as a lookup map; a hand-built basename-only map (as `app/test` builds) behaves as before.

Tests (`render.test.ts`): the key set, `relativeTo`, and four inlining cases — sub-folder from `demos/`, beside-the-deck plus a `../../` chain, two `x.png` in different folders each resolving to its own bytes, and the forgiving forms. They fail on the old code. Goldens byte-identical (existing decks resolve to the same bytes). Checked end to end with the CLI: a `demos/` deck's `../assets/images/plate.jpg` comes out as a `data:image/jpeg` URI. core 103, app 12, cli 26, vscode 42.

Still open from the issue's "related" notes: a theme's unused `@font-face` faces are inlined anyway, and there's no dedicated "export for the web" action (the rendered HTML is already a single self-contained file).

### Increment 38: `new-deck.sh` — start a themed deck folder in one command

Setting up a deck in a-Shell meant one long multi-line `curl` (theme, eight font files, licences, showcase) — fragile to paste on an iPad. `cli/new-deck.sh` does it: `sh new-deck.sh mytalk [travelogue|imago|journal]` creates `mytalk/` with `assets/<theme>.scss`, the theme's fonts and licences, a starter `deck.qmd` (theme line pointing at `assets/`), and for Travelogue / Imago a `showcase.qmd` (its `../assets/` paths rewritten to `assets/`, plus the Travelogue plate or Imago's `references.bib`). Refuses an existing folder or an unknown theme before writing anything.

- Plain POSIX `sh` — `case`, a `for` over a newline-separated list, a heredoc, `sed` — so it runs under a-Shell's dash and any desktop shell. Downloads from `main` on raw.githubusercontent.com; `SLIPWAY_BASE` overrides the base URL.
- Published at `/slipway/cli/new-deck.sh` by `assemble-site.sh` (and checked by the `site` CI job); documented in `cli/README-ashell.md` ("Start a new deck"), the `/cli/` index page and `themes/README.md` (step 4 of adding a theme).
- `cli/test/new-deck.test.ts`: the script offers exactly `themes/*` and each theme's file list equals `themes/<name>/fonts/` (so a theme change can't silently break it); then, per theme, it runs under `sh` against this checkout (`SLIPWAY_BASE=file://…`) and the starter deck and showcase render with fonts and images inlined; plus default-theme, refusal and usage cases. cli 36.

Untested on the device itself: a-Shell's `sh` is dash, as on the CI runner, but the first real run on the iPad is the acceptance check.

### Increment 39: Travelogue `{.vcentre}` slide class

Travelogue decks set `center: false` (slides read like typed notes, top-aligned), which leaves a lone image or quote stranded at the top of its slide. `## {.vcentre}` now centres one slide's content vertically, under either `center:` setting.

- reveal.js writes `display: block` / `display: none` inline on every slide, so a plain `display: flex` loses. The rule is `section.vcentre[style*="display: block"] { display: flex !important; … }`, keyed on the shown slides so `!important` can never un-hide one. `padding-bottom: $page-top` balances the top margin, so "centre" is the page's middle. The empty `##` that carries the class is hidden (`:empty`).
- Checked in headless Chromium at 1280×720: a 50%-wide figure's midpoint at 360px under both `center: false` and `center: true`; neighbouring slides unchanged.
- Showcase gains a fig. 4 slide using it (golden `demo-travelogue-showcase` re-recorded; no other golden moved). `core/test/render.test.ts` locks the class on the section and the `[style*="display: block"]` / `!important` / `:empty` rules.

### Increment 40: Travelogue `{.side}` — Tufte-style margin captions

`![fig. 1 — caption](x.jpg){.side}` sets the caption beside the image, in the right-hand margin, aligned with the image's foot — instead of under it.

- The figure becomes a flex row (`align-items: flex-end`, 2.5% gap); the image is `flex: none` and capped at the text column (`$text-measure`), the caption takes up to 14em of what remains. Flex rather than a fixed two-column grid so the caption follows the image's actual edge: with a grid, `width=55%` left a gap between a shrunken image and a caption pinned at the column line. `width=` therefore stays a share of the page, as on any other image.
- Checked in headless Chromium at 1280×720: caption and image feet coincide (with and without `width=`, and inside `## {.vcentre}`).
- Showcase gains a fig. 5 slide (golden `demo-travelogue-showcase` re-recorded; no other golden moved); `render.test.ts` locks the markup and the flex/cap rules. Note for tests: pandoc emits a non-breaking space after "fig.", so match it with `\s`.

### Increment 41: `new-deck.sh` in the CLI README

`cli/README.md` now has a "Start a new deck" section (before "Use"): the `new-deck.sh` commands, which themes have a showcase, and how to pick up theme updates in an existing deck. Until now only `README-ashell.md` mentioned the script, though it runs on any POSIX shell. Docs only; no code or golden changes.

### Increment 42: inline the images the image regex missed (#56)

A real deck rendered with every PNG embedded but one. Three kinds of reference slipped past the single `![…](…)` regex in `core/src/preprocess.ts` and stayed relative links:

- **Brackets in the caption** — `![fig. 1 — Openshaw [-@openshaw1994]](…)` or a `[link](…)`: the alt text was `[^\]]*`, so it stopped at the first `]`. Now one level of balanced brackets is allowed.
- **Slide backgrounds** — `{background-image="…"}` was never rewritten. Now quoted, single-quoted and bare values are, through the same lookup.
- **Spaces in file names** — the `<path with spaces>` destination form, and `%20`-encoded paths (tried decoded after the literal lookup).

The lookup chain (as written → `../`/`assets/` stripped → under `assets/` → basename) moved into one `assetLookup()` helper shared by both rewrites. Remote URLs and unknown paths are left untouched. Four tests in `render.test.ts` ("image inlining (#56)"); no golden moved. Still not inlined, by design or for later: raw-HTML `<img src>`, and YAML-level images (`logo:`, `title-slide-attributes`).

### Increment 43: the a-Shell script is tested in WebKit

`cli/test/ashell.test.ts` runs the built script in a `node:vm` context: V8, with globals the test hands it. Two bugs got past it and were only seen on the iPad (4.3b, 4.3c). `cli/test-webkit/` runs the same file in a Playwright WebKit page, one page per a-Shell window and one evaluation per `jsc` run. It checks:

- the completion value is a string and nothing reaches `console` or throws in the page;
- the 58 MB `pandoc.wasm` compiles synchronously there (Chromium refuses above 8 MB on the main thread without a flag, so this is a real difference between engines), and a second render reuses it;
- the demo deck and the Imago showcase match core's goldens; a Sass error is printed and writes nothing;
- the rendered file opens in WebKit, reveal.js starts and moves to the next slide.

a-Shell itself is still stood in for: `jsc` calls are synchronous requests to a local server over the real file system. Device memory limits and timings are not covered.

It is a separate package (like `vscode/test-web`) because it needs a browser download, with its own CI job, `ashell-webkit`. This sandbox can't download WebKit; `SLIPWAY_BROWSER=chromium npm test` runs the same tests in Chromium.

### Increment 44: output files that can't destroy work

Both commands (a-Shell and desktop), through shared helpers in `cli/src/args.ts`:

- `-o` refuses the deck itself and anything that isn't `.html`. `slipway render deck.qmd -o deck.qmd` used to replace the deck with its own render and report success.
- `--print` writes `<deck>-print.html` by default. It used to overwrite the normal `<deck>.html`.
- `-o` creates missing folders, and says so plainly when it can't. On a-Shell that is `jsc.makeFolder`, one level at a time. The method is described in a community guide to a-Shell and has not been run on the device; if it fails, the message is "could not create the output folder". The desktop command printed a stack trace here.

### Increment 44b: `install.sh`, one command to install and update in a-Shell

`cli/install.sh` (published at `/slipway/cli/install.sh`) replaces the list of `curl` lines. It downloads next to the installed files and swaps them in when complete, so a dropped connection leaves the old version working. It leaves itself behind as `~/Documents/bin/slipway-update.sh`. The site now publishes `pandoc.wasm.sha256`, and the 56 MB wasm is only fetched when that differs from the installed copy's. `sh install.sh alias` adds the `slipway` alias to `~/Documents/.profile`, once; it stays opt-in because aliases are untested on the device. `cli/test/install.test.ts` runs it under `sh` against a local folder.

CLI 0.2.0. The a-Shell script keys its cached pandoc on the version, so a new version never reuses an old window's instance.

### Increment 45: read only what a deck uses; project rules live in core

- **One set of rules.** `core/src/paths.ts` (exported as `paths`) holds the POSIX path helpers, the ignore rule and the project-folder rule. The a-Shell adapter's `posix.ts` and most of the extension's `paths.ts` are gone. The ignore rule had drifted: the desktop command skipped hidden folders but not hidden files, so an Emacs lock link crashed it and a macOS `._theme.scss` broke the theme.
- **Only the files in use.** `buildRenderInputs` read every image, font and markdown file in the project. It now reads images whose name appears in the deck or its includes, fonts whose name appears in the theme (all of them if the theme computes its `url()`s), and the includes the deck names. `core/src/references.ts` does the scanning and errs towards reading too much. Goldens unchanged.
- **One implementation, sync and async.** The rules are a generator that yields the file accesses it needs; `buildRenderInputs` and `buildRenderInputsSync` only differ in how they answer.
- `ProjectFS` gains an optional `isFile`, asked about `../` paths that lead out of the project.
- A declared theme or `.bib` *file* that isn't there gives a warning. Which file is used instead has not changed; that, along with theme lists and named themes, is a separate discussion.
- The test copy of the demo project now has `references.bib` and `theme.scss` under `assets/`, where the PWA seeds them.

### Increment 45b: the project is the deck's folder, not the current one

`slipway render gamma/deck.qmd`, run from a folder holding three talks, took that whole folder as the project: it read all three talks and used the alphabetically first theme, `alpha/`'s. The current directory no longer counts, in either command. The order is `--root`, the nearest `_quarto.yml` above the deck, the deck's own folder. `../` paths written in the deck still work, including the fonts of a theme found that way.

**What can change for an existing deck:** one in a sub-folder that wrote `assets/x.png` for a file in the *parent's* `assets/` relied on being run from the parent. It now needs `../assets/x.png`, `--root`, or a `_quarto.yml` in the parent.

CLI 0.3.0.

### Increment 46: citations, includes and frontmatter do what they say

- **`csl:` works.** It was left in the YAML for pandoc, which can't see the project's files: with a bibliography the whole render failed. The file is now found like the theme and handed over. A missing file gives a warning and the default (Chicago), and so does a *dependent* style: many journals' `.csl` files only link to another style, which pandoc would try to download.
- **An include's path picks the file.** `{{< include b/_intro.qmd >}}` got whichever `_intro.qmd` came first, because the look-up tried the bare name before the path. Path first now, name as the fallback, in the renderer and in the editor-sync map alike.
- **Windows line endings** (and a byte-order mark, or spaces after `---`) hid the whole frontmatter: no theme, no options. Text is normalised once on the way in.
- **`$$` in a title** came out as `$`: the frontmatter was put back with `String.replace`, which gives `$` a meaning.
- **`@handles`.** As soon as a `.bib` is in play pandoc turns `@darribas` into "(darribas?)". A bare `@word` that isn't in the bibliography is now put back as written. `[@word]`, `-@word` and `@word [p. 3]` can only be citations and are still flagged. The warning stays when the deck declares its bibliography (it may be a typo) and drops to a note when the `.bib` was merely found. Whether one should be picked up undeclared is for a later discussion.

Goldens unchanged. CLI 0.4.0.

### Increment 47: images and videos go in after pandoc

- **Why.** Images were written into the markdown as data URIs, so pandoc had to parse megabytes of base64 as text. One 3 MB photo took a render from half a second to 20–30 s and left pandoc's memory over 350 MB. Pandoc now sees the path as written; `core/src/media.ts` puts the bytes into its HTML afterwards. Three 4 MB photos now add 0.8 s in Node on a cloud machine.
- **It replaces the regexes of increment 42** (its commit and test cases are part of this branch). In pandoc's output every reference is a plain attribute, so the cases it fixed still work, and so do the ones it listed as missing: raw-HTML `<img>`, `title-slide-attributes`, reference-style links. A code sample that shows an image is no longer altered.
- **Remote images are never swapped** for a local file with the same name.
- **Missing images and includes give a warning**, as does a file that can't be embedded. The PWA lists them with pandoc's messages.
- **AVIF, HEIC, MP4, MOV and WebM are embedded.** HEIC also warns, because only Safari shows it. Videos become `blob:` URLs when the deck opens: iOS Safari has been unreliable with `data:` videos, and reveal.js splits `data-background-video` at the comma a data URI contains.
- **Goldens re-recorded** for `demo-travelogue-showcase` and `imago-workshop`, the two decks with images. Compared with the old output, only line breaks inside tags moved: pandoc wraps short paths differently from long data URIs.
- Not tested on an iPad: video playback and HEIC.

CLI 0.5.0.

### Increment 48: one pandoc wrapper

`core/src/pandoc.js` replaces the 400-line vendored `pandoc-core.js` and its short synchronous twin `pandoc-sync.js`. `createPandocInstance` and `createPandocInstanceSync` now differ only in how they compile the wasm; starting Haskell and running a conversion are shared. What went: Blob inputs, output files and extracted media, `query()` and the legacy `pandoc()` call, none of which Slipway used. The upstream credit and licence note stay in the file.

It also fixes a bug: the vendored `convert()` paused between clearing pandoc's virtual files and running it, so overlapping renders on one instance lost each other's bibliography or theme (two of three did in the new test). A conversion now runs start to finish. The extension's render queue stays: it also keeps the *results* in order.

Goldens unchanged. CLI 0.6.0.

### Increment 45c: renders on iPadOS before 16.4

Increment 45's scan for `../` paths used a regex lookbehind, which Safari has only had since iPadOS 16.4: on an older system every render in 0.6.0 would stop with an error. esbuild can't translate it and only delays the failure to run time, and CI's WebKit is current, so nothing caught it. Rewritten without one; a test now rejects lookbehinds in `core/src` and `cli/src`. (The yaml package has some, with a fallback.)

### Increment 49: `slipway guide`

The README can be read from the command itself, offline and for the version installed: `slipway guide` prints all of it, `slipway guide images` only the matching section. `--help` stays one screen and points there.

- The text is `cli/README.md` on a desktop and `cli/README-ashell.md` in a-Shell, bundled as text by esbuild, so there is no second copy to maintain. It adds about 5 KB.
- A topic matches the start of any word in a heading. An unknown one lists the sections. A test checks that every topic `--help` names exists in both READMEs.
- Images, citations and the project folder became sections of their own in both READMEs; in the a-Shell one, `guide` replaces the `cat ~/Documents/bin/…` hint (the installer still saves the file).

CLI 0.7.0.

### Increment 50: Imago's own font and heading colour

Imago decks rendered in fallback fonts with near-black headings. The theme named Figtree and navy only through Quarto variables (`$font-family-sans-serif`, `$presentation-heading-font`, `$presentation-heading-color`), which reach the slides through Quarto's reveal template; Slipway compiles the stylesheet on its own, so they did nothing. (Body colour had the same problem and got its own rule long ago.)

- The theme now sets reveal.js's `--r-main-font`, `--r-heading-font` and `--r-heading-color` from those variables. Custom properties rather than rules on `h1`–`h6`, so `.dark` slides and dark backgrounds keep their white headings.
- `$presentation-font-size-root` (40px) is still not applied: slides stay at reveal's 42px, because changing it would reflow existing decks.
- Golden `demo-imago-showcase` re-recorded; no other golden moved. Checked in headless Chromium.
- Existing projects keep their copy of `imago.scss`: the app never overwrites a theme file. To get the fix, delete `assets/imago.scss` and import the new one, or paste the `:root` block into it.

### Increment 51: a second engine, Quarto 2 (`-e quarto`)

First steps of the plan in `Q2-REPORT.md`: one interface for what renders a deck, and Quarto 2 behind it, in the CLI.

- **`core/src/engine.ts`**: an `Engine` takes the deck's path and the project's files (`ProjectFS`), not `RenderInputs`, which is one renderer's idea of its inputs. `pandocEngine` is the existing pipeline unchanged (no golden moved); the CLI now renders through it. The app, the extension and a-Shell still call `renderDeck` directly.
- **`quartoEngine`** gives q2 the project's source files, asks for MathML (its default math is a CDN script), and puts what its HTML links to into the document: q2's stylesheets and scripts, the theme's fonts, images and videos, with the code the pandoc engine already uses. That is all. q2's own gaps (title-slide attributes, speaker view, `. . .`) are not worked around: those would be bespoke code for things q2 will do.
- **`quarto/`** builds the engine from a pinned q2 release (v2.0.55), because q2 publishes its WASM nowhere: `quarto.wasm` (43 MB) and `quarto.mjs` (25 kB). Dart Sass is passed in by the host, so it isn't shipped twice. The *Quarto engine* workflow builds it (cached), runs the real renders against `goldens/quarto.json`, and keeps the two files as an artifact. Not published, not in the npm tarball.
- **Room for papers.** Typst through q2 needs pandoc 3.13+ and the Typst compiler besides, so it isn't in this step; a `format: typst` file is recognised and refused with a clear message. The engine interface sees the whole project and the format q2 reports, so that is where papers would plug in.
- Checked in headless Chromium: the three showcase decks make no network requests, run in a null-origin sandboxed iframe, and `--print` gives one slide per page.
- Next: adapt the three themes so they look right under both engines; then the iPad check that decides whether this goes any further (`Q2-REPORT.md`).

CLI 0.8.0.

### Increment 52: following q2's releases

- **`quarto/progress/check.mjs`** answers "what does the new q2 bring?" in seconds, with the released `q2` from PyPI and nothing to build: 35 small decks, one per slide feature, each judged in a browser and compared with the record in `RESULTS.md`. q2 2.0.55 does 20 of them. Quarto 1.11 passes all 35, which is how the checks were checked: it failed five of the first draft, four because the check was wrong and one (`auto-animate: false`) because Quarto 1 ignores it too.
- The *Quarto progress* workflow runs it every Monday on the newest release and fails when something differs from the record, so a change gets noticed.
- **`quarto/README.md`**: how to move to a newer q2, what in our code depends on q2's internals, and which q2 changes would let us delete code. The engine workflow now uploads the engine before its tests, because on a new q2 those fail until the hashes are recorded.
- **a-Shell**: q2 can be driven synchronously after all, by replacing `Promise` inside the bundle; the showcase decks came out identical. What is left is written down there. Not built yet.

### Increment 53: the Quarto engine in a-Shell

- **`-e quarto` in a-Shell.** `jsc` needs a script to be done when its last line is, and q2's render is asynchronous. A second bundle of the engine, `quarto-sync.js`, brings its own `Promise`, whose callbacks run from a queue that is emptied on the spot, so a render finishes within one call. Same HTML as the normal engine for all four recorded decks.
- **Core** gained `renderQuartoSync`. Both ways of rendering share everything but the two calls that wait; the generator that already did this for pandoc's inputs (`project.ts`) now also gathers q2's.
- **The adapter** loads the engine from a `quarto` folder next to the script and keeps it in the window, as it does pandoc. If a render crashes inside q2, the instance is dropped and the next run starts a fresh one.
- **Download.** `install.sh quarto` (or `slipway-update.sh quarto`) fetches the 45 MB engine; after that every update includes it, and skips it when it hasn't changed. It comes from a GitHub release, `quarto-engine`, which the *Quarto engine* workflow fills on `main`. Not the Pages site: a deploy would then depend on a q2 build of a quarter of an hour. The desktop CLI's README uses the same address, so it no longer points at artifacts that expire.
- **Tests:** a stand-in engine in `cli/test/ashell.test.ts`, the real one through the built script in WebKit (*Quarto engine* workflow), and an artifact to try the same on an iPad before merging.
- Not known yet: loading time and memory on a real iPad.

CLI 0.9.0.

## Repo cleanup (deferred)

Small tidy-ups to land at the next natural stopping point — none are blocking, all are bookkeeping. (`phase0/` removal and KaTeX inlining were cleared — see increments 25 and 22.)

- **Fix Dockview light/dark theme cascade** (the increment 2 cosmetic gap). Drive the dock theme from the same CSS variables as the toolbar instead of `prefers-color-scheme` on the dock host.
- **Migrate `imago.scss` off `darken()`/`lighten()`.** Both are deprecated in Dart Sass; output is correct today but each render emits warnings. The file now lives in `test/fixtures/imago-workshop/` — a frozen test fixture, so low urgency, but the warnings still surface in test output.
- **reveal.js's dead font `@import`.** `white.css` / `black.css` start with `@import url(./fonts/source-sans-pro/source-sans-pro.css)`, which can't resolve once inlined (PWA iframe, exported HTML, VS Code webview alike), so decks never get Source Sans Pro from it and browsers log a failed/blocked load. Either strip the import in `inline-assets.ts` or inline the font; both change rendered bytes for every surface (re-record goldens).
- **Clean up `test/` directory naming** if we add more test types (right now it's `smoke.test.ts` plus `fixtures/`; if unit tests grow, organise into `test/unit/` and `test/smoke/`).
- **PHASES.md increment ordering.** Within Phase 2 the increment 5e–8 blocks sit in descending order (8, 7, 6, 5e) rather than ship order, which works against CLAUDE.md's "read bottom-up for most recent" guidance. Increments 10+ are in ascending ship order; reordering that older batch to match is a deferred tidy-up.

-----

## Deployment (continuous)

**Status:** ✓ wired up
**Commits:** `81e2639`
**Workflow:** [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)
**URLs:**
- `https://darribas.github.io/slipway/`
- `https://darribas.org/slipway/` (via account-level custom domain)

### How it works

Every push to `main` (and the manual **Run workflow** button) triggers `deploy.yml`:

1. `npm ci` + `npm test` in `core/`
2. `npm ci`, `npm test`, `npm run build` in `app/`
3. `npm ci` + `npm test` in `cli/` and in `vscode/` (their `pretest` builds `dist/`, so what is published is what was just tested)
4. `.github/scripts/assemble-site.sh _site` lays out one site — the PWA at the root, the unpacked extension under `vscode/`, the CLI tarball under `cli/` (see Increment 4.6)
5. Upload `_site/` as the Pages artifact; `actions/deploy-pages@v4` publishes it

`release.yml` separately attaches `slipway-<v>.vsix` / `slipway-cli-<v>.tgz` to a GitHub Release when a `vscode-v*` / `cli-v*` tag is pushed.

### One-time GitHub UI step

`Settings → Pages → Source → "GitHub Actions"`. Without this, the first deploy fails with a clear "Pages not configured for Actions source" error.

### Why Actions, not Pages-from-branch

The deployable files only exist after a Vite build — `app/` itself is TypeScript source. The "Deploy from a branch" Pages mode can only serve pre-built HTML.

### Why no `CNAME` file or per-repo custom domain

`darribas.org` is an account-level verified custom domain, so GitHub Pages automatically serves every repo at `darribas.org/<repo>/` in addition to `darribas.github.io/<repo>/`. Adding a per-repo `CNAME` would try to claim the apex `darribas.org/` itself, conflicting with that setup.

### Why `base: "./"` in `vite.config.ts`

Relative URLs in the built HTML resolve correctly under any subpath, so the build works identically at `darribas.github.io/slipway/` and `darribas.org/slipway/` with no per-host configuration.

### Capacity headroom

Deployed footprint since Phase 4: **~153 MB** — the PWA (~62 MB: 58 MB `pandoc.wasm` + 4 MB JS), the extension (~60 MB: its own copy of `pandoc.wasm` + 4.2 MB JS) and the CLI tarball (17.6 MB, the wasm compressed inside it). Pages limits: 100 MB/file, 1 GB/site — well under both. The a-Shell adapter (4.3) adds a third raw `pandoc.wasm` plus its 4.2 MB script under `cli/`, for **~215 MB** in all.

Soft bandwidth cap is 100 GB/month. The PWA costs bandwidth once per visitor (hashed assets, then the service worker). **The extension is the new cost**: VS Code for the Web re-fetches an extension installed from a URL on every launch, and `pandoc.wasm` is 58 MB raw. If Pages serves it gzip-compressed (as it does `application/wasm` for the PWA; ~16 MB on the wire) that is roughly 6,000 launches a month; uncompressed, about 1,700. Whether the browser's HTTP cache turns repeat launches into cheap revalidations inside VS Code for the Web / Blink Code is not known yet — to be observed in the 4.7 iPad run (Blink relaunch timing with and without a warm cache). For one author this is a non-issue either way; it only matters if the extension gets many users.
