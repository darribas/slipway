#!/bin/sh
# Install or update slipway in a-Shell (iPad / iPhone).
#
#   curl -L -O https://darribas.github.io/slipway/cli/install.sh
#   sh install.sh             # install, or update what is there
#   sh install.sh alias       # the same, plus a short `slipway` command
#   sh install.sh quarto      # the same, plus the Quarto engine (for -e quarto)
#
# Everything goes into ~/Documents/bin (set SLIPWAY_DIR for another folder):
# the script, pandoc.wasm, the README, and this file as slipway-update.sh, so
# from then on an update is
#
#   sh ~/Documents/bin/slipway-update.sh
#
# pandoc.wasm is 56 MB and the Quarto engine 45 MB, so they are only downloaded
# again when they have changed. Once installed, the engine (in the quarto folder)
# is kept up to date without asking for it again.
# Each file is downloaded beside the old one and swapped in once complete: a
# dropped connection leaves the installed version working.
#
# Plain POSIX sh, for a-Shell's dash. SLIPWAY_SITE and SLIPWAY_ENGINE_SITE
# override the addresses (the tests point them at local folders).

set -e

SITE="${SLIPWAY_SITE:-https://darribas.github.io/slipway/cli}"
ENGINE_SITE="${SLIPWAY_ENGINE_SITE:-https://github.com/darribas/slipway/releases/download/quarto-engine}"
DIR="${SLIPWAY_DIR:-${HOME:?}/Documents/bin}"
PROFILE="${HOME:?}/Documents/.profile"

ALIAS=""
QUARTO=""
for arg in "$@"; do
  case "$arg" in
    alias) ALIAS=yes ;;
    quarto) QUARTO=yes ;;
    *) echo "usage: sh install.sh [alias] [quarto]"; exit 1 ;;
  esac
done
if [ -f "$DIR/quarto/quarto.wasm" ]; then QUARTO=yes; fi

mkdir -p "$DIR"

# fetch <address> <file name in $DIR>: downloads to <file name>.part
fetch() {
  part="$2.part"
  if ! curl -fL -s -o "${DIR:?}/${part:?}" "$1" || [ ! -s "${DIR:?}/${part:?}" ]; then
    rm -f "${DIR:?}/${part:?}"
    echo "slipway: could not download $1 — $3"
    exit 1
  fi
}
get() {
  fetch "$SITE/$1" "$2" "the installed version was not changed"
}

echo "Downloading slipway…"
get slipway-ashell.js slipway-ashell.js
get README.md slipway-README.md
get install.sh slipway-update.sh
get pandoc.wasm.sha256 pandoc.wasm.sha256

NEW="$(cat "$DIR/pandoc.wasm.sha256.part")"
OLD=""
if [ -f "$DIR/pandoc.wasm" ] && [ -f "$DIR/pandoc.wasm.sha256" ]; then
  OLD="$(cat "$DIR/pandoc.wasm.sha256")"
fi
if [ "$NEW" = "$OLD" ]; then
  echo "pandoc.wasm is up to date."
else
  echo "Downloading pandoc.wasm (56 MB, this takes a while)…"
  get pandoc.wasm pandoc.wasm
  mv "$DIR/pandoc.wasm.part" "$DIR/pandoc.wasm"
fi

for f in slipway-ashell.js slipway-README.md slipway-update.sh pandoc.wasm.sha256; do
  mv "$DIR/$f.part" "$DIR/$f"
done

if [ -n "$QUARTO" ]; then
  mkdir -p "$DIR/quarto"
  KEPT="slipway itself is installed, the Quarto engine was not changed"
  fetch "$ENGINE_SITE/quarto.version" quarto/quarto.version "$KEPT"
  if [ -f "$DIR/quarto/quarto.version" ] && [ "$(cat "$DIR/quarto/quarto.version")" = "$(cat "$DIR/quarto/quarto.version.part")" ]; then
    rm "$DIR/quarto/quarto.version.part"
    echo "The Quarto engine is up to date."
  else
    echo "Downloading the Quarto engine (45 MB, this takes a while)…"
    fetch "$ENGINE_SITE/quarto-sync.js" quarto/quarto-sync.js "$KEPT"
    fetch "$ENGINE_SITE/quarto.wasm" quarto/quarto.wasm "$KEPT"
    for f in quarto.wasm quarto-sync.js quarto.version; do
      mv "$DIR/quarto/$f.part" "$DIR/quarto/$f"
    done
  fi
fi

if [ -n "$ALIAS" ]; then
  if [ -f "$PROFILE" ] && grep -q "alias slipway=" "$PROFILE"; then
    echo "The slipway alias is already in $PROFILE."
  else
    echo "alias slipway='jsc $DIR/slipway-ashell.js'" >> "$PROFILE"
    echo "Added the slipway alias to $PROFILE. Open a new window to use it."
  fi
fi

echo "Done. Installed in $DIR."
echo "Check it:  jsc $DIR/slipway-ashell.js --version"
echo "If you updated, run this first so the old version is not reused:  jsc --reset"
