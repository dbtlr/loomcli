#!/bin/sh
# Print start times and screen numbers for the projectionist's chosen film format.
set -eu
if rows=$(bun reel.ts --day "$1" ls --format "$2" 2>&1); then
  if [ -n "$rows" ]; then
    printf '%s\n' "$rows" | cut -f1,2
  fi
elif [ "$rows" = 'reel: unknown film format' ]; then
  echo 'Check the projector setting.' >&2
  exit 4
else
  echo "$rows" >&2
  exit 1
fi
