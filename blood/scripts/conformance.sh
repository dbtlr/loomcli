#!/bin/sh
# Builds each application under conformance/apps and judges it with the shared harness. Arguments go
# to the harness, such as --only <group> or --show <case id>.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd -P)
bin="$root/.scratch/bin"
mkdir -p "$bin" "$root/../.scratch/tmp"
export TMPDIR="$root/../.scratch/tmp"
cd "$root"
# Three at a time: each build already uses several cores, and other work shares this machine.
export bin
ls conformance/apps | xargs -P 3 -I{} sh -c \
    'blood build "$(printf %s "$1" | tr - _).main" -o "$bin/$1" >/dev/null || { echo "cannot build $1" >&2; exit 1; }' sh {}
cd "$root/../rust"
cargo build -q -p conformance-harness -j 4
exec "${CARGO_TARGET_DIR:-target}/debug/conformance-harness" --bin-dir "$bin" --lists "$root" "$@"
