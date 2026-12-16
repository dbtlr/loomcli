#!/usr/bin/env bash
# Opt-in flock-based host-level concurrency cap for heavy verification gates.
#
# Inactive unless LOOM_BUILD_SLOTS is set to a positive integer (e.g. 2).
# Uses LOOM_BUILD_SLOT_DIR or ${XDG_RUNTIME_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}}/loomcli-slots.
# Exports LOOM_BUILD_SLOT_HELD=1 to child processes so nested gate calls never deadlock.
# Degrades gracefully (warns to stderr and runs the command directly) if flock or the
# lock directory is unavailable.
set -euo pipefail

if [ "$#" -gt 0 ] && [ "$1" = "--" ]; then
  shift
fi

if [ "$#" -eq 0 ]; then
  echo "Usage: scripts/gate-slot.sh [--] <command> [args...]" >&2
  exit 2
fi

if [ -n "${LOOM_BUILD_SLOT_HELD:-}" ]; then
  exec "$@"
fi

exec_uncapped() {
  # Mark slot acquisition as bypassed so re-entrant gates (verify-gate.mjs, verify.sh)
  # do not invoke gate-slot.sh again in a loop when flock or the lock dir is unavailable.
  export LOOM_BUILD_SLOT_HELD=1
  exec "$@"
}

raw_slots="${LOOM_BUILD_SLOTS:-}"
slots=$(printf '%s' "$raw_slots" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
case "$slots" in
  ''|0|false|no|off)
    exec_uncapped "$@"
    ;;
  *[!0-9]*)
    echo "[gate-slot] ignoring invalid LOOM_BUILD_SLOTS='$raw_slots'; running uncapped" >&2
    exec_uncapped "$@"
    ;;
esac

slot_count=$((10#$slots))
if [ "$slot_count" -lt 1 ]; then
  exec_uncapped "$@"
fi

if ! command -v flock >/dev/null 2>&1; then
  echo "[gate-slot] flock not found on PATH; running without LOOM_BUILD_SLOTS cap" >&2
  exec_uncapped "$@"
fi

if [ -n "${LOOM_BUILD_SLOT_DIR:-}" ]; then
  slot_dir="$LOOM_BUILD_SLOT_DIR"
elif [ -n "${XDG_RUNTIME_DIR:-}" ]; then
  slot_dir="$XDG_RUNTIME_DIR/loomcli-slots"
elif [ -n "${XDG_CACHE_HOME:-}" ]; then
  slot_dir="$XDG_CACHE_HOME/loomcli-slots"
elif [ -n "${HOME:-}" ]; then
  slot_dir="$HOME/.cache/loomcli-slots"
else
  echo "[gate-slot] no runtime/cache/home directory set; running without LOOM_BUILD_SLOTS cap" >&2
  exec_uncapped "$@"
fi

if ! mkdir -p "$slot_dir" 2>/dev/null || [ ! -d "$slot_dir" ]; then
  echo "[gate-slot] cannot create slot directory '$slot_dir'; running uncapped" >&2
  exec_uncapped "$@"
fi

run_with_held_fd() {
  local status=0
  # Close fd 9 inside the child before exec so grandchildren do not inherit the lock fd,
  # while this parent shell keeps fd 9 open (holding the flock) until the command exits.
  (
    exec 9>&-
    export LOOM_BUILD_SLOT_HELD=1
    exec "$@"
  ) || status=$?
  exec 9>&-
  exit "$status"
}

try_acquire_nonblocking() {
  local start_idx="$1"
  shift
  local i idx lockfile
  i=0
  while [ "$i" -lt "$slot_count" ]; do
    idx=$(( (start_idx + i) % slot_count ))
    lockfile="$slot_dir/slot-${idx}.lock"
    if ! { exec 9>"$lockfile"; } 2>/dev/null; then
      echo "[gate-slot] cannot open lock file '$lockfile'; running uncapped" >&2
      exec_uncapped "$@"
    fi
    if flock -x -n 9; then
      return 0
    fi
    exec 9>&-
    i=$((i + 1))
  done
  return 1
}

start_idx=$(( $$ % slot_count ))
if try_acquire_nonblocking "$start_idx" "$@"; then
  run_with_held_fd "$@"
fi

if [ "$slot_count" -eq 1 ]; then
  echo "[gate-slot] build slot busy (LOOM_BUILD_SLOTS=1); waiting..." >&2
  lockfile="$slot_dir/slot-0.lock"
  if ! { exec 9>"$lockfile"; } 2>/dev/null; then
    echo "[gate-slot] cannot open lock file '$lockfile'; running uncapped" >&2
    exec_uncapped "$@"
  fi
  flock -x 9
  run_with_held_fd "$@"
fi

echo "[gate-slot] all $slot_count build slots busy; waiting for a slot..." >&2
round=0
while true; do
  if try_acquire_nonblocking $(( (start_idx + round) % slot_count )) "$@"; then
    run_with_held_fd "$@"
  fi
  wait_idx=$(( (start_idx + round) % slot_count ))
  lockfile="$slot_dir/slot-${wait_idx}.lock"
  if ! { exec 9>"$lockfile"; } 2>/dev/null; then
    echo "[gate-slot] cannot open lock file '$lockfile'; running uncapped" >&2
    exec_uncapped "$@"
  fi
  if flock -x -w 1 9; then
    run_with_held_fd "$@"
  fi
  exec 9>&-
  round=$((round + 1))
done
