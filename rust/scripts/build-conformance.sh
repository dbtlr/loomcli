#!/usr/bin/env bash
# Builds the conformance applications and the harness.
#
# An application is a folder under conformance/apps/ that holds a Cargo.toml, and its binary takes
# the folder's name. This script alone turns the folders into a Cargo command, so a new application
# needs no edit here, in verify.sh, or in CI.
#
# The default build matches the feature unification of `cargo test --workspace --all-features`, so
# right after that command, in the same target directory, only the binaries compile and link. On
# its own it also compiles the workspace's test targets: pass --standalone to build the application
# and harness packages alone. Every other argument goes to Cargo, such as `-j 4`.
set -euo pipefail

script_dir=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
cd "$script_dir/.."

standalone=0
cargo_args=()
for arg in "$@"; do
  case "$arg" in
    --standalone) standalone=1 ;;
    *) cargo_args+=("$arg") ;;
  esac
done

apps=()
for manifest in conformance/apps/*/Cargo.toml; do
  # A pattern that matches nothing stays as written.
  [ -f "$manifest" ] || continue
  apps+=("$(basename "$(dirname "$manifest")")")
done
if [ "${#apps[@]}" -eq 0 ]; then
  echo "error: rust/conformance/apps holds no application. Each one is a folder with a Cargo.toml." >&2
  exit 2
fi

if [ "$standalone" -eq 1 ]; then
  selection=(-p conformance-harness)
  for app in "${apps[@]}"; do
    selection+=(-p "$app")
  done
else
  selection=(--workspace --all-features --tests --bin conformance-harness)
  for app in "${apps[@]}"; do
    selection+=(--bin "$app")
  done
fi

# Bash 3.2, which macOS ships, treats an empty array as unset under `set -u`.
exec cargo build "${selection[@]}" ${cargo_args[@]+"${cargo_args[@]}"}
