#!/bin/sh
# Builds each application under conformance/apps and judges it with the shared harness. Arguments go
# to the harness, such as --only <group> or --show <case id>.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd -P)
bin="$root/.scratch/bin"
mkdir -p "$bin" "$root/../.scratch/tmp"
export TMPDIR="$root/../.scratch/tmp"
cd "$root"
for app in conformance/apps/*/; do
    name=$(basename "$app")
    blood build "$(printf %s "$name" | tr - _).main" -o "$bin/$name" >/dev/null
done
cd "$root/../rust"
cargo build -q -p conformance-harness -j 4
exec "${CARGO_TARGET_DIR:-target}/debug/conformance-harness" --bin-dir "$bin" --lists "$root" "$@"
