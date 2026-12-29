# slipway in a-Shell (iPad / iPhone)

Render Quarto-flavoured reveal.js decks (`.qmd`) to one self-contained HTML
file, fully offline, inside [a-Shell](https://holzschu.github.io/a-Shell_iOS/).
Same renderer and same HTML as the Slipway app, the desktop `slipway` command
and the VS Code extension.

This page is published at
<https://darribas.github.io/slipway/cli/README.md>. The install below saves a
copy next to the command, and `slipway guide` prints it, so you can always read
it offline.

## Install

Online, in the full a-Shell app (not a-Shell mini). About 57 MB in total:

```sh
cd ~/Documents
curl -L -O https://darribas.github.io/slipway/cli/install.sh
sh install.sh
```

It puts `slipway-ashell.js`, `pandoc.wasm`, this page and an update script in
`~/Documents/bin`. You can delete `install.sh` afterwards.

Check it:

```sh
jsc ~/Documents/bin/slipway-ashell.js --version
```

### Optional: a short `slipway` command (alias)

Run the installer as `sh install.sh alias` (or, later,
`sh ~/Documents/bin/slipway-update.sh alias`). It adds one `alias slipway=…`
line to `~/Documents/.profile`, the file a-Shell runs at the start of every
window.

Open a new window (or run `source ~/Documents/.profile`), then `slipway --version`.
If your a-Shell reports that `alias` is not found, skip this and use the full
`jsc ~/Documents/bin/slipway-ashell.js …` form below.

## Start a new deck

`new-deck.sh` sets up a folder with a bundled theme, its fonts, a starter
`deck.qmd` and (for Travelogue and Imago) a `showcase.qmd` showing everything
the theme can do. Online, from the folder you want the deck in:

```sh
curl -L -O https://darribas.github.io/slipway/cli/new-deck.sh
sh new-deck.sh mytalk                # Travelogue (the default)
sh new-deck.sh mytalk imago          # or: imago, journal
cd mytalk
slipway render deck.qmd
```

Keep `new-deck.sh` around and reuse it for the next deck; download it again to
pick up theme updates. It refuses to overwrite an existing folder.

## Use

```sh
slipway render deck.qmd                  # writes deck.html next to deck.qmd
slipway render deck.qmd -o out.html
slipway render slides/deck.qmd --root .  # look things up in the current folder
slipway render deck.qmd --print          # writes deck-print.html, for "Save as PDF" in Safari
slipway render deck.qmd -e quarto        # render with Quarto 2 (see below)
slipway render deck.qmd --verbose        # also show informational notes
slipway guide                            # this guide, offline
slipway guide images                     # only the section on images
slipway --help                           # the options, on one screen
```

(Without the alias, replace `slipway` with `jsc ~/Documents/bin/slipway-ashell.js`.)

From Vim: `:!slipway render %`

`-o` only accepts `.html` files, so it can't overwrite a deck, and it creates
folders that don't exist yet.

Open the resulting `.html` from the Files app in Safari to present it. It
needs no connection.

## Project folder: where the theme and other files come from

The theme, bibliography, images and includes are looked up in the deck's own
folder and the folders inside it. It doesn't matter which
folder you run `slipway` from, so `slipway render talks/may/deck.qmd` only
looks in `talks/may`. Hidden files and `node_modules` are ignored.

Paths that start with `../` reach outside, as in Quarto: `theme:
../assets/imago.scss` in `talks/may/deck.qmd` uses `talks/assets/imago.scss`.

To share one folder between several decks without writing `../`, put a file
called `_quarto.yml` in it (it can be empty): decks below it then look things
up from there. `--root <dir>` does the same for a single run.

## Images and videos

Images and videos are embedded in the HTML: PNG, JPEG, GIF, WebP, SVG, AVIF, HEIC,
MP4, MOV and WebM. HEIC photos only show in Safari, so you get a warning; use
JPEG if the deck will be opened elsewhere. A long video makes a large file.
You also get a warning for an image or include that can't be found. Addresses
starting with `https://` stay links and need a connection.

## Citations

With a bibliography, `[@key]` is cited in Chicago author-date, or in
the style of the `.csl` file named by `csl:` in the YAML. A bare `@name` that is
not in the bibliography stays as you typed it, so social-media handles are
safe; an unknown `[@key]` shows as **key?**. Both give a warning when the deck
declares a bibliography.

## The Quarto engine (experimental)

`-e quarto` renders the deck with [Quarto 2](https://github.com/quarto-dev/q2)
itself instead of pandoc. It is a separate download of 45 MB, once, online:

```sh
sh ~/Documents/bin/slipway-update.sh quarto
slipway render deck.qmd -e quarto
```

It goes into `~/Documents/bin/quarto`, and later updates include it. The result
is one file that needs no connection, like any other. Quarto 2 can't do
everything for slides yet: no `. . .` pauses, title-slide background, speaker notes view, menu or
search. It is also stricter about missing files. The
[CLI guide](https://github.com/darribas/slipway/blob/main/cli/README.md#the-quarto-engine-experimental)
has the full list.

It loads separately from pandoc, so the first render with it in a window is slow
too. If a-Shell runs out of memory with both loaded, `jsc --reset` starts over.
To remove it, `rm -r ~/Documents/bin/quarto`.

## Good to know

- **The first render in a window is slow; the rest are fast.** The first one
  loads and compiles `pandoc.wasm`, which then stays loaded in that window
  (later renders take well under a second). Nothing is printed until a run
  has finished, so the first render sits silent for a while: that is
  normal. Opening a new window, or
  `jsc --reset`, starts over.
- **`jsc --reset` frees the memory** pandoc holds, and also gets `jsc` going
  again if a render ever hangs.
- **The exit status is always 0** (a `jsc` script can't set one). A
  successful render prints `Output created: <file>`; anything else printed
  is a warning or an error, and on an error no file is written.
- `pandoc.wasm` has to sit next to `slipway-ashell.js`, or set
  `SLIPWAY_PANDOC_WASM` to its full path.
- Run it in an a-Shell window, not from a Shortcut or in the background.

## Update

Online:

```sh
sh ~/Documents/bin/slipway-update.sh
jsc --reset
```

`pandoc.wasm` is only downloaded again if it has changed. If you installed
slipway before this script existed, follow the install steps once.

`slipway --version` shows what you have.

## Uninstall

```sh
jsc --reset
cd ~/Documents/bin
rm slipway-ashell.js slipway-README.md slipway-update.sh pandoc.wasm pandoc.wasm.sha256
rm -r quarto        # if you installed the Quarto engine
```

If you added the alias, delete the `alias slipway=…` line from
`~/Documents/.profile` (for example with `vim ~/Documents/.profile`, then
`dd` on that line and `:wq`). Remove `~/Documents/bin` too if nothing else
lives there (`rmdir ~/Documents/bin`).
