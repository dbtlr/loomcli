#!/usr/bin/env bash
# Canonical full-workspace Rust verification gate.
#
# Sets CARGO_INCREMENTAL=0 so a configured compiler cache such as sccache can
# store and reuse workspace crates across worktrees, pins TMPDIR under the
# worktree's .scratch/tmp, unsets RUSTUP_TOOLCHAIN so rust/rust-toolchain.toml
# governs uniformly, and runs fmt, clippy, workspace tests (including doctests),
# and the conformance harness.
#
# Integrates with repo-root scripts/verify-gate.mjs for git-tree verification
# receipts across worktrees (--force or LOOM_VERIFY_FORCE=1 to bypass,
# --no-receipts or LOOM_VERIFY_RECEIPTS=0 to disable; disabled on CI by default)
# and scripts/gate-slot.sh for opt-in LOOM_BUILD_SLOTS concurrency capping.
#
# Keep default incremental builds for tight single-crate inner-loop iteration
# (for example, `cargo test -p <crate> -j 4`).
set -euo pipefail

orig_args=("$@")

usage() {
  cat <<'EOF'
Usage: rust/scripts/verify.sh [options]

Options:
  -j, --jobs <n>      Cargo build job cap (default: $CARGO_BUILD_JOBS or 4)
  --isolation         Also run per-crate and per-feature isolation checks
  --no-conformance    Skip building and running the conformance harness
  --force             Bypass cached verification receipts and re-run every step
  --no-receipts       Disable reading and writing verification receipts
  -h, --help          Show this help text
EOF
}

jobs="${CARGO_BUILD_JOBS:-4}"
run_isolation=0
run_conformance=1
force_run=0
use_receipts=1

raw_force=$(printf '%s' "${LOOM_VERIFY_FORCE:-}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
case "$raw_force" in
  ''|0|false|no|off) ;;
  *) force_run=1 ;;
esac

raw_receipts=$(printf '%s' "${LOOM_VERIFY_RECEIPTS:-}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
case "$raw_receipts" in
  0|false|no|off) use_receipts=0 ;;
esac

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
    --force)
      force_run=1
      shift
      ;;
    --no-receipts)
      use_receipts=0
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
verify_gate="$repo_root/scripts/verify-gate.mjs"
gate_slot="$repo_root/scripts/gate-slot.sh"

# Resolve CARGO_TARGET_DIR before changing directories so a caller-supplied
# relative path stays relative to the caller's working directory.
if [ -n "${CARGO_TARGET_DIR:-}" ]; then
  mkdir -p "$CARGO_TARGET_DIR"
  target_dir=$(CDPATH='' cd -- "$CARGO_TARGET_DIR" && pwd -P)
  export CARGO_TARGET_DIR="$target_dir"
else
  target_dir="$rust_dir/target"
fi

cd "$rust_dir"

# Disable receipts cleanly if node or verify-gate.mjs is unavailable.
if [ "$use_receipts" -eq 1 ]; then
  if ! command -v node >/dev/null 2>&1 || [ ! -f "$verify_gate" ]; then
    use_receipts=0
  fi
fi

receipt_check() {
  local gate="$1"
  if [ "$use_receipts" -eq 0 ] || [ "$force_run" -eq 1 ]; then
    return 1
  fi
  node "$verify_gate" check "$gate"
}

# Fast-path whole-gate receipt check before acquiring a build slot.
if [ "$use_receipts" -eq 1 ] && [ "$force_run" -eq 0 ]; then
  if [ "$run_isolation" -eq 1 ] && [ "$run_conformance" -eq 1 ]; then
    if receipt_check "rust:verify:isolation"; then
      exit 0
    fi
  elif [ "$run_isolation" -eq 1 ] && [ "$run_conformance" -eq 0 ]; then
    if receipt_check "rust:verify:isolation:no-conformance" || receipt_check "rust:verify:isolation"; then
      exit 0
    fi
  elif [ "$run_conformance" -eq 1 ]; then
    if receipt_check "rust:verify" || receipt_check "rust:verify:isolation"; then
      exit 0
    fi
  else
    if receipt_check "rust:verify:no-conformance" || receipt_check "rust:verify" || receipt_check "rust:verify:isolation"; then
      exit 0
    fi
  fi
fi

