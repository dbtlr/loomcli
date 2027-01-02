#!/bin/sh
# Builds each application under conformance/apps and judges it with the shared harness. Arguments go
# to the harness, such as --only <group> or --show <case id>. With none, judge the whole corpus
# once, including cases whose application and group names differ.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd -P)
bin="$root/.scratch/bin"
export TMPDIR="${TMPDIR:-$root/../.scratch/tmp}"
mkdir -p "$bin" "$TMPDIR"
cd "$root"
# Three at a time: each build already uses several cores, and other work shares this machine.
export bin root
apps=$(ls conformance/apps)
if [ "${1:-}" = --only ]; then
    # A prefix such as projections- selects projections-flat cases too.
    for app in $apps; do case "${2:-}" in "$app"-*) one=$app ;; esac; done
    if [ -n "${one:-}" ]; then
        selected=$one
        for app in $apps; do case "$app" in "$2"*) selected="$selected $app" ;; esac; done
        apps=$selected
    fi
fi
printf '%s\n' $apps | xargs -P 3 -I{} sh -c \
    'blood build "$(printf %s "$1" | tr - _).main" -o "$bin/$1" >/dev/null || { echo "cannot build $1" >&2; exit 1; }' sh {}
cd "$root/../rust"
cargo build -q -p conformance-harness -j 4
export harness="${CARGO_TARGET_DIR:-target}/debug/conformance-harness"
exec "$harness" --bin-dir "$bin" --lists "$root" --jobs 4 "$@"
