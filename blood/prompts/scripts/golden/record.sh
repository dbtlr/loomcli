#!/bin/sh
# Writes golden_tests.blood from what the Rust prompts do. Needs cargo and the sources under rust/.
set -eu
here=$(cd "$(dirname "$0")" && pwd -P)
root=$(cd "$here/../../../.." && pwd -P)
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/.scratch/golden-target}" TMPDIR="$root/.scratch"
cp "$root/rust/Cargo.lock" "$here/Cargo.lock"
trap 'rm -f "$here/Cargo.lock"' EXIT
cd "$here"
cargo run -q > "$root/.scratch/golden_tests.blood"
mv "$root/.scratch/golden_tests.blood" "$here/../../golden_tests.blood"
