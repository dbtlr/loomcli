#!/usr/bin/env bash
# Canonical full-workspace Rust verification gate.
#
# Sets CARGO_INCREMENTAL=0 so a configured compiler cache such as sccache can
# store and reuse workspace crates across worktrees, pins TMPDIR under the
# worktree's .scratch/tmp, unsets RUSTUP_TOOLCHAIN so rust/rust-toolchain.toml
# governs uniformly, and runs fmt, clippy, workspace tests (including doctests),
# and the conformance harness.
#
# Keep default incremental builds for tight single-crate inner-loop iteration
# (for example, `cargo test -p <crate> -j 4`).
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: rust/scripts/verify.sh [options]

Options:
  -j, --jobs <n>      Cargo build job cap (default: $CARGO_BUILD_JOBS or 4)
  --isolation         Also run per-crate and per-feature isolation checks
  --no-conformance    Skip building and running the conformance harness
  -h, --help          Show this help text
EOF
}

jobs="${CARGO_BUILD_JOBS:-4}"
run_isolation=0
run_conformance=1

while [ "$#" -gt 0 ]; do
  case "$1" in
    -j|--jobs)
      if [ "$#" -lt 2 ]; then
        echo "error: $1 requires a positive integer" >&2
        usage >&2
        exit 2
      fi
      jobs="$2"
      shift 2
      ;;
    --jobs=*)
      jobs="${1#--jobs=}"
      shift
      ;;
    --isolation)
      run_isolation=1
      shift
      ;;
    --no-conformance)
      run_conformance=0
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

case "$jobs" in
  ''|*[!0-9]*)
    echo "error: --jobs must be a positive integer, got '$jobs'" >&2
    exit 2
    ;;
esac
if [ "$((10#$jobs))" -lt 1 ]; then
  echo "error: --jobs must be a positive integer, got '$jobs'" >&2
  exit 2
fi

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
rust_dir=$(CDPATH='' cd -- "$script_dir/.." && pwd -P)
repo_root=$(CDPATH='' cd -- "$rust_dir/.." && pwd -P)

# Resolve CARGO_TARGET_DIR before changing directories so a caller-supplied
# relative path stays relative to the caller's working directory.
if [ -n "${CARGO_TARGET_DIR:-}" ]; then
  mkdir -p "$CARGO_TARGET_DIR"
  target_dir=$(CDPATH='' cd -- "$CARGO_TARGET_DIR" && pwd -P)
  export CARGO_TARGET_DIR="$target_dir"
else
  target_dir="$rust_dir/target"
fi

scratch_tmp="${LOOM_RUST_TMPDIR:-$repo_root/.scratch/tmp}"
mkdir -p "$scratch_tmp"
resolved_tmp=$(CDPATH='' cd -- "$scratch_tmp" && pwd -P)
export TMPDIR="$resolved_tmp"

export CARGO_INCREMENTAL=0
unset RUSTUP_TOOLCHAIN

cd "$rust_dir"

run_step() {
  local label="$1"
  shift
  local start_s=$SECONDS
  echo "==> $label"
  "$@"
  local elapsed=$((SECONDS - start_s))
  echo "    done in ${elapsed}s"
}

run_step "cargo fmt --all --check" \
  cargo fmt --all --check

if [ "$run_isolation" -eq 1 ]; then
  if ! command -v jq >/dev/null 2>&1; then
    echo "error: jq is required for --isolation checks" >&2
    exit 2
  fi

  metadata=$(cargo metadata --format-version 1 --no-deps)

  check_crates_isolation() {
    local crates
    crates=$(jq -er \
      '.workspace_root as $root | .packages[] | select(.manifest_path | startswith($root + "/crates/")) | .name' \
      <<< "$metadata")
    while IFS= read -r crate; do
      [ -n "$crate" ] || continue
      echo "  checking crate $crate (default + all-features)"
      cargo check -p "$crate" --lib -j "$jobs"
      cargo check -p "$crate" --lib --all-features -j "$jobs"
    done <<< "$crates"
  }

  check_features_isolation() {
    local crate features feature
    for crate in loomcli-plugins loomcli-testing; do
      features=$(jq -er --arg crate "$crate" \
        '.packages[] | select(.name == $crate) | .features | keys[]' \
        <<< "$metadata")
      while IFS= read -r feature; do
        [ -n "$feature" ] || continue
        echo "  checking $crate feature $feature"
        cargo rustc --profile check -p "$crate" --lib --no-default-features --features "$feature" -j "$jobs" -- -D warnings
      done <<< "$features"
    done
  }

  run_step "per-crate isolation checks" check_crates_isolation
fi

run_step "cargo clippy --workspace --all-targets --all-features -j $jobs -- -D warnings" \
  cargo clippy --workspace --all-targets --all-features -j "$jobs" -- -D warnings

if [ "$run_isolation" -eq 1 ]; then
  run_step "per-feature isolation checks" check_features_isolation
fi

run_step "cargo test --workspace --all-features -j $jobs" \
  cargo test --workspace --all-features -j "$jobs"

if [ "$run_conformance" -eq 1 ]; then
  run_step "cargo build --workspace --all-features --tests --bin jsonkit --bin textstat --bin conformance-harness -j $jobs" \
    cargo build --workspace --all-features --tests --bin jsonkit --bin textstat --bin conformance-harness -j "$jobs"

  run_step "conformance-harness" \
    "$target_dir/debug/conformance-harness"
fi
