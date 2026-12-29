# The Quarto 2 engine

Everything behind `slipway render -e quarto`: how it is built, how to see what a
new q2 release brings, and how to move to it. q2 releases about once a week;
there is no need to follow each one.

The rule: Slipway does not work around what q2 lacks. We wait for it, or report
it upstream.

## What does a new release bring?

```sh
node quarto/progress/check.mjs             # the newest release
```

It fetches the released `q2` command from PyPI, renders one tiny deck per slide
feature, looks at each in a browser, and prints what differs from the last
recorded release in [`progress/RESULTS.md`](progress/RESULTS.md). It takes
seconds and builds nothing. The *Quarto progress* workflow does the same every
Monday. A failed run of it means a newer q2 changed something, and the run's
summary says what: good news as often as bad. It stays red until the new results
are recorded (`--record`) and merged.

- `check.mjs 2.0.55` checks one release, `check.mjs recorded` the recorded one.
- `check.mjs --with quarto` runs the checks on Quarto 1. All must pass there:
  that is what shows a check asks for something Quarto really does. Do this
  whenever you add or change one in [`progress/features.mjs`](progress/features.mjs).
- The released command and our WASM build share q2's renderer. Of these features, only
  the last two in the list differ for `-e quarto`, because Slipway handles them:
  it makes one self-contained file, and leaves out the web font.

## Moving to a newer q2

Worth doing when a gap that matters closes, or before starting other work on
the engine.

1. **Check** with `check.mjs <version> --record`.
2. **Pin it** in `Q2_VERSION`. `Q2_COMMIT` is the commit the tag points to:
   ```sh
   git ls-remote https://github.com/quarto-dev/q2 'refs/tags/v2.0.55^{}'
   ```
   `WASM_BINDGEN` must equal the `wasm-bindgen` version in q2's `Cargo.lock` at
   that commit. The build stops and says so if it doesn't.
3. **Build** with `quarto/build.sh`. Or push the branch: the *Quarto engine*
   workflow builds it in about 15 minutes. Its test step then fails, because the
   HTML has changed, but the engine is already uploaded: unzip the run's
   `quarto-engine` artifact into `quarto/dist/`.
4. **Re-record the HTML hashes** and run the tests:
   ```sh
   cd core && UPDATE_GOLDENS=1 npx vitest run test/quarto.test.ts && npm test
   cd ../cli && npm test
   ```
   Hashes change with almost every release (q2's own CSS and JS are in the
   file), so they say *that* something changed, not whether it is right.
5. **Look** at the three showcase decks (`slide`, `imago-showcase`,
   `travelogue-showcase`) rendered with `-e quarto`, and present one from the file.
6. **Update** the list of gaps in `cli/README.md` ("The Quarto engine"), add an
   increment to `PHASES.md`, and commit all of it together.

### If something breaks

We use q2 where it promises nothing, so these are the places to look:

| We rely on | Where |
|---|---|
| `render_qmd`, the `vfs_*` functions, and their JSON replies | `entry.js` |
| `success`, `html`, `format`, `error`, `warnings` in the reply | `core/src/engine.ts`, `QuartoInstance` in `core/src/types.ts` |
| HTML that links generated files as `<link rel="stylesheet" href="/.quarto/…">` and `<script src="/.quarto/…"></script>` | `inlineLinkedFiles` in `core/src/engine.ts` |
| Google Fonts loaded with an `@import` in the theme CSS | the same |
| `html-math-method: mathml` as runtime metadata | `core/src/engine.ts` |
| `__Q2_EPHEMERAL_STORAGE__` turning off the IndexedDB cache | `entry.js` |
| `hub-client/scripts/build-wasm.js`, and the bridges in `ts-packages/wasm-js-bridge/src` | `build.sh`, `bundle.mjs` |

### Things that would let us delete code

- q2 publishes its WASM module (npm or release assets): drop `build.sh`, the
  engine workflow and most of `bundle.mjs`.
- `embed-resources` works in the WASM build: drop `inlineLinkedFiles`.
- The default theme brings its own font: drop the `@import` removal.

And for papers: q2 makes PDFs through pandoc (3.13 or newer; Slipway ships 3.9)
and Typst, neither of which is in its WASM. If that changes, `format: typst` in
`core/src/engine.ts` is where they plug in.

## a-Shell: what is in the way

Nothing fundamental, as far as can be told without an iPad. Tried on v2.0.55:

- **Async (solvable).** `jsc` runs a script synchronously and prints its last
  value, while q2's render returns a promise. But q2 never waits for anything
  real when it renders. With `Promise` and `queueMicrotask` replaced, inside the
  bundle, by versions whose callbacks run from a queue we empty ourselves, a
  render finishes within one call: the three showcase decks gave the same HTML
  as the normal engine, in Node. For that, bundle for an older target
  (`es2016`, so that `async` functions use the replaced `Promise` too), start q2
  with `initSync`, and swap `globalThis.queueMicrotask` during the call.
- **WebAssembly features (fine on paper).** The module uses the older
  exception handling, bulk memory and reference types, all in Safari since 15.2.
- **Memory (looks fine).** 43 MiB after rendering the showcase decks; pandoc,
  which already runs there, takes 101 MiB.
- **Download (to decide).** The engine needs a lasting address (artifacts
  expire), next to the other a-Shell files on the Pages site, and `install.sh` an option to
  fetch it: 43 MB on top of today's 57 MB.
- **Not tested:** WebKit, and a real device: whether the module loads there, and
  how long a first render takes.

The work left is a synchronous `quartoEngine` in core, the second bundle, the
adapter in `cli/src/ashell/main.ts`, the download, a WebKit test, and a try on
the iPad.