# Acquire an opt-in build slot (re-execs verify.sh under gate-slot.sh once).
if [ -z "${LOOM_BUILD_SLOT_HELD:-}" ] && [ -n "${LOOM_BUILD_SLOTS:-}" ] && [ -x "$gate_slot" ]; then
  raw_slots=$(printf '%s' "$LOOM_BUILD_SLOTS" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
  case "$raw_slots" in
    ''|0|false|no|off) ;;
    *)
      if [ "${#orig_args[@]}" -gt 0 ]; then
        exec "$gate_slot" "$script_dir/verify.sh" "${orig_args[@]}"
      else
        exec "$gate_slot" "$script_dir/verify.sh"
      fi
      ;;
  esac
fi

scratch_tmp="${LOOM_RUST_TMPDIR:-$repo_root/.scratch/tmp}"
mkdir -p "$scratch_tmp"
resolved_tmp=$(CDPATH='' cd -- "$scratch_tmp" && pwd -P)
export TMPDIR="$resolved_tmp"

export CARGO_INCREMENTAL=0
unset RUSTUP_TOOLCHAIN

start_tree_sha=""
if [ "$use_receipts" -eq 1 ]; then
  start_tree_sha=$(node "$verify_gate" tree-sha 2>/dev/null || true)
fi

receipt_record() {
  local gate="$1"
  local duration_ms="$2"
  local command_label="$3"
  if [ "$use_receipts" -eq 0 ] || [ -z "$start_tree_sha" ]; then
    return 0
  fi
  local current_sha
  current_sha=$(node "$verify_gate" tree-sha 2>/dev/null || true)
  if [ "$current_sha" = "$start_tree_sha" ]; then
    node "$verify_gate" record "$gate" --duration-ms "$duration_ms" --command "$command_label" || true
  fi
}

gate_start_s=$SECONDS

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

isolation_cached=0
if [ "$run_isolation" -eq 1 ]; then
  if receipt_check "rust:isolation"; then
    isolation_cached=1
  else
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

    iso_start_s=$SECONDS
    run_step "per-crate isolation checks" check_crates_isolation
  fi
fi

if ! receipt_check "rust:clippy"; then
  clippy_start_s=$SECONDS
  run_step "cargo clippy --workspace --all-targets --all-features -j $jobs -- -D warnings" \
    cargo clippy --workspace --all-targets --all-features -j "$jobs" -- -D warnings
  receipt_record "rust:clippy" "$(( (SECONDS - clippy_start_s) * 1000 ))" \
    "cargo clippy --workspace --all-targets --all-features -- -D warnings"
fi

if [ "$run_isolation" -eq 1 ] && [ "$isolation_cached" -eq 0 ]; then
  run_step "per-feature isolation checks" check_features_isolation
  receipt_record "rust:isolation" "$(( (SECONDS - iso_start_s) * 1000 ))" \
    "per-crate and per-feature isolation checks"
fi

if ! receipt_check "rust:test"; then
  test_start_s=$SECONDS
  run_step "cargo test --workspace --all-features -j $jobs" \
    cargo test --workspace --all-features -j "$jobs"
  receipt_record "rust:test" "$(( (SECONDS - test_start_s) * 1000 ))" \
    "cargo test --workspace --all-features"
fi

if [ "$run_conformance" -eq 1 ]; then
  if ! receipt_check "rust:conformance"; then
    conf_start_s=$SECONDS
    run_step "cargo build --workspace --all-features --tests --bin agents --bin interrupted --bin jsonkit --bin outcomes --bin projections --bin projections-flat --bin sources --bin textstat --bin conformance-harness -j $jobs" \
      cargo build --workspace --all-features --tests --bin agents --bin interrupted --bin jsonkit --bin outcomes --bin projections --bin projections-flat --bin sources --bin textstat --bin conformance-harness -j "$jobs"

    run_step "conformance-harness" \
      "$target_dir/debug/conformance-harness"
    receipt_record "rust:conformance" "$(( (SECONDS - conf_start_s) * 1000 ))" \
      "conformance-harness"
  fi
fi

total_ms=$(( (SECONDS - gate_start_s) * 1000 ))
if [ "$run_isolation" -eq 1 ] && [ "$run_conformance" -eq 1 ]; then
  receipt_record "rust:verify:isolation" "$total_ms" "rust/scripts/verify.sh --isolation"
  receipt_record "rust:verify" "$total_ms" "rust/scripts/verify.sh"
elif [ "$run_isolation" -eq 1 ]; then
  receipt_record "rust:verify:isolation:no-conformance" "$total_ms" "rust/scripts/verify.sh --isolation --no-conformance"
elif [ "$run_conformance" -eq 1 ]; then
  receipt_record "rust:verify" "$total_ms" "rust/scripts/verify.sh"
else
  receipt_record "rust:verify:no-conformance" "$total_ms" "rust/scripts/verify.sh --no-conformance"
fi
