#!/usr/bin/env bash
# Build the Quarto 2 engine from the q2 release pinned in Q2_VERSION:
#
#   dist/quarto.wasm   q2's renderer (the module Quarto Hub runs in the browser)
#   dist/quarto.mjs    the JavaScript that drives it, with entry.js's small API
#
# q2 doesn't publish this module anywhere, hence the build. It takes about ten
# minutes on four cores and needs rustup, clang, and on PATH `wasm-bindgen` (at
# the version in Q2_VERSION, which q2 insists on) and binaryen's `wasm-opt`.
# See .github/workflows/quarto-engine.yml for a complete setup.
#
# To move to a newer q2: change Q2_VERSION, run this, then re-record the
# goldens (cd core && UPDATE_GOLDENS=1 npx vitest run test/quarto.test.ts).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/.q2"
. "$HERE/Q2_VERSION"

mkdir -p "$SRC"
[ -d "$SRC/.git" ] || git -C "$SRC" init --quiet
if [ "$(git -C "$SRC" rev-parse --verify --quiet HEAD || true)" != "$Q2_COMMIT" ]; then
  echo "quarto: fetching q2 $Q2_TAG"
  git -C "$SRC" fetch --quiet --depth 1 https://github.com/quarto-dev/q2 "$Q2_COMMIT"
  git -C "$SRC" checkout --quiet --detach "$Q2_COMMIT"
fi

# More than two compiler jobs run out of memory on a 16 GB machine.
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
(cd "$SRC/hub-client" && node scripts/build-wasm.js)
node "$HERE/bundle.mjs" "$SRC"
