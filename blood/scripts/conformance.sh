#!/bin/sh
# Builds each application under conformance/apps and judges it with the shared harness. Arguments go
# to the harness, such as --only <group> or --show <case id>. With none, every application that
# exists is judged, and the summary of each one prints. `--only <application>-`, and any longer
# prefix of its cases, builds that application alone.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd -P)
bin="$root/.scratch/bin"
mkdir -p "$bin" "$root/../.scratch/tmp"
export TMPDIR="$root/../.scratch/tmp"
cd "$root"
# Three at a time: each build already uses several cores, and other work shares this machine.
export bin root
apps=$(ls conformance/apps)
if [ "${1:-}" = --only ]; then
    for app in $apps; do case "${2:-}" in "$app"-*) one=$app ;; esac; done
    apps=${one:-$apps}
fi
echo "$apps" | xargs -P 3 -I{} sh -c \
    'blood build "$(printf %s "$1" | tr - _).main" -o "$bin/$1" >/dev/null || { echo "cannot build $1" >&2; exit 1; }' sh {}
cd "$root/../rust"
cargo build -q -p conformance-harness -j 4
export harness="${CARGO_TARGET_DIR:-target}/debug/conformance-harness"
[ $# -eq 0 ] || exec "$harness" --bin-dir "$bin" --lists "$root" "$@"
# A group is named after its application, and the dash keeps out a case whose name only begins so.
ls "$root/conformance/apps" | xargs -P 3 -I{} sh -c \
    'out=$("$harness" --bin-dir "$bin" --lists "$root" --only "$1-" --jobs 4 2>&1) && echo "$1: $(echo "$out" | tail -1)" || { echo "$out"; exit 1; }' sh {}
