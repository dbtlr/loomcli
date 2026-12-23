#!/usr/bin/env bash
# Checks the published crates on the minimum Rust version they declare.
#
# The version is `rust-version` in the workspace's Cargo.toml. Every other check runs on the newer
# toolchain rust-toolchain.toml pins, which accepts code the declared version cannot compile. rustup
# installs the declared toolchain when it is missing. Every argument goes to `cargo check`, such as
# `-j 4`.
set -euo pipefail

script_dir=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
cd "$script_dir/.."

version=$(sed -n 's/^rust-version = "\([0-9.]*\)"$/\1/p' Cargo.toml)
if [ -z "$version" ]; then
  echo "error: rust/Cargo.toml sets no rust-version in [workspace.package]." >&2
  exit 2
fi

rustup toolchain install "$version" --profile minimal --no-self-update

# A published crate is a member that does not set `publish = false`.
crates=$(cargo "+$version" metadata --format-version 1 --no-deps --locked |
  jq -er '.packages[] | select(.publish == null) | .name')
selection=()
while IFS= read -r crate; do
  selection+=(-p "$crate")
done <<< "$crates"

echo "Checking the published crates on Rust $version"
cargo "+$version" check "${selection[@]}" --lib --all-features --locked "$@"
