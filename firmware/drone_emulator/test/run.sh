#!/usr/bin/env bash
# Host tests for the emulator's pure-C parts (the XN297 encoder). No hardware needed.
#   firmware/drone_emulator/test/run.sh
set -e
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for t in test_*.c; do
    echo "== $t =="
    gcc -Wall -Wextra -std=c99 -o "$tmp/${t%.c}" "$t"
    "$tmp/${t%.c}"
done
echo "all emulator host tests passed"
