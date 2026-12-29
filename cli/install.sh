#!/bin/sh
# Install or update slipway in a-Shell (iPad / iPhone).
#
#   curl -L -O https://darribas.github.io/slipway/cli/install.sh
#   sh install.sh             # install, or update what is there
#   sh install.sh alias       # the same, plus a short `slipway` command
#
# Everything goes into ~/Documents/bin (set SLIPWAY_DIR for another folder):
# the script, pandoc.wasm, the README, and this file as slipway-update.sh, so
# from then on an update is
#
#   sh ~/Documents/bin/slipway-update.sh
#
# pandoc.wasm is 56 MB, so it is only downloaded again when it has changed.
# Each file is downloaded beside the old one and swapped in once complete: a
# dropped connection leaves the installed version working.
#
# Plain POSIX sh, for a-Shell's dash. SLIPWAY_SITE overrides the address (the
# tests point it at a local folder).

set -e

SITE="${SLIPWAY_SITE:-https://darribas.github.io/slipway/cli}"
DIR="${SLIPWAY_DIR:-${HOME:?}/Documents/bin}"
PROFILE="${HOME:?}/Documents/.profile"

if [ -n "${1:-}" ] && [ "$1" != "alias" ]; then
  echo "usage: sh install.sh [alias]"
  exit 1
fi

mkdir -p "$DIR"

# get <file on the site> <file name in $DIR>
get() {
  part="$2.part"
  if ! curl -fL -s -o "${DIR:?}/${part:?}" "$SITE/$1" || [ ! -s "${DIR:?}/${part:?}" ]; then
    rm -f "${DIR:?}/${part:?}"
    echo "slipway: could not download $SITE/$1 — the installed version was not changed"
    exit 1
  fi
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

if [ "${1:-}" = "alias" ]; then
  if [ -f "$PROFILE" ] && grep -q "alias slipway=" "$PROFILE"; then
    echo "The slipway alias is already in $PROFILE."
  else
    echo "alias slipway='jsc $DIR/slipway-ashell.js'" >> "$PROFILE"
    echo "Added the slipway alias to $PROFILE. Open a new window to use it."
  fi
fi

echo "Done. Installed in $DIR."
echo "Check it:  jsc $DIR/slipway-ashell.js --version"
echo "If you updated, run this first so the old pandoc is not reused:  jsc --reset"
