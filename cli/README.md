# slipway (CLI)

Render a Quarto-flavoured reveal.js deck (`.qmd`) to **one self-contained
HTML file**, fully offline. It is the same renderer as the
[Slipway PWA](https://darribas.github.io/slipway/): the same deck gives
byte-identical HTML in both.

No code execution, no Lua filters, no cross-references — document authoring
only, same scope as the app. (An experimental [Quarto 2 engine](#the-quarto-engine-experimental)
can render the deck instead.)

## Install

Needs Node.js 20 or newer. There is no registry package; install the tarball
straight from the project site:

```sh
npm install -g https://darribas.github.io/slipway/cli/slipway-cli-0.9.0.tgz
```

The tarball is about 16 MB (it carries `pandoc.wasm`, 56 MB unpacked) and has
no dependencies, so nothing else is downloaded.

### Update or uninstall

To update, run the same
command with the new version number (the current one is shown at
<https://darribas.github.io/slipway/cli/>); to remove,
`npm uninstall -g slipway-cli`. Every version's tarball is also attached to
the project's [GitHub Releases](https://github.com/darribas/slipway/releases)
(tags `cli-v*`).

## Start a new deck

`new-deck.sh` sets up a folder with a bundled theme (Travelogue, Imago or
Journal), its fonts and a starter `deck.qmd` that already points at the
theme. Travelogue and Imago also get a `showcase.qmd` showing everything the
theme can do. It is plain POSIX `sh`, so it runs on a desktop shell as well
as in a-Shell:

```sh
curl -L -O https://darribas.github.io/slipway/cli/new-deck.sh
sh new-deck.sh mytalk                # Travelogue (the default)
sh new-deck.sh mytalk journal        # or: imago, journal
cd mytalk
slipway render deck.qmd
```

It refuses to overwrite an existing folder. The theme is copied into the
deck's `assets/`, so later theme updates don't reach an existing deck: run
the script again into a new folder, or curl the theme's `.scss` from
`https://raw.githubusercontent.com/darribas/slipway/main/themes/<name>/`
into `assets/`. On iPad, see [README-ashell.md](README-ashell.md#start-a-new-deck).

## Use

```sh
slipway render deck.qmd                 # writes deck.html next to deck.qmd
slipway render deck.qmd -o out.html
slipway render slides/deck.qmd --root . # look things up in the current folder
slipway render deck.qmd --print         # writes deck-print.html, for "Save as PDF"
slipway render deck.qmd -e quarto       # render with Quarto 2 (see below)
slipway guide                           # this guide, offline
slipway guide images                    # only the section on images
slipway --version
```

From Vim: `:!slipway render %`

`-o` only accepts `.html` files, so it can't overwrite a deck, and it creates
folders that don't exist yet.

## Project folder: where the theme and other files come from

The deck's theme, bibliography, images, fonts and `{{< include >}}` files are
looked up in its *project folder*:

1. `--root <dir>` if given; otherwise
2. the nearest folder above the deck that contains `_quarto.yml`; otherwise
3. the deck's own folder.

Where you run the command from makes no difference. A path that starts with
`../` is followed out of the project folder, as in Quarto: `theme:
../assets/imago.scss` uses that file if it exists. Otherwise paths are resolved
forgivingly inside the project folder: a bare file name is enough when it is
unambiguous. Hidden files and folders and `node_modules` are ignored.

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

## Output, warnings, exit codes

- stdout carries one line, `Output created: <path>`.
- Warnings (a missing citation, deprecated Sass) go to stderr; add
  `--verbose` to also see pandoc's informational notes.
- Exit code `0` rendered, `1` the deck could not be rendered (nothing is written),
  `2` usage error or file not found.

## The Quarto engine (experimental)

`-e quarto` renders the deck with [Quarto 2](https://github.com/quarto-dev/q2)
itself instead of pandoc plus Slipway's imitation of Quarto. The result is still
one self-contained file, rendered offline. You get Quarto's own theming,
footers, tabsets, cross-references, Lua filters, `date: today` and error messages
with line numbers. The slides are what the `q2` command makes, which is not yet
everything today's Quarto (1.x) does. Code is not run.

It is a separate download of 45 MB: two files in a folder of your choice, which
`SLIPWAY_QUARTO` names (put that line in your shell's profile). The same
commands update it.

```sh
mkdir -p ~/slipway-quarto && cd ~/slipway-quarto
curl -fL --remote-name-all https://github.com/darribas/slipway/releases/download/quarto-engine/quarto.{mjs,wasm}
export SLIPWAY_QUARTO=~/slipway-quarto
slipway render deck.qmd -e quarto
```

In a-Shell, see [README-ashell.md](README-ashell.md#the-quarto-engine-experimental).

Decks look different from the pandoc engine's, mostly because this is how Quarto
does it (content starts top left, for instance). Quarto 2 itself still lacks a few
things that Quarto 1 has:

- `title-slide-attributes`, so no title-slide background;
- the slide menu, speaker notes view, search and zoom;
- finished callouts (they show, but with rough styling) and section titles centred
  vertically;
- `. . .` pauses, and videos written as images (`![](clip.mp4)`);
- some reveal.js options, dropped without a warning: `loop`, `auto-slide`.

One difference is Slipway's: Quarto's default theme loads its font, Source Sans Pro,
from the web. Slipway leaves that out to stay offline, so without a theme that
brings its own font you get the system's.

Mermaid diagrams are written ` ```mermaid `, without braces.

It is also stricter: a missing include, theme or citation style stops the render,
paths must be exact, and a theme needs Quarto's `/*-- scss:defaults --*/` and
`/*-- scss:rules --*/` markers. The bundled themes are not adapted to it yet, so for
example Imago's `.dark` slides are a dark box, not a dark page. It does not run
in the app or the VS Code extension yet.

## a-Shell (iPad / iPhone)

The same command also runs fully offline inside
[a-Shell](https://holzschu.github.io/a-Shell_iOS/), as
`jsc ~/Documents/bin/slipway-ashell.js render deck.qmd`, with the same
options and the same HTML. Install, update and uninstall steps are in
[`README-ashell.md`](README-ashell.md), which is also published next to the
files at <https://darribas.github.io/slipway/cli/README.md>.

## Develop

```sh
cd core && npm ci      # the shared renderer (a file: dependency)
cd ../cli && npm ci
npm test               # builds dist/, then runs the tests
npm pack               # slipway-cli-<version>.tgz
```
